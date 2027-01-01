import AppKit
import Foundation

@MainActor
public final class AppDelegate: NSObject, NSApplicationDelegate, NotificationActionHandling {
    private var activityToken: NSObjectProtocol?
    private var singleInstanceLock: SingleInstanceLock?

    private var config: AppConfig?
    private var keychain: KeychainStore?
    private var api: DesktopAPIClient?
    private var poller: StatusPoller?
    private var dispatcher: QuickActionDispatcher?
    private var statusItem: StatusItemController?
    private var spotlight: SpotlightHUDController?
    private var focusPill: FloatingFocusPillController?
    private var activityMonitor: ActivityMonitorService?
    private var hotKeyCenter: HotKeyCenter?
    private var ocr: ScreenOCRService?
    private var frontmostTracker: FrontmostAppTracker?
    private var archiveStore: SnapArchiveStore?
    private var circadian: CircadianGuard?
    private var mirror: ObsidianMirror?
    private var hologram: AmbientHologramController?
    private var permissions: PermissionCenter?
    private var webController: MalexWebViewController?
    private var mainWindow: MainWindowController?
    private var preferencesWindow: PreferencesWindowController?
    private var toast: HUDToastController?
    private var eveningSheet: EveningShutdownSheetController?
    private var screenLockObserver: ScreenLockObserver?
    private var presentationGuard: PresentationGuard?
    private var focusLock: FocusLockController?
    private var focusIdle: FocusIdleController?
    private var sleepSanctuary: SleepSanctuaryEngine?
    private var nightSanctuaryWindow: NightSanctuaryWindowController?
    private var lockInEngine: LockInSessionEngine?
    private var topLockInBar: TopLockInBarController?
    private var lastPolledAt: Date?
    private var lastStatusFingerprint: StatusSyncFingerprint?
    private var lastResumedEventAt: Date?
    private var webDataPollTask: Task<Void, Never>?
    private var telemetryPollTask: Task<Void, Never>?
    private var hibernateObserver: NSObjectProtocol?

    public override init() {
        super.init()
    }

    public func applicationDidFinishLaunching(_ notification: Notification) {
        let selfPID = ProcessInfo.processInfo.processIdentifier
        let running = NSWorkspace.shared.runningApplications.map {
            (
                pid: $0.processIdentifier,
                bundleID: $0.bundleIdentifier,
                name: $0.localizedName,
                terminated: $0.isTerminated
            )
        }
        switch SingleInstanceLock.acquire(running: running) {
        case .acquired(let lock):
            singleInstanceLock = lock
        case .alreadyRunning(let ownerPID):
            activateExistingInstance(ownerPID: ownerPID, running: running, selfPID: selfPID)
            NSApp.terminate(nil)
            return
        }
        NSApp.setActivationPolicy(.regular)
        activityToken = ProcessInfo.processInfo.beginActivity(
            options: [.automaticTerminationDisabled],
            reason: "MalexOS always-on companion"
        )

        let config = AppConfig.shared
        let keychain = KeychainStore.shared
        self.config = config
        self.keychain = keychain

        NotificationCenterClient.shared.actionHandler = self
        NotificationCenterClient.shared.registerActionCategories()

        let api = DesktopAPIClient(
            baseURLProvider: { AppConfig.resolvedBaseURL() },
            keychain: keychain
        )
        self.api = api

        let permissions = PermissionCenter()
        self.permissions = permissions

        let hologram = AmbientHologramController()
        self.hologram = hologram

        let mirror = ObsidianMirror(api: api)
        self.mirror = mirror

        let webController = MalexWebViewController(config: config, keychain: keychain)
        self.webController = webController

        let mainWindow = MainWindowController(webController: webController)
        self.mainWindow = mainWindow

        let toast = HUDToastController()
        self.toast = toast

        let circadian = CircadianGuard(
            enabledProvider: { AppConfig.shared.circadianEnabled },
            focusShortcutProvider: { AppConfig.shared.focusShortcutName },
            onReturnToMalexOS: { [weak self] in
                self?.mainWindow?.showMainWindow()
            },
            autoFocusNudgeEnabledProvider: { AppConfig.shared.autoFocusNudgeEnabled }
        )
        circadian.attachAPI(api)
        self.circadian = circadian

        let dispatcher = QuickActionDispatcher(
            api: api,
            onStatusUpdated: { [weak self] status in
                self?.applyStatus(status)
                self?.notifyWebActionCompleted()
                self?.markWebRefreshIfHidden()
            },
            onFocusStarted: { [weak self] in
                self?.circadian?.notifyFocusStarted()
                self?.activityMonitor?.setLockInActive(true)
            },
            onFocusStopped: { [weak self] in
                self?.circadian?.notifyFocusStopped()
                self?.activityMonitor?.setLockInActive(false)
                if let config = self?.config {
                    FocusModeHook.runLockInEnd(config: config)
                }
            }
        )
        self.dispatcher = dispatcher

        let poller = StatusPoller(
            api: api,
            onStatus: { [weak self] status in
                self?.lastPolledAt = Date()
                self?.applyStatus(status, fromPoller: true)
            },
            onOffline: { [weak self] lastError in
                self?.handleStatusOffline(lastError)
            },
            onCachedStatus: { [weak self] status, cachedAt in
                self?.applyCachedStatus(status, cachedAt: cachedAt)
            }
        )
        self.poller = poller

        let screenLockObserver = ScreenLockObserver(
            onLocked: { [weak self] in
                self?.activityMonitor?.setScreenLocked(true)
                self?.poller?.setScreenLocked(true)
                self?.focusLock?.handleLocked(status: self?.poller?.latestStatus)
                self?.poller?.pollNow()
            },
            onUnlocked: { [weak self] in
                self?.activityMonitor?.setScreenLocked(false)
                self?.poller?.setScreenLocked(false)
                self?.focusLock?.handleUnlocked(status: self?.poller?.latestStatus)
                self?.poller?.pollNow()
            }
        )
        self.screenLockObserver = screenLockObserver

        let presentationGuard = PresentationGuard(
            isLockedProvider: { [weak screenLockObserver] in
                screenLockObserver?.isLocked ?? false
            }
        )
        self.presentationGuard = presentationGuard

        let focusLock = FocusLockController(
            autoPauseProvider: { AppConfig.shared.autoPauseFocusOnLock },
            autoResumeProvider: { AppConfig.shared.autoResumeFocusOnUnlock },
            hasCredentialsProvider: { KeychainStore.shared.hasCredentials() },
            onPauseFocus: { [weak self] in
                await self?.pauseRunningFocus() ?? false
            },
            onResumeFocus: { [weak self] in
                await self?.resumePausedFocus() ?? false
            }
        )
        self.focusLock = focusLock

        let focusIdle = FocusIdleController(
            autoPauseProvider: { AppConfig.shared.autoPauseFocusOnIdle },
            hasCredentialsProvider: { KeychainStore.shared.hasCredentials() },
            onPauseFocus: { [weak self] in
                await self?.pauseRunningFocus() ?? false
            }
        )
        self.focusIdle = focusIdle

        let nightSanctuaryWindow = NightSanctuaryWindowController(
            onAlarmUpdated: { [weak self] alarm in
                guard let config = self?.config else { return }
                config.sleepWakeHour = alarm.hour
                config.sleepWakeMinute = alarm.minute
                config.sleepAlarmEnabled = alarm.enabled
            }
        )
        self.nightSanctuaryWindow = nightSanctuaryWindow

        let sleepSanctuary = SleepSanctuaryEngine()
        sleepSanctuary.onEnteredSleep = { [weak self] live in
            guard let self else { return }
            self.activityMonitor?.setSleepModeSuspended(true)
            self.circadian?.setSleepModeSuppressed(true)
            self.poller?.setSleepModeActive(true)
            self.hologram?.setVisible(false)
            self.topLockInBar?.hide()
            self.hibernateHiddenWindow()
            if let engine = self.sleepSanctuary {
                self.nightSanctuaryWindow?.present(engine: engine, live: live)
            }
            if let config = self.config {
                FocusModeHook.runSleepStart(config: config)
            }
            Task { @MainActor [weak self] in
                guard let api = self?.api, api.hasCredentials() else { return }
                let req = SleepSanctuaryStartRequest(
                    id: live.sessionId,
                    startedAt: MalexFormatters.formatISO8601UTC(live.startedAt),
                    plannedWakeAt: live.plannedWakeAt.map { MalexFormatters.formatISO8601UTC($0) },
                    appsClosedCount: live.closeReport.closedCount,
                    appsKeptOpen: live.closeReport.keptOpenNames + live.closeReport.refusedToQuitNames,
                    defaultWakeHhmm: live.alarm.hhmmString
                )
                _ = try? await api.startSleepSanctuary(req)
            }
        }
        sleepSanctuary.onAlarmRang = { [weak self] live in
            self?.nightSanctuaryWindow?.update(live: live, isRinging: true)
        }
        sleepSanctuary.onExitedSleep = { [weak self] completion in
            self?.nightSanctuaryWindow?.dismiss()
            self?.webController?.evaluateDesktopEvent("closeSleepSanctuary", payloadJSON: "{}")
            guard let self else { return }
            self.activityMonitor?.setSleepModeSuspended(false)
            self.circadian?.setSleepModeSuppressed(false)
            self.poller?.setSleepModeActive(false)
            if let config = self.config {
                FocusModeHook.runSleepEnd(config: config)
                self.hologram?.setVisible(config.hologramVisible)
            }
            Task { @MainActor [weak self] in
                guard let self, let api = self.api, api.hasCredentials() else { return }
                let req = SleepSanctuaryCompleteRequest(
                    id: completion.sessionId,
                    actualWakeAt: MalexFormatters.formatISO8601UTC(completion.actualWakeAt),
                    wakeSource: completion.wakeSource,
                    alarmSnoozes: completion.alarmSnoozes
                )
                _ = try? await api.completeSleepSanctuary(req)
                if completion.wakeSource == .whoopEarly || completion.wakeSource == .alarm {
                    _ = try? await api.postWhoopSync()
                    self.poller?.pollNow()
                    self.mainWindow?.load(path: "/")
                }
            }
        }
        self.sleepSanctuary = sleepSanctuary

        let lockInEngine = LockInSessionEngine(
            idleThresholdProvider: { AppConfig.shared.idleThresholdSec }
        )
        lockInEngine.onSessionStarted = { [weak self] _ in
            self?.activityMonitor?.setLockInActive(true)
            self?.topLockInBar?.refresh()
            self?.statusItem?.applyLockInIdlePrompt(awaySeconds: nil)
        }
        lockInEngine.onIdlePausePrompt = { [weak self] prompt in
            self?.topLockInBar?.refresh()
            self?.statusItem?.applyLockInIdlePrompt(awaySeconds: prompt.awaySeconds)
        }
        lockInEngine.onSessionFinished = { [weak self] _ in
            self?.activityMonitor?.setLockInActive(false)
            self?.topLockInBar?.refresh()
            self?.statusItem?.applyLockInIdlePrompt(awaySeconds: nil)
            if let config = self?.config {
                FocusModeHook.runLockInEnd(config: config)
            }
        }
        self.lockInEngine = lockInEngine

        let topLockInBar = TopLockInBarController(
            onPauseResume: { [weak self] in
                guard let self else { return }
                if let engine = self.lockInEngine, engine.phase.isActive {
                    if engine.phase == .running {
                        engine.pause()
                    } else if engine.phase == .paused {
                        engine.resume()
                    }
                    self.topLockInBar?.refresh()
                }
                Task { @MainActor in
                    _ = await self.dispatcher?.pauseOrResumeFocus(currentStatus: self.poller?.latestStatus)
                }
            },
            onSnap: { [weak self] in
                self?.captureSnap(
                    mode: .region,
                    targetAppPID: self?.frontmostTracker?.resolvedCapturePID(explicit: nil)
                )
            },
            onEnd: { [weak self] in
                guard let self else { return }
                _ = self.lockInEngine?.finish(focusRating: nil, notes: nil)
                Task { @MainActor in
                    _ = await self.dispatcher?.stopFocus(rating: nil)
                }
            },
            onTrimIdleAndResume: { [weak self] in
                self?.dispatchCommand(.trimLockInIdle)
            },
            onKeepIdleAndResume: { [weak self] in
                self?.dispatchCommand(.keepLockInIdle)
            },
            onOpenMain: { [weak self] in
                self?.mainWindow?.load(path: "/today")
            }
        )
        topLockInBar.isEnabled = config.focusPillEnabled
        topLockInBar.attach(engine: lockInEngine)
        self.topLockInBar = topLockInBar

        let activityMonitor = ActivityMonitorService(
            api: api,
            deviceIdProvider: { AppConfig.shared.deviceId },
            idleThresholdProvider: { AppConfig.shared.idleThresholdSec },
            onSample: { [weak self] sample in
                guard let self else { return }
                let pres = self.presentationGuard?.snapshot(
                    isCall: sample.isCall,
                    frontmostCoversScreen: self.activityMonitor?.lastFrontmostCoversScreen ?? false,
                    frontmostBundleID: self.activityMonitor?.lastFrontmostBundleID
                ) ?? .clear
                self.circadian?.handlePresentation(pres)
                self.circadian?.handleSample(sample, status: self.poller?.latestStatus)
                if let engine = self.lockInEngine, engine.phase.isActive {
                    engine.recordVerificationSample(
                        idleSeconds: IdleMonitor.secondsSinceLastInput(),
                        appName: sample.appName,
                        domain: sample.domain,
                        isPrivate: sample.category == .private,
                        sampleIntervalSec: 5
                    )
                    self.topLockInBar?.refresh()
                } else {
                    self.focusIdle?.handleSample(sample, status: self.poller?.latestStatus)
                }
            },
            onMorningWake: { [weak self] in
                self?.handleMorningWake()
            },
            customRulesProvider: { [weak self] in self?.config?.customRules ?? [] }
        )
        self.activityMonitor = activityMonitor

        let spotlight = SpotlightHUDController(
            dispatcher: dispatcher,
            api: api,
            onOpenResult: { [weak self] href in
                self?.mainWindow?.load(path: href)
            },
            frontmostContextProvider: {
                await Task.detached(priority: .userInitiated) {
                    BrowserDomainReader.readFrontmostBrowserContext()
                }.value
            }
        )
        self.spotlight = spotlight

        let focusPill = FloatingFocusPillController(
            onPauseResume: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.pauseOrResumeFocus(currentStatus: self?.poller?.latestStatus)
                }
            },
            onStop: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.stopFocus(rating: nil)
                }
            },
            onStopWithRating: { [weak self] rating in
                Task { @MainActor in
                    _ = await self?.dispatcher?.stopFocus(rating: rating)
                }
            },
            onOpenMain: { [weak self] in
                self?.mainWindow?.showMainWindow()
            }
        )
        focusPill.setEnabled(false)
        self.focusPill = focusPill

        let frontmostTracker = FrontmostAppTracker()
        frontmostTracker.start()
        self.frontmostTracker = frontmostTracker

        let archiveStore = SnapArchiveStore.live()
        self.archiveStore = archiveStore

        let ocr = ScreenOCRService(
            api: api,
            permissions: permissions,
            onSaved: { _, _ in },
            onToast: { [weak self] text in
                self?.toast?.show(text)
            },
            onStatusUpdated: { [weak self] status in
                self?.applyStatus(status)
                self?.notifyWebActionCompleted()
                self?.notifyWebOCRSaved()
                self?.markWebRefreshIfHidden()
            },
            archiveStore: archiveStore
        )
        ocr.onSnapArchiveChanged = { [weak self] in
            guard let self else { return }
            self.statusItem?.refreshRecentSnaps()
            if self.config?.obsidianMirrorSnapsEnabled == true,
               let latest = self.archiveStore?.recentSnaps(limit: 1).first {
                let imageURL = latest.filePath.isEmpty ? nil : URL(fileURLWithPath: latest.filePath)
                _ = self.mirror?.mirrorSnap(latest, destinationLabel: latest.destination, imageURL: imageURL)
            }
        }
        self.ocr = ocr

        let statusItem = StatusItemController(
            onCommand: { [weak self] command in
                self?.dispatchCommand(command)
            },
            onLoadSnapThumbnail: { id in
                archiveStore.thumbnail(id: id)
            },
            recentSnapsProvider: {
                archiveStore.recentSnaps(limit: 8)
            },
            snapTodayCountProvider: {
                archiveStore.todayCount()
            },
            externalPIDProvider: { [weak self] in
                self?.frontmostTracker?.resolvedCapturePID(explicit: nil)
            }
        )
        statusItem.applyFocusPillEnabled(config.focusPillEnabled)
        statusItem.applyMenuBarStyle()
        statusItem.onPopoverWillOpen = { [weak self] in
            self?.poller?.pollIfStale(maxAge: 5)
        }
        self.statusItem = statusItem

        let hotKeyCenter = HotKeyCenter(
            onSpotlight: { [weak self] in
                self?.spotlight?.toggleSpotlight()
            },
            onScreenOCR: { [weak self] in
                self?.captureSnap(
                    mode: .window,
                    targetAppPID: self?.frontmostTracker?.resolvedCapturePID(explicit: nil)
                )
            },
            onBottle: { [weak self] in
                self?.handleBottleHotKey()
            },
            onFocus: { [weak self] in
                self?.handleFocusHotKey()
            },
            onRegionOCR: { [weak self] in
                self?.captureSnap(
                    mode: .region,
                    targetAppPID: self?.frontmostTracker?.resolvedCapturePID(explicit: nil)
                )
            }
        )
        self.hotKeyCenter = hotKeyCenter

        api.rePairProvider = { [weak webController] in
            await webController?.requestFreshAccessToken()
        }
        api.rePairOutcomeProvider = { [weak webController] in
            await webController?.requestFreshAccessTokenResult() ?? .transientFailure("Web shell unavailable.")
        }

        webController.onPaired = { [weak self] in
            self?.poller?.pollNow()
            self?.preferencesWindow?.refreshStatus()
        }
        webController.onPairingStateChanged = { [weak self] in
            self?.preferencesWindow?.refreshStatus()
        }
        webController.onVisibilityChanged = { [weak self] visible in
            self?.poller?.setWindowVisible(visible)
            if visible {
                self?.lastResumedEventAt = Date()
            }
        }
        webController.onWebDataChanged = { [weak self] _ in
            self?.scheduleDebouncedWebDataPoll()
        }
        webController.onWebCommand = { [weak self] type, payload in
            self?.handleWebCommand(type: type, payload: payload)
        }
        webController.onWindowBecameActive = { [weak self] in
            self?.handleWindowBecameActive()
        }
        activityMonitor.onUploaded = { [weak self] _ in
            Task { @MainActor in
                self?.scheduleDebouncedTelemetryPoll()
            }
        }

        hibernateObserver = NotificationCenter.default.addObserver(
            forName: .malexHibernateWindow,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.hibernateHiddenWindow()
            }
        }

        let preferencesWindow = PreferencesWindowController(
            config: config,
            keychain: keychain,
            mirror: mirror,
            permissions: permissions,
            webShell: mainWindow,
            onTrackingChanged: { [weak self] enabled in
                self?.applyTrackingEnabled(enabled)
            },
            onHologramChanged: { [weak self] visible in
                self?.hologram?.setVisible(visible)
            },
            onDisconnected: { [weak self] in
                self?.poller?.clearCachedStatus()
                self?.statusItem?.clearStatusAndApplyOffline(lastError: DesktopAPIError.notAuthenticated.errorDescription)
            },
            onFocusPillChanged: { [weak self] enabled in
                self?.topLockInBar?.isEnabled = enabled
                self?.statusItem?.applyFocusPillEnabled(enabled)
            },
            diagnosticsProvider: { [weak self] in
                self?.makeDiagnosticsSnapshot() ?? DesktopDiagnosticsSnapshot(
                    paired: false,
                    deviceId: "",
                    deviceLabel: "",
                    trackingPaused: false,
                    pendingQueueCount: 0,
                    lastUploadedAt: nil,
                    lastUploadError: nil,
                    lastPolledAt: nil,
                    currentSample: nil
                )
            },
            onFlushQueue: { [weak self] in
                self?.activityMonitor?.flushNow()
            },
            onSyncWhoopNow: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.syncWhoop()
                    self?.poller?.pollNow()
                    self?.preferencesWindow?.refreshStatus()
                }
            },
            onTestNotification: {
                Task {
                    let granted = await NotificationCenterClient.shared.authorizationGranted()
                    if !granted {
                        _ = await NotificationCenterClient.shared.requestAuthorization()
                    }
                    NotificationCenterClient.shared.post(
                        title: "MalexOS",
                        body: "Diagnostics test notification."
                    )
                }
            },
            onMenuBarStyleChanged: { [weak self] in
                self?.statusItem?.applyMenuBarStyle()
            },
            onHotKeysChanged: { [weak self] in
                guard let self, let config = self.config, let hotKeyCenter = self.hotKeyCenter else {
                    return []
                }
                return hotKeyCenter.registerAll(enablement: config.hotKeyEnablement)
            },
            onSimpleModeChanged: { [weak self] enabled in
                self?.setSimpleModeFromNative(enabled)
            }
        )
        self.preferencesWindow = preferencesWindow

        installMainMenu()
        hologram.setVisible(config.hologramVisible)
        activityMonitor.start()
        applyTrackingEnabled(config.trackingEnabled)
        screenLockObserver.start()
        _ = hotKeyCenter.registerAll(enablement: config.hotKeyEnablement)
        poller.start()
        mainWindow.showMainWindow()

        if !keychain.hasCredentials() {
            webController.triggerWebPairIfSignedIn()
        }
    }

    public func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    public func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        mainWindow?.showMainWindow()
        return true
    }

    private func activateExistingInstance(
        ownerPID: pid_t,
        running: [(pid: pid_t, bundleID: String?, name: String?, terminated: Bool)],
        selfPID: pid_t
    ) {
        var pid = ownerPID
        if pid <= 0 || pid == selfPID || NSRunningApplication(processIdentifier: pid) == nil {
            if let peer = SingleInstanceGuard.peer(running: running, selfPID: selfPID) {
                pid = peer
            }
        }
        guard pid != selfPID, let app = NSRunningApplication(processIdentifier: pid) else { return }
        app.unhide()
        app.activate(options: [.activateAllWindows])
    }

    public func applicationWillTerminate(_ notification: Notification) {
        // Duplicate launch never acquired the lock and never started services.
        guard singleInstanceLock != nil else { return }
        nightSanctuaryWindow?.dismiss()
        topLockInBar?.hide()
        sleepSanctuary?.cleanupOnTerminate()
        activityMonitor?.flushNow()
        hotKeyCenter?.unregisterAll()
        frontmostTracker?.stop()
        screenLockObserver?.stop()
        poller?.stop()
        if let hibernateObserver {
            NotificationCenter.default.removeObserver(hibernateObserver)
            self.hibernateObserver = nil
        }
        webDataPollTask?.cancel()
        telemetryPollTask?.cancel()
        webDataPollTask = nil
        telemetryPollTask = nil
        if let activityToken {
            ProcessInfo.processInfo.endActivity(activityToken)
            self.activityToken = nil
        }
        singleInstanceLock?.release()
        singleInstanceLock = nil
    }

    public func handleNotificationAction(_ actionID: String) {
        switch actionID {
        case NotificationActionID.startFocus:
            circadian?.notifyFocusNudgeAccepted()
            Task { @MainActor in
                await self.startDeepWorkFocusFromShortcut()
            }
        case NotificationActionID.resumeFocus:
            Task { @MainActor in
                _ = await self.resumePausedFocus(showToast: true)
            }
        case NotificationActionID.hydrateBottle:
            Task { @MainActor in
                await self.logBottleFromNotification(half: false)
            }
        case NotificationActionID.hydrateHalf:
            Task { @MainActor in
                await self.logBottleFromNotification(half: true)
            }
        case NotificationActionID.openToday:
            mainWindow?.load(path: "/today")
        case NotificationActionID.lockMorningPlan:
            Task { @MainActor in
                await self.lockMorningPlan(promoteYesterdayDrafts: true)
            }
        case NotificationActionID.keepMit1:
            Task { @MainActor in
                await self.keepMit1()
            }
        case NotificationActionID.closeDay:
            presentEveningShutdown()
        default:
            break
        }
    }

    @objc public func showPreferences() {
        preferencesWindow?.showPreferences()
    }

    @objc public func showPermissions() {
        permissions?.openOnboarding()
    }

    @objc public func hideApp() {
        NSApp.hide(nil)
    }

    @objc public func openHome() { mainWindow?.load(path: "/") }
    @objc public func openToday() { mainWindow?.load(path: "/today") }
    @objc public func openWorkout() { mainWindow?.load(path: "/workout") }
    @objc public func openJournal() { mainWindow?.load(path: "/journal") }
    @objc public func openCharts() { mainWindow?.load(path: "/charts") }
    @objc public func openSettings() { mainWindow?.load(path: "/settings") }

    @objc public func reloadWeb() {
        mainWindow?.reload()
    }

    @objc public func closeMainWindow() {
        mainWindow?.window?.performClose(nil)
    }

    private func applyStatus(_ status: DesktopStatus, fromPoller: Bool = false) {
        if !fromPoller {
            poller?.applyExternalStatus(status)
        }
        if let serverSimple = status.preferences?.simpleMode,
           let config = self.config,
           config.simpleMode != serverSimple {
            config.simpleMode = serverSimple
        }
        statusItem?.apply(status: status)
        hologram?.update(status: status)
        circadian?.handleStatus(status)
        focusLock?.handleStatus(status)
        focusIdle?.handleStatus(status)
        mirror?.syncToday(dayDate: status.todayDate, force: false)
        spotlight?.updateHabits(status.habits.items)
        spotlight?.updateOpenMits(status.tasks.resolvedOpenMits, localHour: status.circadian.localHour)
        topLockInBar?.updateFromServerStatus(status)
        let paused = status.desktop.trackingPaused || !(config?.trackingEnabled ?? true)
        activityMonitor?.setPaused(paused)
        statusItem?.applyTrackingPaused(paused)

        let fingerprint = StatusSyncFingerprint(status: status)
        let changed = lastStatusFingerprint != fingerprint
        lastStatusFingerprint = fingerprint
        if fromPoller, changed {
            pushPolledStatusToWeb()
        }
    }

    private func notifyWebActionCompleted() {
        webController?.evaluateDesktopEvent("actionCompleted", payloadJSON: "{\"ok\":true}")
    }

    private func notifyWebOCRSaved() {
        webController?.evaluateDesktopEvent("ocrSaved", payloadJSON: "{\"ok\":true}")
    }

    private func markWebRefreshIfHidden() {
        guard let webController else { return }
        if webController.lifecycleState != .liveVisible {
            webController.markPendingWebRefresh()
        }
    }

    private func pushPolledStatusToWeb() {
        guard let webController else { return }
        if webController.lifecycleState == .liveVisible {
            webController.evaluateDesktopEvent("status", payloadJSON: "{\"changed\":true}")
        } else {
            webController.markPendingWebRefresh()
        }
    }

    private func resumeWakeIsCoalesced(within interval: TimeInterval = 1.5) -> Bool {
        guard let lastResumedEventAt else { return false }
        return Date().timeIntervalSince(lastResumedEventAt) < interval
    }

    private func handleWindowBecameActive() {
        if !resumeWakeIsCoalesced() {
            lastResumedEventAt = Date()
            poller?.pollIfStale(maxAge: 5)
        }
        guard let webController else { return }
        if webController.shouldCoalesceResumedEvent() {
            webController.clearPendingWebRefresh()
            return
        }
        let stale = poller?.cachedAt.map { Date().timeIntervalSince($0) > 4 } ?? true
        if webController.pendingWebRefresh || stale {
            webController.evaluateDesktopEvent("status", payloadJSON: "{\"resumed\":true}")
            webController.clearPendingWebRefresh()
            webController.markResumedEvent()
            lastResumedEventAt = Date()
        }
    }

    private func scheduleDebouncedWebDataPoll() {
        webDataPollTask?.cancel()
        webDataPollTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 350_000_000)
            guard !Task.isCancelled else { return }
            self?.poller?.pollNow()
        }
    }

    private func scheduleDebouncedTelemetryPoll() {
        telemetryPollTask?.cancel()
        telemetryPollTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            guard !Task.isCancelled else { return }
            self?.poller?.pollNow()
        }
    }

    private func makeDiagnosticsSnapshot() -> DesktopDiagnosticsSnapshot {
        let info = activityMonitor?.diagnosticsInfo()
        let sample = ProcessResourceSampler.sample()
        let lifecycle = webController?.lifecycleState.rawValue ?? WebShellLifecycleState.liveVisible.rawValue
        let webkitMB = webController?.lifecycleState == .hibernated ? 0 : sample.webkitMemoryMB
        let resources = DesktopResourceDiagnostics(
            hostMemoryMB: sample.hostMemoryMB,
            webkitMemoryMB: webkitMB,
            webkitProcessCount: webController?.lifecycleState == .hibernated ? 0 : sample.webkitProcessCount,
            webLifecycleState: lifecycle,
            lastHibernatedAt: webController?.lastHibernatedAt,
            lastAuthWakeAt: webController?.lastAuthWakeAt,
            lastTokenRenewAt: webController?.lastTokenRenewAt,
            lastTokenRenewSource: webController?.lastTokenRenewSource,
            appNapAllowed: !ActivityScope.isElevated,
            lowPowerMode: sample.lowPowerMode,
            thermalState: sample.thermalState,
            pollIntervalSec: Int(poller?.currentInterval ?? 30),
            sensorModeLabel: activityMonitor?.sensorModeLabel ?? "5s active"
        )
        return DesktopDiagnosticsSnapshot(
            paired: keychain?.hasCredentials() ?? false,
            deviceId: config?.deviceId ?? "",
            deviceLabel: config?.deviceLabel ?? "",
            trackingPaused: activityMonitor?.isPaused ?? !(config?.trackingEnabled ?? true),
            pendingQueueCount: info?.pendingCount ?? 0,
            lastUploadedAt: info?.lastUploadedAt,
            lastUploadError: info?.lastUploadError,
            lastPolledAt: lastPolledAt,
            currentSample: info?.currentSample,
            resources: resources,
            statusIsStale: poller?.isStale ?? false,
            lastStatusCachedAt: poller?.cachedAt
        )
    }

    private func handleStatusOffline(_ lastError: String?) {
        guard keychain?.hasCredentials() == true, let status = poller?.latestStatus else {
            statusItem?.clearStatusAndApplyOffline(lastError: lastError)
            return
        }
        applyCachedStatus(status, cachedAt: poller?.cachedAt ?? Date(), lastError: lastError)
    }

    private func applyCachedStatus(_ status: DesktopStatus, cachedAt: Date, lastError: String? = nil) {
        statusItem?.applyCached(status: status, cachedAt: cachedAt, lastError: lastError)
        hologram?.update(status: status)
        circadian?.handleStatus(status)
        focusLock?.handleStatus(status)
        focusIdle?.handleStatus(status)
        spotlight?.updateHabits(status.habits.items)
        spotlight?.updateOpenMits(status.tasks.resolvedOpenMits, localHour: status.circadian.localHour)
        focusPill?.update(status: status)
    }

    private func undoLastBottle() async {
        let result = await dispatcher?.hydrateUndo()
        guard case .success(let status) = result else { return }
        let hydration = status?.hydration ?? poller?.latestStatus?.hydration
        if let hydration {
            toast?.show("Undo · \(HUDTitleFormatter.formatBottles(hydration.todayBottles))/\(hydration.goalBottles)")
        } else {
            toast?.show("Undo last bottle")
        }
    }

    private func logBottleFromNotification(half: Bool) async {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = half ? await dispatcher?.hydrateHalf() : await dispatcher?.hydrateBottle()
        guard case .success(let status) = result else { return }
        let hydration = status?.hydration ?? poller?.latestStatus?.hydration
        guard let hydration else { return }
        toast?.show(
            HUDToastCopy.bottle(
                todayBottles: hydration.todayBottles,
                goalBottles: hydration.goalBottles,
                half: half
            )
        )
    }

    private func hibernateHiddenWindow() {
        mainWindow?.window?.orderOut(nil)
        webController?.handleWindowVisibilityChanged(visible: false)
        webController?.hibernateNowIfHidden()
    }

    private func captureSnap(mode: SnapCaptureMode, targetAppPID: pid_t?) {
        statusItem?.closePopover()
        let resolved = frontmostTracker?.resolvedCapturePID(explicit: targetAppPID) ?? targetAppPID
        ocr?.captureSnap(mode: mode, targetAppPID: resolved)
    }

    private func performInlineCaptureNote(_ text: String) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.captureNote(text)
        switch result {
        case .success:
            statusItem?.showFeedback("Saved note")
            statusItem?.markInlineCaptureSucceeded()
        case .failure(let error):
            statusItem?.showFeedback(error.localizedDescription, isError: true)
        case .none:
            break
        }
    }

    private func performInlineCaptureTask(_ title: String, isPriority: Bool) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.captureTask(title, isPriority: isPriority)
        switch result {
        case .success:
            statusItem?.showFeedback(isPriority ? "Saved MIT" : "Saved task")
            if isPriority {
                statusItem?.markMitAddSucceeded()
            } else {
                statusItem?.markInlineCaptureSucceeded()
            }
        case .failure(let error):
            let message = error.localizedDescription
            if isPriority, message.localizedCaseInsensitiveContains("MIT slots") {
                statusItem?.showFeedback("All 3 MIT slots are taken for today.", isError: true)
            } else {
                statusItem?.showFeedback(message, isError: true)
            }
        case .none:
            break
        }
    }

    private func performInlineAppendScratchpad(_ text: String) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.appendScratchpad(text: text)
        switch result {
        case .success:
            statusItem?.showFeedback("Appended scratchpad")
            statusItem?.markInlineCaptureSucceeded()
            statusItem?.markScratchpadAppendSucceeded()
        case .failure(let error):
            statusItem?.showFeedback(error.localizedDescription, isError: true)
        case .none:
            break
        }
    }

    private func performExtendFocus(minutes: Int = 5) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.extendFocus(minutes: minutes)
        switch result {
        case .success:
            statusItem?.showFeedback("Extended focus +\(minutes)m")
        case .failure(let error):
            statusItem?.showFeedback(error.localizedDescription, isError: true)
        case .none:
            break
        }
    }

    private func presentEveningShutdown() {
        if eveningSheet == nil, let dispatcher {
            eveningSheet = EveningShutdownSheetController(
                dispatcher: dispatcher,
                onToast: { [weak self] text in
                    self?.toast?.show(text)
                }
            )
        }
        eveningSheet?.present(status: poller?.latestStatus)
    }

    private func lockMorningPlan(promoteYesterdayDrafts: Bool) async {
        defer { statusItem?.setRitualActionInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = await dispatcher?.saveMorningRitual(promoteYesterdayDrafts: promoteYesterdayDrafts)
        guard case .success = result else { return }
        toast?.show(promoteYesterdayDrafts ? "Morning plan locked · drafts promoted" : "Morning plan locked")
    }

    private func keepMit1() async {
        defer { statusItem?.setRitualActionInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = await dispatcher?.trimMitsToSlot1()
        guard case .success = result else { return }
        toast?.show("Kept MIT 1")
    }

    private func saveInlineDayCheckin(dayRating: Int?, energyLevel: Int?) async {
        defer { statusItem?.setRitualActionInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = await dispatcher?.saveDayCheckin(dayRating: dayRating, energyLevel: energyLevel)
        guard case .success = result else { return }
        if let dayRating {
            toast?.show("Day \(dayRating)")
        } else if let energyLevel {
            toast?.show("Energy \(energyLevel)")
        }
    }

    private func harvestUnloggedDeepWork() async {
        defer { statusItem?.setHarvestInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        guard let status = poller?.latestStatus else { return }
        let unlogged = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
        guard unlogged >= 25 else { return }
        let minutes = QuickActionDispatcher.clampedUntrackedFocusMinutes(unlogged)
        let result = await dispatcher?.logUntrackedFocus(durationMin: minutes)
        guard case .success = result else { return }
        toast?.show("Saved +\(minutes)m Mac deep work")
    }

    private func handleMorningWake() {
        Task { @MainActor [weak self] in
            guard let self, let api = self.api else { return }
            guard var fresh = try? await api.fetchStatus() else { return }
            self.lastPolledAt = Date()
            self.applyStatus(fresh)
            if fresh.wakeBriefing.firstMorningSyncNeeded {
                _ = try? await api.postWhoopSync()
                if let synced = try? await api.fetchStatus() {
                    fresh = synced
                    self.lastPolledAt = Date()
                    self.applyStatus(synced)
                }
            }
            self.circadian?.handleMorningWake(status: fresh, skipWhoopSync: true)
            self.mirror?.syncToday(dayDate: fresh.todayDate, force: true)
        }
    }

    private func setSimpleModeFromNative(_ enabled: Bool) {
        config?.simpleMode = enabled
        let payloadJSON = enabled ? "{\"enabled\":true}" : "{\"enabled\":false}"
        mainWindow?.evaluateDesktopEvent("simpleModeChanged", payloadJSON: payloadJSON)
        statusItem?.showFeedback(enabled ? "Simple Mode on" : "Calm Standard mode")
        Task { @MainActor [weak self] in
            guard let self, let api = self.api else { return }
            try? await api.setSimpleMode(enabled)
        }
    }

    private func handleWebCommand(type: String, payload: [String: Any]) {
        switch type {
        case "sleepModeStart":
            guard let config else { return }
            var alarm = config.sleepAlarmSpec
            if let hhmm = payload["alarmTime"] as? String, let parsed = SleepAlarmSpec.parseHHMM(hhmm) {
                alarm.hour = parsed.hour
                alarm.minute = parsed.minute
            }
            if let enabled = payload["alarmEnabled"] as? Bool {
                alarm.enabled = enabled
            }
            Task { @MainActor in
                _ = await self.sleepSanctuary?.enterSleepMode(
                    alarm: alarm,
                    whitelistBundleIDs: Set(config.sleepKeepOpenBundleIDs)
                )
            }
        case "sleepModeUpdateAlarm":
            guard let config else { return }
            var alarm = config.sleepAlarmSpec
            if let hhmm = payload["alarmTime"] as? String, let parsed = SleepAlarmSpec.parseHHMM(hhmm) {
                alarm.hour = parsed.hour
                alarm.minute = parsed.minute
                config.sleepWakeHour = parsed.hour
                config.sleepWakeMinute = parsed.minute
            }
            if let enabled = payload["alarmEnabled"] as? Bool {
                alarm.enabled = enabled
                config.sleepAlarmEnabled = enabled
            }
            sleepSanctuary?.updateAlarm(alarm)
        case "sleepModeWhoopEarly":
            _ = sleepSanctuary?.dismissForWhoopEarlyWake()
        case "sleepModeDismiss":
            _ = sleepSanctuary?.dismiss(wakeSource: .manual)
        case "lockInStart":
            let subject = (payload["subject"] as? String) ?? "Lock-In"
            let kind = (payload["kind"] as? String) ?? "study"
            let mode = (payload["mode"] as? String) ?? "stopwatch"
            let plannedMin = payload["plannedMin"] as? Int
            _ = lockInEngine?.start(customSubject: subject, kind: kind, mode: mode, plannedMin: plannedMin)
            topLockInBar?.refresh()
        case "lockInStop":
            _ = lockInEngine?.finish(focusRating: nil, notes: nil)
            topLockInBar?.refresh()
        case "openSnap":
            captureSnap(
                mode: .region,
                targetAppPID: frontmostTracker?.resolvedCapturePID(explicit: nil)
            )
        case "setSimpleMode", "syncSimpleModeFromWeb":
            if let enabled = payload["enabled"] as? Bool, let config = self.config {
                if config.simpleMode != enabled {
                    config.simpleMode = enabled
                }
            }
        default:
            break
        }
    }

    public func dispatchCommand(_ command: MalexCommand) {
        switch command {
        case .hydrateBottle:
            Task { @MainActor in _ = await self.dispatcher?.hydrateBottle() }
        case .hydrateHalf:
            Task { @MainActor in _ = await self.dispatcher?.hydrateHalf() }
        case .hydrateUndo:
            Task { @MainActor in await self.undoLastBottle() }
        case .toggleFocus:
            Task { @MainActor in _ = await self.dispatcher?.toggleFocus(currentStatus: self.poller?.latestStatus) }
        case .startFocusPreset(let subject, let mode, let plannedMin):
            _ = lockInEngine?.start(customSubject: subject, kind: "deep_work", mode: mode, plannedMin: plannedMin)
            Task { @MainActor in
                _ = await self.dispatcher?.startFocus(
                    subject: subject,
                    kind: "deep_work",
                    mode: mode,
                    plannedMin: plannedMin
                )
            }
        case .startLockInPreset(let preset):
            _ = lockInEngine?.start(preset: preset)
            if let launch = preset.launchUrl, let url = URL(string: launch) {
                NSWorkspace.shared.open(url)
            }
            Task { @MainActor in
                _ = await self.dispatcher?.startFocus(
                    subject: preset.label,
                    kind: preset.kind,
                    mode: preset.defaultMode,
                    plannedMin: preset.defaultMode == "stopwatch" ? nil : preset.defaultPlannedMin
                )
            }
        case .trimLockInIdle:
            lockInEngine?.trimIdleAndResume()
            statusItem?.applyLockInIdlePrompt(awaySeconds: nil)
            topLockInBar?.refresh()
            toast?.show("Trimmed idle time · Lock-In resumed")
        case .keepLockInIdle:
            lockInEngine?.keepIdleAndResume()
            statusItem?.applyLockInIdlePrompt(awaySeconds: nil)
            topLockInBar?.refresh()
            toast?.show("Kept off-screen time · Lock-In resumed")
        case .pauseResumeFocus:
            Task { @MainActor in _ = await self.dispatcher?.pauseOrResumeFocus(currentStatus: self.poller?.latestStatus) }
        case .stopFocus(let rating):
            _ = lockInEngine?.finish(focusRating: rating, notes: nil)
            Task { @MainActor in _ = await self.dispatcher?.stopFocus(rating: rating) }
        case .extendFocus(let minutes):
            Task { @MainActor in await self.performExtendFocus(minutes: minutes) }
        case .startMitFocus(let title, let taskId):
            Task { @MainActor in
                _ = await self.dispatcher?.startFocus(
                    subject: title,
                    kind: "deep_work",
                    mode: "countdown",
                    plannedMin: 50,
                    taskId: taskId
                )
            }
        case .toggleFocusPill:
            guard let config else { return }
            let next = !config.focusPillEnabled
            config.focusPillEnabled = next
            topLockInBar?.isEnabled = next
            statusItem?.applyFocusPillEnabled(next)
        case .toggleHabit(let habitId, let completed):
            Task { @MainActor in _ = await self.dispatcher?.toggleHabit(habitId: habitId, completed: completed) }
        case .completeTask(let taskId):
            Task { @MainActor in _ = await self.dispatcher?.completeTask(taskId: taskId, done: true) }
        case .openSpotlight:
            spotlight?.toggleSpotlight()
        case .captureSnapWindow(let pid):
            captureSnap(mode: .window, targetAppPID: pid)
        case .captureSnapRegion(let pid):
            captureSnap(mode: .region, targetAppPID: pid)
        case .inlineCaptureNote(let text):
            Task { @MainActor in await self.performInlineCaptureNote(text) }
        case .inlineCaptureTask(let title, let isPriority):
            Task { @MainActor in await self.performInlineCaptureTask(title, isPriority: isPriority) }
        case .inlineAppendScratchpad(let text):
            Task { @MainActor in await self.performInlineAppendScratchpad(text) }
        case .copySnapImage(let id):
            _ = archiveStore?.copyImageToPasteboard(id: id)
        case .copySnapText(let id):
            _ = archiveStore?.copyTextToPasteboard(id: id)
        case .revealSnap(let id):
            archiveStore?.revealInFinder(id: id)
        case .deleteSnap(let id):
            try? archiveStore?.deleteSnap(id: id)
            statusItem?.refreshRecentSnaps()
        case .openSnapsFolder:
            archiveStore?.openFolder()
        case .syncWhoop:
            Task { @MainActor in _ = await self.dispatcher?.syncWhoop() }
        case .lockMorningPlan(let promote):
            Task { @MainActor in await self.lockMorningPlan(promoteYesterdayDrafts: promote) }
        case .keepMit1:
            Task { @MainActor in await self.keepMit1() }
        case .closeDay:
            presentEveningShutdown()
        case .saveDayCheckin(let dayRating, let energyLevel):
            Task { @MainActor in await self.saveInlineDayCheckin(dayRating: dayRating, energyLevel: energyLevel) }
        case .harvestUnloggedDeepWork:
            Task { @MainActor in await self.harvestUnloggedDeepWork() }
        case .enterSleepMode:
            Task { @MainActor in
                guard let config = self.config else { return }
                _ = await self.sleepSanctuary?.enterSleepMode(
                    alarm: config.sleepAlarmSpec,
                    whitelistBundleIDs: Set(config.sleepKeepOpenBundleIDs)
                )
            }
        case .exitSleepMode(let source):
            let wakeSource = SleepWakeSource(rawValue: source) ?? .manual
            _ = sleepSanctuary?.dismiss(wakeSource: wakeSource)
        case .setSimpleMode(let enabled):
            setSimpleModeFromNative(enabled)
        case .toggleTrackingPause:
            toggleTrackingPause()
        case .toggleHologram:
            guard let hologram else { return }
            let next = !hologram.isVisible
            hologram.setVisible(next)
            config?.hologramVisible = next
        case .openMainWindow(let path):
            if let path {
                mainWindow?.load(path: path)
            } else {
                mainWindow?.showMainWindow()
            }
        case .openPreferences:
            showPreferences()
        case .quitApp:
            NSApp.terminate(nil)
        }
    }

    private func applyTrackingEnabled(_ enabled: Bool) {
        guard let activityMonitor else { return }
        activityMonitor.start()
        activityMonitor.setPaused(!enabled)
        if !enabled {
            activityMonitor.flushNow()
        }
        statusItem?.applyTrackingPaused(!enabled)
    }

    private func toggleTrackingPause() {
        guard let activityMonitor else { return }
        let next = !activityMonitor.isPaused
        activityMonitor.setPaused(next)
        statusItem?.applyTrackingPaused(next)
        Task { @MainActor in
            _ = await dispatcher?.setTrackingPaused(next)
        }
    }

    private func isPaired() -> Bool {
        keychain?.hasCredentials() == true
    }

    private func handleBottleHotKey() {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        Task { @MainActor in
            let result = await dispatcher?.hydrateBottle()
            guard case .success(let status) = result else { return }
            let hydration = status?.hydration ?? poller?.latestStatus?.hydration
            guard let hydration else { return }
            toast?.show(
                HUDToastCopy.bottle(
                    todayBottles: hydration.todayBottles,
                    goalBottles: hydration.goalBottles,
                    half: false
                )
            )
        }
    }

    private func handleFocusHotKey() {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        Task { @MainActor in
            switch HUDTitleFormatter.nextFocusHotKeyAction(for: poller?.latestStatus?.focus.active) {
            case .start:
                await startDeepWorkFocusFromShortcut()
            case .pause:
                _ = await pauseRunningFocus(showToast: true)
            case .resume:
                _ = await resumePausedFocus(showToast: true)
            }
        }
    }

    private func startDeepWorkFocusFromShortcut() async {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        if poller?.latestStatus?.focus.active != nil {
            return
        }
        let result = await dispatcher?.startFocus(
            subject: "Deep work",
            kind: "deep_work",
            mode: "stopwatch"
        )
        guard case .success = result else { return }
        toast?.show(HUDToastCopy.focusStarted(subject: "Deep work"))
    }

    @discardableResult
    private func pauseRunningFocus(showToast: Bool = false) async -> Bool {
        guard let active = poller?.latestStatus?.focus.active, active.pausedAt == nil else {
            return false
        }
        let result = await dispatcher?.pauseOrResumeFocus(currentStatus: poller?.latestStatus)
        guard case .success = result else { return false }
        if showToast {
            toast?.show(HUDToastCopy.focusPaused)
        }
        return true
    }

    @discardableResult
    private func resumePausedFocus(showToast: Bool = false) async -> Bool {
        guard let active = poller?.latestStatus?.focus.active, active.pausedAt != nil else {
            return false
        }
        let result = await dispatcher?.pauseOrResumeFocus(currentStatus: poller?.latestStatus)
        guard case .success = result else { return false }
        if showToast {
            toast?.show(HUDToastCopy.focusResumed)
        }
        return true
    }

    private func installMainMenu() {
        let mainMenu = NSMenu()

        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "MalexOS")
        appMenu.addItem(withTitle: "Preferences…", action: #selector(showPreferences), keyEquivalent: ",").target = self
        appMenu.addItem(withTitle: "Permissions…", action: #selector(showPermissions), keyEquivalent: "").target = self
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide MalexOS", action: #selector(hideApp), keyEquivalent: "h").target = self
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit MalexOS", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Home", action: #selector(openHome), keyEquivalent: "1").target = self
        viewMenu.addItem(withTitle: "Today", action: #selector(openToday), keyEquivalent: "2").target = self
        viewMenu.addItem(withTitle: "Workout", action: #selector(openWorkout), keyEquivalent: "3").target = self
        viewMenu.addItem(withTitle: "Journal", action: #selector(openJournal), keyEquivalent: "4").target = self
        viewMenu.addItem(withTitle: "Charts", action: #selector(openCharts), keyEquivalent: "5").target = self
        viewMenu.addItem(withTitle: "Settings", action: #selector(openSettings), keyEquivalent: "6").target = self
        viewMenu.addItem(NSMenuItem.separator())
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadWeb), keyEquivalent: "r").target = self
        viewMenu.addItem(withTitle: "Close Window", action: #selector(closeMainWindow), keyEquivalent: "w").target = self
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        NSApp.mainMenu = mainMenu
    }
}
