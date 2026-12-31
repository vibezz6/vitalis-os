import AppKit
import Foundation

@MainActor
public final class AppDelegate: NSObject, NSApplicationDelegate {
    private var activityToken: NSObjectProtocol?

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
    private var circadian: CircadianGuard?
    private var mirror: ObsidianMirror?
    private var hologram: AmbientHologramController?
    private var permissions: PermissionCenter?
    private var webController: MalexWebViewController?
    private var mainWindow: MainWindowController?
    private var preferencesWindow: PreferencesWindowController?
    private var lastPolledAt: Date?

    public override init() {
        super.init()
    }

    public func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        activityToken = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiatedAllowingIdleSystemSleep, .automaticTerminationDisabled],
            reason: "MalexOS always-on companion"
        )

        let config = AppConfig.shared
        let keychain = KeychainStore.shared
        self.config = config
        self.keychain = keychain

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

        let circadian = CircadianGuard(
            enabledProvider: { AppConfig.shared.circadianEnabled },
            focusShortcutProvider: { AppConfig.shared.focusShortcutName },
            onReturnToMalexOS: { [weak self] in
                self?.mainWindow?.showMainWindow()
            }
        )
        circadian.attachAPI(api)
        self.circadian = circadian

        let dispatcher = QuickActionDispatcher(
            api: api,
            onStatusUpdated: { [weak self] status in
                self?.applyStatus(status)
                self?.notifyWebActionCompleted()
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
                self?.applyStatus(status)
            },
            onOffline: { [weak self] lastError in
                self?.statusItem?.applyOffline(lastError: lastError)
            }
        )
        self.poller = poller

        let activityMonitor = ActivityMonitorService(
            api: api,
            deviceIdProvider: { AppConfig.shared.deviceId },
            idleThresholdProvider: { AppConfig.shared.idleThresholdSec },
            onSample: { [weak self] sample in
                self?.circadian?.handleSample(sample, status: self?.poller?.latestStatus)
            },
            onMorningWake: { [weak self] in
                self?.handleMorningWake()
            },
            customRulesProvider: { [weak self] in self?.config?.customRules ?? [] }
        )
        self.activityMonitor = activityMonitor

        let spotlight = SpotlightHUDController(
            dispatcher: dispatcher,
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
            onOpenMain: { [weak self] in
                self?.mainWindow?.showMainWindow()
            }
        )
        focusPill.setEnabled(config.focusPillEnabled)
        self.focusPill = focusPill

        let ocr = ScreenOCRService(
            api: api,
            permissions: permissions,
            onSaved: { [weak self] destination, _ in
                switch destination {
                case .vault:
                    self?.mainWindow?.load(path: "/today?view=vault")
                case .journal:
                    self?.mainWindow?.load(path: "/journal")
                }
            }
        )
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
                self?.ocr?.captureAndOCR(destination: .vault, targetAppPID: pid)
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
            }
        )
        statusItem.applyFocusPillEnabled(config.focusPillEnabled)
        self.statusItem = statusItem

        let hotKeyCenter = HotKeyCenter(
            onSpotlight: { [weak self] in
                self?.spotlight?.toggleSpotlight()
            },
            onScreenOCR: { [weak self] in
                self?.ocr?.captureAndOCR(destination: .vault, targetAppPID: nil)
            }
        )
        self.hotKeyCenter = hotKeyCenter

        api.rePairProvider = { [weak webController] in
            await webController?.requestFreshAccessToken()
        }

        webController.onPaired = { [weak self] in
            self?.poller?.pollNow()
            self?.preferencesWindow?.refreshStatus()
        }
        webController.onPairingStateChanged = { [weak self] in
            self?.preferencesWindow?.refreshStatus()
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
                self?.statusItem?.applyOffline(lastError: DesktopAPIError.notAuthenticated.errorDescription)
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
            }
        )
        self.preferencesWindow = preferencesWindow

        installMainMenu()
        hologram.setVisible(config.hologramVisible)
        activityMonitor.start()
        applyTrackingEnabled(config.trackingEnabled)
        _ = hotKeyCenter.registerAll()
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

    public func applicationWillTerminate(_ notification: Notification) {
        activityMonitor?.flushNow()
        hotKeyCenter?.unregisterAll()
        poller?.stop()
        if let activityToken {
            ProcessInfo.processInfo.endActivity(activityToken)
            self.activityToken = nil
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

    private func applyStatus(_ status: DesktopStatus) {
        poller?.applyExternalStatus(status)
        statusItem?.apply(status: status)
        hologram?.update(status: status)
        circadian?.handleStatus(status)
        mirror?.syncToday(dayDate: status.todayDate)
        spotlight?.updateHabits(status.habits.items)
        focusPill?.update(status: status)
        if status.desktop.trackingPaused {
            activityMonitor?.setPaused(true)
            statusItem?.applyTrackingPaused(true)
        }
    }

    private func notifyWebActionCompleted() {
        webController?.evaluateDesktopEvent("actionCompleted", payloadJSON: "{\"ok\":true}")
    }

    private func makeDiagnosticsSnapshot() -> DesktopDiagnosticsSnapshot {
        let info = activityMonitor?.diagnosticsInfo()
        return DesktopDiagnosticsSnapshot(
            paired: keychain?.hasCredentials() ?? false,
            deviceId: config?.deviceId ?? "",
            deviceLabel: config?.deviceLabel ?? "",
            trackingPaused: activityMonitor?.isPaused ?? !(config?.trackingEnabled ?? true),
            pendingQueueCount: info?.pendingCount ?? 0,
            lastUploadedAt: info?.lastUploadedAt,
            lastUploadError: info?.lastUploadError,
            lastPolledAt: lastPolledAt,
            currentSample: info?.currentSample
        )
    }

    private func handleMorningWake() {
        Task { @MainActor [weak self] in
            guard let self, let api = self.api else { return }
            guard let fresh = try? await api.fetchStatus() else { return }
            self.lastPolledAt = Date()
            self.poller?.applyExternalStatus(fresh)
            self.applyStatus(fresh)
            self.circadian?.handleMorningWake(status: fresh)
            self.mirror?.syncToday(dayDate: fresh.todayDate)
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
