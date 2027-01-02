import AppKit
import ApplicationServices
import Combine
import CoreGraphics
import SwiftUI

/// Bounded FIFO set of completed focus session IDs so multi-month 24/7 uptime
/// cannot accumulate unbounded memory while still preventing duplicate completion chimes.
public struct BoundedFocusIdHistory: Equatable, Sendable {
    public let maxEntries: Int
    private var ordered: [String] = []
    private var membership: Set<String> = []

    public init(maxEntries: Int = 64) {
        self.maxEntries = max(1, maxEntries)
    }

    public var count: Int { ordered.count }
    public var ids: [String] { ordered }

    public func contains(_ id: String) -> Bool {
        membership.contains(id)
    }

    @discardableResult
    public mutating func insert(_ id: String) -> Bool {
        guard !id.isEmpty, !membership.contains(id) else { return false }
        ordered.append(id)
        membership.insert(id)
        trimToCapacity()
        return true
    }

    public mutating func prune(retaining activeId: String?) {
        guard let activeId else {
            trimToCapacity()
            return
        }
        let hadActive = membership.contains(activeId)
        trimToCapacity()
        if hadActive && !membership.contains(activeId) {
            insert(activeId)
        }
    }

    public mutating func removeAll() {
        ordered.removeAll(keepingCapacity: false)
        membership.removeAll(keepingCapacity: false)
    }

    private mutating func trimToCapacity() {
        while ordered.count > maxEntries {
            let evicted = ordered.removeFirst()
            membership.remove(evicted)
        }
    }
}

@MainActor
public final class StatusItemController: NSObject, StatusPresenting, NSPopoverDelegate, NSMenuDelegate {
    private let onCommand: (MalexCommand) -> Void
    private let onLoadSnapThumbnail: (String) -> NSImage?
    private let recentSnapsProvider: @Sendable () -> [SnapIndexEntry]
    private let snapTodayCountProvider: @Sendable () -> Int
    private let externalPIDProvider: () -> pid_t?
    public var onPopoverWillOpen: (() -> Void)?
    public var onMenuBarItemHidden: (() -> Void)?
    public private(set) var menuBarItemVisibilityHidden: Bool = false

    private let statusItem: NSStatusItem
    private let popover: NSPopover
    private let model: MenuBarPopoverModel
    private var hostingController: NSHostingController<MenuBarPopoverView>?
    private var focusTickTimer: Timer?
    private var focusCompletionTimer: Timer?
    private var currentStatus: DesktopStatus?
    private var isOffline = true
    private var cachedAt: Date?
    private var frozenCapturePID: pid_t?
    private var lastFormattedTitleKey: String?
    private var screensAsleep = false
    private var completedFocusIds = BoundedFocusIdHistory(maxEntries: 64)
    private var cancellables: Set<AnyCancellable> = []
    private var popoverKeyMonitor: Any?
    private var popoverObservers: [NSObjectProtocol] = []
    private var recentSnapsRefreshGeneration = 0
    private var recentSnapsTask: Task<Void, Never>?
    private var snapTriggerTask: Task<Void, Never>?
    private var feedbackClearTask: Task<Void, Never>?

    public var presentedStatus: DesktopStatus? { currentStatus }

    /// macOS 26 Tahoe allows users to hide menu bar extras in System Settings -> Menu Bar.
    /// Evaluates visibility 2s after launch without blocking UI.
    public func evaluateMenuBarVisibilityNow() -> Bool {
        let hidden = statusItem.button?.window?.screen == nil
        menuBarItemVisibilityHidden = hidden
        return !hidden
    }

    private func scheduleMenuBarVisibilityCheck() {
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard let self else { return }
            if !self.evaluateMenuBarVisibilityNow() {
                self.onMenuBarItemHidden?()
            }
        }
    }

    public init(
        onCommand: @escaping (MalexCommand) -> Void = { _ in },
        onLoadSnapThumbnail: @escaping (String) -> NSImage? = { _ in nil },
        recentSnapsProvider: @escaping @Sendable () -> [SnapIndexEntry] = { [] },
        snapTodayCountProvider: @escaping @Sendable () -> Int = { 0 },
        externalPIDProvider: @escaping () -> pid_t? = { nil }
    ) {
        self.onCommand = onCommand
        self.onLoadSnapThumbnail = onLoadSnapThumbnail
        self.recentSnapsProvider = recentSnapsProvider
        self.snapTodayCountProvider = snapTodayCountProvider
        self.externalPIDProvider = externalPIDProvider
        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        self.popover = NSPopover()
        self.model = MenuBarPopoverModel()
        super.init()
        model.hologramVisible = AppConfig.shared.hologramVisible
        model.simpleMode = AppConfig.shared.simpleMode
        configureStatusItem()
        configurePopover()
        scheduleMenuBarVisibilityCheck()
        applyOffline(lastError: nil)
        observeMenuBarPreferences()
        let workspaceCenter = NSWorkspace.shared.notificationCenter
        workspaceCenter.addObserver(
            self,
            selector: #selector(screensDidSleep(_:)),
            name: NSWorkspace.screensDidSleepNotification,
            object: nil
        )
        workspaceCenter.addObserver(
            self,
            selector: #selector(screensDidWake(_:)),
            name: NSWorkspace.screensDidWakeNotification,
            object: nil
        )
    }

    deinit {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        cancellables.removeAll()
        snapTriggerTask?.cancel()
        feedbackClearTask?.cancel()
        recentSnapsTask?.cancel()
        focusTickTimer?.invalidate()
        focusCompletionTimer?.invalidate()
        if let popoverKeyMonitor {
            NSEvent.removeMonitor(popoverKeyMonitor)
        }
        for observer in popoverObservers {
            NotificationCenter.default.removeObserver(observer)
        }
        let popover = self.popover
        let statusItem = self.statusItem
        let teardownAppKit: @MainActor () -> Void = {
            popover.delegate = nil
            statusItem.menu?.delegate = nil
            statusItem.menu = nil
            NSStatusBar.system.removeStatusItem(statusItem)
        }
        if Thread.isMainThread {
            MainActor.assumeIsolated { teardownAppKit() }
        } else {
            DispatchQueue.main.async {
                MainActor.assumeIsolated { teardownAppKit() }
            }
        }
    }

    /// Stable popover size: width 384, height `min(620, visibleFrame.height - 16)`.
    nonisolated public static func popoverContentSize(visibleFrameHeight: CGFloat) -> NSSize {
        popoverContentSize(visibleFrameHeight: visibleFrameHeight, simpleMode: false)
    }

    nonisolated public static func popoverContentSize(visibleFrameHeight: CGFloat, simpleMode: Bool) -> NSSize {
        if simpleMode {
            return NSSize(width: 320, height: min(370, visibleFrameHeight - 16))
        }
        return NSSize(width: 384, height: min(620, visibleFrameHeight - 16))
    }

    /// Right-click focus item title. Idle starts 25m; running pauses; paused resumes.
    nonisolated public static func focusMenuTitle(for focus: DesktopStatus.ActiveFocus?) -> String {
        switch HUDTitleFormatter.nextFocusHotKeyAction(for: focus) {
        case .start: return "Start 25m Focus"
        case .pause: return "Pause Focus"
        case .resume: return "Resume Focus"
        }
    }

    /// Rebuilds status after Pause Tracking without dropping Capture-tab fields.
    nonisolated public static func copyingTrackingPaused(_ paused: Bool, onto status: DesktopStatus) -> DesktopStatus {
        status.withTrackingPaused(paused)
    }

    public func apply(status: DesktopStatus) {
        currentStatus = status
        isOffline = false
        cachedAt = nil
        model.status = status
        model.offline = false
        model.cachedAt = nil
        model.lastError = nil
        model.trackingPaused = status.desktop.trackingPaused
        model.now = Date()
        model.isRitualActionInFlight = false
        model.isHarvestInFlight = false
        if let currentFeedback = model.feedback, currentFeedback.hasSuffix("…"), !model.feedbackIsError {
            clearFeedback()
        }
        completedFocusIds.prune(retaining: status.focus.active?.id)
        refreshTitle()
        maybeFireFocusComplete(now: Date())
        syncFocusTickTimer()
        refreshRecentSnaps()
        resizePopoverIfNeeded()
    }

    public func applyCached(status: DesktopStatus, cachedAt: Date, lastError: String? = nil) {
        currentStatus = status
        isOffline = true
        self.cachedAt = cachedAt
        model.status = status
        model.offline = true
        model.cachedAt = cachedAt
        model.lastError = lastError
        model.trackingPaused = status.desktop.trackingPaused
        model.now = Date()
        completedFocusIds.prune(retaining: status.focus.active?.id)
        // Cached reload must not chime for a session that already ended before load.
        if let active = status.focus.active,
           HUDTitleFormatter.plannedFocusHasElapsed(focus: active, now: Date()) {
            completedFocusIds.insert(active.id)
        }
        refreshTitle()
        syncFocusTickTimer()
        refreshRecentSnaps()
        resizePopoverIfNeeded()
    }

    public func applyOffline(lastError: String?) {
        isOffline = true
        model.offline = true
        model.lastError = lastError
        if currentStatus == nil {
            model.status = nil
            model.cachedAt = nil
            cachedAt = nil
        } else {
            model.status = currentStatus
            model.cachedAt = cachedAt
        }
        if let lastError, !lastError.isEmpty, currentStatus == nil {
            model.feedback = lastError
            model.feedbackIsError = true
        }
        completedFocusIds.prune(retaining: currentStatus?.focus.active?.id)
        refreshTitle()
        if currentStatus?.focus.active == nil {
            stopFocusTickTimer()
            stopFocusCompletionTimer()
        } else {
            syncFocusTickTimer()
        }
        resizePopoverIfNeeded()
    }

    public func clearStatusAndApplyOffline(lastError: String?) {
        currentStatus = nil
        cachedAt = nil
        completedFocusIds.removeAll()
        stopFocusCompletionTimer()
        applyOffline(lastError: lastError)
    }

    public func applyTrackingPaused(_ paused: Bool) {
        model.trackingPaused = paused
        if let status = currentStatus {
            let next = Self.copyingTrackingPaused(paused, onto: status)
            currentStatus = next
            model.status = next
        }
        refreshTitle()
    }

    public func applyHologramVisible(_ visible: Bool) {
        model.hologramVisible = visible
    }

    public func applyMenuBarStyle() {
        refreshTitle()
    }

    public func applyFocusPillEnabled(_ enabled: Bool) {
        model.focusPillEnabled = enabled
    }

    public func applyLockInIdlePrompt(awaySeconds: Int?) {
        model.lockInIdleAwaySeconds = awaySeconds
    }

    public func showFeedback(_ message: String, isError: Bool = false) {
        feedbackClearTask?.cancel()
        model.feedback = message
        model.feedbackIsError = isError
        guard !isError, !message.hasSuffix("…") else { return }
        let expected = message
        feedbackClearTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 2_800_000_000)
            guard !Task.isCancelled, let self, self.model.feedback == expected else { return }
            self.model.feedback = nil
            self.model.feedbackIsError = false
        }
    }

    public func clearFeedback() {
        feedbackClearTask?.cancel()
        model.feedback = nil
        model.feedbackIsError = false
    }

    public func markInlineCaptureSucceeded() {
        model.inlineCaptureClearNonce += 1
    }

    public func markRegularTaskAddSucceeded() {
        model.regularTaskAddClearNonce += 1
    }

    public func markMitAddSucceeded() {
        model.mitAddClearNonce += 1
    }

    public func markScratchpadAppendSucceeded() {
        model.scratchpadClearNonce += 1
    }

    public func setRitualActionInFlight(_ inFlight: Bool) {
        model.isRitualActionInFlight = inFlight
    }

    public func setHarvestInFlight(_ inFlight: Bool) {
        model.isHarvestInFlight = inFlight
    }

    public func refreshRecentSnaps() {
        recentSnapsRefreshGeneration += 1
        let generation = recentSnapsRefreshGeneration
        let snapsProvider = recentSnapsProvider
        let countProvider = snapTodayCountProvider
        recentSnapsTask?.cancel()
        recentSnapsTask = Task { @MainActor [weak self] in
            let loaded = await Task.detached(priority: .utility) {
                (snapsProvider(), countProvider())
            }.value
            guard !Task.isCancelled else { return }
            guard let self, self.recentSnapsRefreshGeneration == generation else { return }
            self.model.recentSnaps = loaded.0
            self.model.snapTodayCount = loaded.1
        }
    }

    public func closePopover() {
        popover.performClose(nil)
        removePopoverKeyMonitor()
    }

    /// Unified popover/menu command dispatcher that applies local HUD feedback,
    /// in-flight guards, and popover dismissal before forwarding onto `onCommand`.
    public func dispatchCommand(_ command: MalexCommand) {
        switch command {
        case .hydrateBottle:
            showFeedback("Logging bottle…")
            onCommand(command)
        case .hydrateHalf:
            showFeedback("Logging half bottle…")
            onCommand(command)
        case .hydrateUndo:
            showFeedback("Undoing last bottle…")
            onCommand(command)
        case .toggleFocus:
            let starting = currentStatus?.focus.active == nil
            showFeedback(starting ? "Starting focus…" : "Stopping focus…")
            onCommand(command)
        case .startFocusPreset(_, _, let plannedMin):
            if let plannedMin {
                showFeedback("Starting \(plannedMin)m focus…")
            } else {
                showFeedback("Starting focus…")
            }
            onCommand(command)
        case .startLockInPreset(let preset):
            showFeedback("Locking in · \(preset.label)…")
            onCommand(command)
        case .trimLockInIdle:
            model.lockInIdleAwaySeconds = nil
            onCommand(command)
        case .keepLockInIdle:
            model.lockInIdleAwaySeconds = nil
            onCommand(command)
        case .pauseResumeFocus:
            let paused = currentStatus?.focus.active?.pausedAt != nil
            showFeedback(paused ? "Resuming focus…" : "Pausing focus…")
            onCommand(command)
        case .stopFocus:
            showFeedback("Finishing focus…")
            onCommand(command)
        case .extendFocus(let minutes):
            showFeedback("Extending focus \(minutes)m…")
            onCommand(command)
        case .startMitFocus:
            showFeedback("Starting 50m focus…")
            onCommand(command)
        case .toggleFocusPill:
            model.focusPillEnabled.toggle()
            onCommand(command)
            showFeedback(model.focusPillEnabled ? "Top Lock-In Bar on" : "Top Lock-In Bar off")
        case .toggleHabit(_, let completed):
            showFeedback(completed ? "Checking habit…" : "Updating habit…")
            onCommand(command)
        case .completeTask:
            showFeedback("Completing task…")
            onCommand(command)
        case .setTaskDone(_, let done):
            showFeedback(done ? "Completing task…" : "Reopening task…")
            onCommand(command)
        case .promoteTaskMit(_, let isPriority):
            showFeedback(isPriority ? "Promoting to MIT…" : "Moving to tasks…")
            onCommand(command)
        case .deleteTask:
            showFeedback("Removing task…")
            onCommand(command)
        case .openSpotlight:
            closePopover()
            onCommand(command)
        case .captureSnapWindow(let explicitPID):
            triggerSnapFromPopover(region: false, explicitPID: explicitPID)
        case .captureSnapRegion(let explicitPID):
            triggerSnapFromPopover(region: true, explicitPID: explicitPID)
        case .inlineCaptureNote:
            showFeedback("Saving note…")
            onCommand(command)
        case .inlineCaptureTask(_, let isPriority):
            showFeedback(isPriority ? "Adding MIT…" : "Saving task…")
            onCommand(command)
        case .addRegularTask:
            showFeedback("Saving task…")
            onCommand(command)
        case .inlineAppendScratchpad:
            showFeedback("Appending scratchpad…")
            onCommand(command)
        case .copyNoteText:
            onCommand(command)
        case .openSnapInApp:
            closePopover()
            onCommand(command)
        case .copySnapImage:
            onCommand(command)
        case .copySnapText:
            onCommand(command)
        case .revealSnap:
            onCommand(command)
        case .deleteSnap:
            onCommand(command)
        case .openSnapsFolder:
            onCommand(command)
        case .syncWhoop:
            showFeedback("Syncing WHOOP…")
            onCommand(command)
        case .lockMorningPlan(let promote):
            guard !model.isRitualActionInFlight else { return }
            model.isRitualActionInFlight = true
            showFeedback(promote ? "Locking plan and promoting drafts…" : "Locking morning plan…")
            onCommand(command)
        case .keepMit1:
            guard !model.isRitualActionInFlight else { return }
            model.isRitualActionInFlight = true
            showFeedback("Keeping MIT 1…")
            onCommand(command)
        case .closeDay:
            closePopover()
            onCommand(command)
        case .saveDayCheckin:
            guard !model.isRitualActionInFlight else { return }
            model.isRitualActionInFlight = true
            showFeedback("Saving check-in…")
            onCommand(command)
        case .harvestUnloggedDeepWork:
            guard !model.isHarvestInFlight else { return }
            model.isHarvestInFlight = true
            showFeedback("Saving unlogged deep work…")
            onCommand(command)
        case .enterSleepMode:
            closePopover()
            onCommand(command)
        case .exitSleepMode:
            onCommand(command)
        case .setSimpleMode:
            onCommand(command)
        case .toggleTrackingPause:
            showFeedback(model.trackingPaused ? "Resuming tracking…" : "Pausing tracking…")
            onCommand(command)
        case .toggleHologram:
            onCommand(command)
            model.hologramVisible = AppConfig.shared.hologramVisible
            showFeedback(model.hologramVisible ? "Hologram on" : "Hologram off")
        case .openMainWindow:
            closePopover()
            onCommand(command)
        case .openPermissions:
            closePopover()
            onCommand(command)
        case .openPreferences:
            closePopover()
            onCommand(command)
        case .quitApp:
            closePopover()
            onCommand(command)
        }
    }

    private func configureStatusItem() {
        guard let button = statusItem.button else { return }
        button.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        button.target = self
        button.action = #selector(statusItemClicked(_:))
        button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        button.imagePosition = .noImage
        button.toolTip = "MalexOS"
        statusItem.menu = nil
    }

    private func configurePopover() {
        popover.behavior = .transient
        popover.animates = false
        popover.appearance = NSAppearance(named: .darkAqua)
        popover.delegate = self
        let visibleH = NSScreen.main?.visibleFrame.height ?? 800
        popover.contentSize = Self.popoverContentSize(visibleFrameHeight: visibleH, simpleMode: AppConfig.shared.simpleMode)
    }

    private func observeMenuBarPreferences() {
        AppConfig.shared.$menuBarShowExtras
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.lastFormattedTitleKey = nil
                self?.refreshTitle()
            }
            .store(in: &cancellables)
        AppConfig.shared.$menuBarStyle
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.lastFormattedTitleKey = nil
                self?.refreshTitle()
            }
            .store(in: &cancellables)
        AppConfig.shared.$simpleMode
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] enabled in
                guard let self else { return }
                self.model.simpleMode = enabled
                self.lastFormattedTitleKey = nil
                self.refreshTitle()
                self.resizePopoverIfNeeded()
            }
            .store(in: &cancellables)
    }

    private func ensurePopoverContent() {
        if hostingController != nil { return }

        let view = MenuBarPopoverView(
            model: model,
            onCommand: { [weak self] command in
                self?.dispatchCommand(command)
            },
            onLoadSnapThumbnail: onLoadSnapThumbnail
        )
        let hosting = NSHostingController(rootView: view)
        hosting.view.wantsLayer = true
        hosting.view.layer?.backgroundColor = ObsidianTokens.surfaceNS.cgColor
        hosting.view.layer?.borderWidth = 1
        hosting.view.layer?.borderColor = ObsidianTokens.hairlineSubtleNS.cgColor
        hostingController = hosting
        popover.contentViewController = hosting
    }

    @objc private func screensDidSleep(_ notification: Notification) {
        screensAsleep = true
        stopFocusTickTimer()
    }

    @objc private func screensDidWake(_ notification: Notification) {
        screensAsleep = false
        model.now = Date()
        refreshTitle()
        maybeFireFocusComplete(now: Date())
        syncFocusTickTimer()
    }

    @objc private func statusItemClicked(_ sender: Any?) {
        let event = NSApp.currentEvent
        let isRightClick = event?.type == .rightMouseUp
            || event?.modifierFlags.contains(.control) == true
        if isRightClick {
            presentStatusMenu()
            return
        }
        togglePopover(sender)
    }

    private func togglePopover(_ sender: Any?) {
        ensurePopoverContent()
        if popover.isShown {
            popover.performClose(sender)
            return
        }
        guard let button = statusItem.button else { return }
        freezeCapturePID()
        onPopoverWillOpen?()
        model.now = Date()
        model.permissionsNeedAttention = !CGPreflightScreenCaptureAccess() || !AXIsProcessTrusted()
        refreshRecentSnaps()
        resizePopoverIfNeeded()
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
        popover.contentViewController?.view.window?.makeKey()
        model.popoverIsOpen = true
        installPopoverKeyMonitor()
    }

    private func presentStatusMenu() {
        if popover.isShown {
            popover.performClose(nil)
        }
        freezeCapturePID()
        let menu = buildStatusMenu()
        menu.delegate = self
        statusItem.menu = menu
        statusItem.button?.performClick(nil)
    }

    private func buildStatusMenu() -> NSMenu {
        let menu = NSMenu()
        let simple = AppConfig.shared.simpleMode
        if simple {
            menu.addItem(menuItem(Self.focusMenuTitle(for: currentStatus?.focus.active), action: #selector(menuFocusAction)))
            menu.addItem(menuItem("+1 Water (⌘⇧B)", action: #selector(menuHydrateBottle)))
            menu.addItem(menuItem("Snap Region (⌘⇧R)", action: #selector(menuSnapRegion)))
            menu.addItem(menuItem("Enter Sleep Mode", action: #selector(menuEnterSleepMode)))
            menu.addItem(.separator())
            let simpleItem = menuItem("Simple Mode", action: #selector(menuToggleSimpleMode))
            simpleItem.state = .on
            menu.addItem(simpleItem)
            menu.addItem(menuItem("Open MalexOS", action: #selector(menuOpenMain)))
            menu.addItem(menuItem("Quit MalexOS", action: #selector(menuQuit)))
            return menu
        }

        menu.addItem(menuItem("Lock-In: Malex Math", action: #selector(menuLockInMalexMath)))
        menu.addItem(menuItem("Lock-In: GED Prep", action: #selector(menuLockInGedPrep)))
        menu.addItem(menuItem(Self.focusMenuTitle(for: currentStatus?.focus.active), action: #selector(menuFocusAction)))
        menu.addItem(.separator())
        menu.addItem(menuItem("+1 Water (⌘⇧B)", action: #selector(menuHydrateBottle)))
        menu.addItem(menuItem("Snap Region (⌘⇧R)", action: #selector(menuSnapRegion)))
        menu.addItem(menuItem("Quick Capture (⌥Space)", action: #selector(menuQuickCapture)))
        menu.addItem(menuItem("Enter Sleep Mode", action: #selector(menuEnterSleepMode)))
        menu.addItem(menuItem("Sync WHOOP", action: #selector(menuSyncWhoop)))
        menu.addItem(.separator())
        let compactItem = menuItem("Compact Menu Bar", action: #selector(menuToggleCompactBar))
        compactItem.state = AppConfig.shared.menuBarStyle == .compact ? .on : .off
        menu.addItem(compactItem)
        let simpleItem = menuItem("Simple Mode", action: #selector(menuToggleSimpleMode))
        simpleItem.state = .off
        menu.addItem(simpleItem)
        menu.addItem(menuItem("Open MalexOS", action: #selector(menuOpenMain)))
        menu.addItem(menuItem("Permissions…", action: #selector(menuOpenPermissions)))
        menu.addItem(menuItem("Preferences…", action: #selector(menuOpenPreferences)))
        menu.addItem(menuItem("Quit MalexOS", action: #selector(menuQuit)))
        return menu
    }

    private func menuItem(_ title: String, action: Selector) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: "")
        item.target = self
        return item
    }

    public func menuDidClose(_ menu: NSMenu) {
        menu.delegate = nil
        statusItem.menu = nil
        frozenCapturePID = nil
    }

    public func popoverDidShow(_ notification: Notification) {
        model.popoverIsOpen = true
        installPopoverKeyMonitor()
        observePopoverKeyWindow()
    }

    public func popoverDidClose(_ notification: Notification) {
        model.popoverIsOpen = false
        removePopoverKeyMonitor()
        clearPopoverObservers()
        frozenCapturePID = nil
        refreshRecentSnaps()
    }

    private func freezeCapturePID() {
        frozenCapturePID = externalPIDProvider()
    }

    private func installPopoverKeyMonitor() {
        removePopoverKeyMonitor()
        popoverKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            guard self.popover.isShown,
                  self.popover.contentViewController?.view.window?.isKeyWindow == true
            else { return event }
            let commandHeld = event.modifierFlags.contains(.command)
            let characters = event.charactersIgnoringModifiers ?? ""
            if let tab = MenuBarTab.fromCommandDigit(characters, commandHeld: commandHeld) {
                self.model.selectedTab = tab
                return nil
            }
            return event
        }
    }

    private func removePopoverKeyMonitor() {
        if let popoverKeyMonitor {
            NSEvent.removeMonitor(popoverKeyMonitor)
            self.popoverKeyMonitor = nil
        }
    }

    private func observePopoverKeyWindow() {
        clearPopoverObservers()
        guard let window = popover.contentViewController?.view.window else { return }
        let center = NotificationCenter.default
        popoverObservers.append(center.addObserver(
            forName: NSWindow.didBecomeKeyNotification,
            object: window,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.popover.isShown else { return }
                self.installPopoverKeyMonitor()
            }
        })
        popoverObservers.append(center.addObserver(
            forName: NSWindow.didResignKeyNotification,
            object: window,
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.removePopoverKeyMonitor()
            }
        })
    }

    private func clearPopoverObservers() {
        for observer in popoverObservers {
            NotificationCenter.default.removeObserver(observer)
        }
        popoverObservers.removeAll()
    }

    private func triggerSnapFromPopover(region: Bool, explicitPID: pid_t?) {
        let targetPID = explicitPID ?? frozenCapturePID ?? externalPIDProvider()
        closePopover()
        snapTriggerTask?.cancel()
        feedbackClearTask?.cancel()
        snapTriggerTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000)
            guard !Task.isCancelled, let self else { return }
            if region {
                self.onCommand(.captureSnapRegion(targetAppPID: targetPID))
            } else {
                self.onCommand(.captureSnapWindow(targetAppPID: targetPID))
            }
        }
    }

    @objc private func menuSnapRegion() {
        onCommand(.captureSnapRegion(targetAppPID: frozenCapturePID ?? externalPIDProvider()))
    }

    @objc private func menuQuickCapture() {
        onCommand(.openSpotlight)
    }

    @objc private func menuHydrateBottle() {
        dispatchCommand(.hydrateBottle)
    }

    @objc private func menuFocusAction() {
        switch HUDTitleFormatter.nextFocusHotKeyAction(for: currentStatus?.focus.active) {
        case .start:
            dispatchCommand(.startFocusPreset(subject: "Deep work", mode: "pomodoro", plannedMin: 25))
        case .pause, .resume:
            dispatchCommand(.pauseResumeFocus)
        }
    }

    @objc private func menuLockInMalexMath() {
        if let preset = LockInPreset.defaults.first(where: { $0.key == "malex-math" }) {
            dispatchCommand(.startLockInPreset(preset))
        }
    }

    @objc private func menuLockInGedPrep() {
        if let preset = LockInPreset.defaults.first(where: { $0.key == "ged-prep" }) {
            dispatchCommand(.startLockInPreset(preset))
        }
    }

    @objc private func menuEnterSleepMode() {
        dispatchCommand(.enterSleepMode)
    }

    @objc private func menuToggleCompactBar() {
        let next: MenuBarStyle = AppConfig.shared.menuBarStyle == .compact ? .full : .compact
        AppConfig.shared.menuBarStyle = next
        lastFormattedTitleKey = nil
        refreshTitle()
    }

    @objc private func menuOpenPermissions() {
        onCommand(.openPermissions)
    }

    @objc private func menuToggleSimpleMode() {
        onCommand(.setSimpleMode(!AppConfig.shared.simpleMode))
    }

    @objc private func menuSyncWhoop() {
        dispatchCommand(.syncWhoop)
    }

    @objc private func menuOpenMain() {
        onCommand(.openMainWindow(path: nil))
    }

    @objc private func menuOpenPreferences() {
        onCommand(.openPreferences)
    }

    @objc private func menuQuit() {
        onCommand(.quitApp)
    }

    private func refreshTitle() {
        guard let button = statusItem.button else { return }
        button.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let style = AppConfig.shared.menuBarStyle
        let showExtras = AppConfig.shared.menuBarShowExtras
        let simpleMode = AppConfig.shared.simpleMode
        let title: NSAttributedString
        if currentStatus == nil {
            title = HUDTitleFormatter.attributedTitle(
                status: nil,
                offline: true,
                style: style,
                showExtras: showExtras,
                simpleMode: simpleMode
            )
        } else {
            title = HUDTitleFormatter.attributedTitle(
                status: currentStatus,
                now: Date(),
                offline: currentStatus == nil,
                style: style,
                showExtras: showExtras,
                cachedOffline: isOffline,
                simpleMode: simpleMode
            )
        }
        let zone = currentStatus?.vitals.recoveryZone.rawValue ?? "unknown"
        let key = "\(title.string)|\(style.rawValue)|\(isOffline)|\(zone)|\(showExtras)|\(simpleMode)"
        if key == lastFormattedTitleKey { return }
        lastFormattedTitleKey = key
        button.attributedTitle = title
    }

    private func syncFocusTickTimer() {
        let shouldTick = currentStatus?.focus.active != nil
            && currentStatus?.focus.active?.pausedAt == nil
        if shouldTick {
            startFocusTickTimer()
        } else {
            stopFocusTickTimer()
        }
        syncFocusCompletionTimer()
    }

    private func startFocusTickTimer() {
        guard focusTickTimer == nil else { return }
        guard !screensAsleep else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tickFocusClock()
            }
        }
        timer.tolerance = 0.25
        RunLoop.main.add(timer, forMode: .common)
        focusTickTimer = timer
    }

    private func stopFocusTickTimer() {
        focusTickTimer?.invalidate()
        focusTickTimer = nil
    }

    private func syncFocusCompletionTimer() {
        guard let active = currentStatus?.focus.active,
              active.pausedAt == nil,
              active.mode == "pomodoro" || active.mode == "countdown",
              let plannedMin = active.plannedMin,
              plannedMin > 0
        else {
            stopFocusCompletionTimer()
            return
        }

        let now = Date()
        let plannedMs = plannedMin * 60_000
        let elapsedMs = HUDTitleFormatter.elapsedMilliseconds(focus: active, now: now)
        let remainingMs = plannedMs - elapsedMs
        guard remainingMs > 0 else {
            stopFocusCompletionTimer()
            return
        }

        stopFocusCompletionTimer()
        let remaining = TimeInterval(remainingMs) / 1000.0
        let sessionId = active.id
        let timer = Timer(fire: Date().addingTimeInterval(remaining), interval: 0, repeats: false) { [weak self] _ in
            Task { @MainActor in
                self?.handleFocusCompletionTimer(sessionId: sessionId)
            }
        }
        timer.tolerance = 1.0
        RunLoop.main.add(timer, forMode: .common)
        focusCompletionTimer = timer
    }

    private func stopFocusCompletionTimer() {
        focusCompletionTimer?.invalidate()
        focusCompletionTimer = nil
    }

    private func handleFocusCompletionTimer(sessionId: String) {
        focusCompletionTimer = nil
        guard let active = currentStatus?.focus.active, active.id == sessionId else { return }
        maybeFireFocusComplete(now: Date())
    }

    private func tickFocusClock() {
        let now = Date()
        model.now = now
        refreshTitle()
        maybeFireFocusComplete(now: now)
        let stillRunning = currentStatus?.focus.active != nil
            && currentStatus?.focus.active?.pausedAt == nil
        if !stillRunning {
            stopFocusTickTimer()
            stopFocusCompletionTimer()
        }
    }

    private func maybeFireFocusComplete(now: Date) {
        guard let active = currentStatus?.focus.active else { return }
        guard HUDTitleFormatter.plannedFocusHasElapsed(focus: active, now: now) else { return }
        guard !completedFocusIds.contains(active.id) else { return }
        completedFocusIds.insert(active.id)
        stopFocusCompletionTimer()

        let planned = active.plannedMin ?? 0
        let subject = active.subject.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedSubject = subject.isEmpty ? "Focus" : subject
        NotificationCenterClient.shared.post(
            title: "Focus complete",
            body: "\(planned)m \(resolvedSubject) finished.",
            identifier: "malexos.focusComplete.\(active.id)"
        )
        if AppConfig.shared.focusChimeEnabled {
            if let sound = NSSound(named: "Glass") {
                sound.play()
            } else {
                NSSound.beep()
            }
        }
    }

    private func resizePopoverIfNeeded() {
        let screen = statusItem.button?.window?.screen ?? NSScreen.main
        let visibleH = screen?.visibleFrame.height ?? 800
        popover.contentSize = Self.popoverContentSize(visibleFrameHeight: visibleH, simpleMode: AppConfig.shared.simpleMode)
        hostingController?.view.frame.size = popover.contentSize
    }
}
