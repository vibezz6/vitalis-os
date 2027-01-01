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
    private var lastPolledAt: Date?
    private var lastStatusFingerprint: StatusSyncFingerprint?
    private var lastResumedEventAt: Date?
    private var webDataPollTask: Task<Void, Never>?
    private var telemetryPollTask: Task<Void, Never>?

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
            },
            onFocusStopped: { [weak self] in
                self?.circadian?.notifyFocusStopped()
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
                self.focusIdle?.handleSample(sample, status: self.poller?.latestStatus)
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
        focusPill.setEnabled(config.focusPillEnabled)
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
            self?.statusItem?.refreshRecentSnaps()
        }
        self.ocr = ocr

        let statusItem = StatusItemController(
            onHydrateBottle: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.hydrateBottle()
                }
            },
            onToggleFocus: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.toggleFocus(currentStatus: self?.poller?.latestStatus)
                }
            },
            onOpenSpotlight: { [weak self] in
                self?.spotlight?.toggleSpotlight()
            },
            onScreenOCR: { [weak self] pid in
                self?.captureSnap(mode: .window, targetAppPID: pid)
            },
            onRegionOCR: { [weak self] pid in
                self?.captureSnap(mode: .region, targetAppPID: pid)
            },
            onLockMorningPlan: { [weak self] promote in
                Task { @MainActor in
                    await self?.lockMorningPlan(promoteYesterdayDrafts: promote)
                }
            },
            onKeepMit1: { [weak self] in
                Task { @MainActor in
                    await self?.keepMit1()
                }
            },
            onCloseDay: { [weak self] in
                self?.presentEveningShutdown()
            },
            onSaveDayCheckin: { [weak self] dayRating, energyLevel in
                Task { @MainActor in
                    await self?.saveInlineDayCheckin(dayRating: dayRating, energyLevel: energyLevel)
                }
            },
            onHarvestUnlogged: { [weak self] in
                Task { @MainActor in
                    await self?.harvestUnloggedDeepWork()
                }
            },
            onTogglePause: { [weak self] in
                self?.toggleTrackingPause()
            },
            onToggleHologram: { [weak self] in
                guard let self, let hologram = self.hologram else { return }
                let next = !hologram.isVisible
                hologram.setVisible(next)
                self.config?.hologramVisible = next
            },
            onOpenMain: { [weak self] in
                self?.mainWindow?.showMainWindow()
            },
            onOpenPreferences: { [weak self] in
                self?.showPreferences()
            },
            onQuit: {
                NSApp.terminate(nil)
            },
            onHydrateHalf: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.hydrateHalf()
                }
            },
            onHydrateUndo: { [weak self] in
                Task { @MainActor in
                    await self?.undoLastBottle()
                }
            },
            onToggleHabit: { [weak self] habitId, completed in
                Task { @MainActor in
                    _ = await self?.dispatcher?.toggleHabit(habitId: habitId, completed: completed)
                }
            },
            onStartFocusPreset: { [weak self] subject, mode, plannedMin in
                Task { @MainActor in
                    _ = await self?.dispatcher?.startFocus(
                        subject: subject,
                        kind: "deep_work",
                        mode: mode,
                        plannedMin: plannedMin
                    )
                }
            },
            onPauseResumeFocus: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.pauseOrResumeFocus(currentStatus: self?.poller?.latestStatus)
                }
            },
            onStopFocusWithRating: { [weak self] rating in
                Task { @MainActor in
                    _ = await self?.dispatcher?.stopFocus(rating: rating)
                }
            },
            onCompleteTask: { [weak self] taskId in
                Task { @MainActor in
                    _ = await self?.dispatcher?.completeTask(taskId: taskId, done: true)
                }
            },
            onStartMitFocus: { [weak self] title, taskId in
                Task { @MainActor in
                    _ = await self?.dispatcher?.startFocus(
                        subject: title,
                        kind: "deep_work",
                        mode: "countdown",
                        plannedMin: 50,
                        taskId: taskId
                    )
                }
            },
            onSyncWhoop: { [weak self] in
                Task { @MainActor in
                    _ = await self?.dispatcher?.syncWhoop()
                }
            },
            onToggleFocusPill: { [weak self] in
                guard let self, let config = self.config else { return }
                let next = !config.focusPillEnabled
                config.focusPillEnabled = next
                self.focusPill?.setEnabled(next)
                self.statusItem?.applyFocusPillEnabled(next)
            },
            onInlineCaptureNote: { [weak self] text in
                Task { @MainActor in
                    await self?.performInlineCaptureNote(text)
                }
            },
            onInlineCaptureTask: { [weak self] title, isPriority in
                Task { @MainActor in
                    await self?.performInlineCaptureTask(title, isPriority: isPriority)
                }
            },
            onInlineAppendScratchpad: { [weak self] text in
                Task { @MainActor in
                    await self?.performInlineAppendScratchpad(text)
                }
            },
            onExtendFocus: { [weak self] in
                Task { @MainActor in
                    await self?.performExtendFocus()
                }
            },
            onCopySnapImage: { [weak self] id in
                _ = self?.archiveStore?.copyImageToPasteboard(id: id)
            },
            onCopySnapText: { [weak self] id in
                _ = self?.archiveStore?.copyTextToPasteboard(id: id)
            },
            onRevealSnap: { [weak self] id in
                self?.archiveStore?.revealInFinder(id: id)
            },
            onDeleteSnap: { [weak self] id in
                try? self?.archiveStore?.deleteSnap(id: id)
                self?.statusItem?.refreshRecentSnaps()
            },
            onOpenSnapsFolder: { [weak self] in
                self?.archiveStore?.openFolder()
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
        webController.onWindowBecameActive = { [weak self] in
            self?.handleWindowBecameActive()
        }
        activityMonitor.onUploaded = { [weak self] _ in
            Task { @MainActor in
                self?.scheduleDebouncedTelemetryPoll()
            }
        }

        NotificationCenter.default.addObserver(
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
                self?.focusPill?.setEnabled(enabled)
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
        activityMonitor?.flushNow()
        hotKeyCenter?.unregisterAll()
        frontmostTracker?.stop()
        screenLockObserver?.stop()
        poller?.stop()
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
        statusItem?.apply(status: status)
        hologram?.update(status: status)
        circadian?.handleStatus(status)
        focusLock?.handleStatus(status)
        focusIdle?.handleStatus(status)
        mirror?.syncToday(dayDate: status.todayDate, force: false)
        spotlight?.updateHabits(status.habits.items)
        spotlight?.updateOpenMits(status.tasks.resolvedOpenMits, localHour: status.circadian.localHour)
        focusPill?.update(status: status)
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

    private func performExtendFocus() async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.extendFocus(minutes: 5)
        switch result {
        case .success:
            statusItem?.showFeedback("Extended focus +5m")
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
            guard let fresh = try? await api.fetchStatus() else { return }
            self.lastPolledAt = Date()
            self.applyStatus(fresh)
            self.circadian?.handleMorningWake(status: fresh)
            self.mirror?.syncToday(dayDate: fresh.todayDate, force: true)
            if fresh.wakeBriefing.firstMorningSyncNeeded {
                await self.repollAfterMorningWhoopSync(previous: fresh)
            }
        }
    }

    private func repollAfterMorningWhoopSync(previous: DesktopStatus) async {
        guard let api else { return }
        for _ in 0..<12 {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            guard let updated = try? await api.fetchStatus() else { continue }
            lastPolledAt = Date()
            applyStatus(updated)
            if updated.whoop.lastSyncedAt != previous.whoop.lastSyncedAt
                || updated.vitals.recoveryScore != previous.vitals.recoveryScore
                || updated.wakeBriefing.firstMorningSyncNeeded == false {
                return
            }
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
