import AppKit
import Combine
import SwiftUI

@MainActor
public final class StatusItemController: NSObject, StatusPresenting, NSPopoverDelegate, NSMenuDelegate {
    private let onHydrateBottle: () -> Void
    private let onToggleFocus: () -> Void
    private let onOpenSpotlight: () -> Void
    private let onScreenOCR: (pid_t?) -> Void
    private let onRegionOCR: (pid_t?) -> Void
    private let onLockMorningPlan: (Bool) -> Void
    private let onKeepMit1: () -> Void
    private let onCloseDay: () -> Void
    private let onSaveDayCheckin: (Int?, Int?) -> Void
    private let onHarvestUnlogged: () -> Void
    private let onTogglePause: () -> Void
    private let onToggleHologram: () -> Void
    private let onOpenMain: () -> Void
    private let onOpenPreferences: () -> Void
    private let onQuit: () -> Void
    private let onHydrateHalf: () -> Void
    private let onHydrateUndo: () -> Void
    private let onToggleHabit: (String, Bool) -> Void
    private let onStartFocusPreset: (String, String, Int?) -> Void
    private let onPauseResumeFocus: () -> Void
    private let onStopFocusWithRating: (Int?) -> Void
    private let onCompleteTask: (String) -> Void
    private let onStartMitFocus: (String, String) -> Void
    private let onSyncWhoop: () -> Void
    private let onToggleFocusPill: () -> Void
    private let onInlineCaptureNote: (String) -> Void
    private let onInlineCaptureTask: (String, Bool) -> Void
    private let onInlineAppendScratchpad: (String) -> Void
    private let onExtendFocus: () -> Void
    private let onCopySnapImage: (String) -> Void
    private let onCopySnapText: (String) -> Void
    private let onRevealSnap: (String) -> Void
    private let onDeleteSnap: (String) -> Void
    private let onOpenSnapsFolder: () -> Void
    private let onLoadSnapThumbnail: (String) -> NSImage?
    private let onStartLockInPreset: (LockInPreset) -> Void
    private let onEnterSleepMode: () -> Void
    private let onTrimIdleAndResume: () -> Void
    private let onKeepIdleAndResume: () -> Void
    private let onSetSimpleMode: (Bool) -> Void
    private let recentSnapsProvider: @Sendable () -> [SnapIndexEntry]
    private let snapTodayCountProvider: @Sendable () -> Int
    private let externalPIDProvider: () -> pid_t?
    public var onPopoverWillOpen: (() -> Void)?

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
    private var completedFocusIds: Set<String> = []
    private var cancellables: Set<AnyCancellable> = []
    private var popoverKeyMonitor: Any?
    private var popoverObservers: [NSObjectProtocol] = []
    private var recentSnapsRefreshGeneration = 0

    public var presentedStatus: DesktopStatus? { currentStatus }

    public init(
        onHydrateBottle: @escaping () -> Void = {},
        onToggleFocus: @escaping () -> Void = {},
        onOpenSpotlight: @escaping () -> Void = {},
        onScreenOCR: @escaping (pid_t?) -> Void = { _ in },
        onRegionOCR: @escaping (pid_t?) -> Void = { _ in },
        onLockMorningPlan: @escaping (Bool) -> Void = { _ in },
        onKeepMit1: @escaping () -> Void = {},
        onCloseDay: @escaping () -> Void = {},
        onSaveDayCheckin: @escaping (Int?, Int?) -> Void = { _, _ in },
        onHarvestUnlogged: @escaping () -> Void = {},
        onTogglePause: @escaping () -> Void = {},
        onToggleHologram: @escaping () -> Void = {},
        onOpenMain: @escaping () -> Void = {},
        onOpenPreferences: @escaping () -> Void = {},
        onQuit: @escaping () -> Void = {},
        onHydrateHalf: @escaping () -> Void = {},
        onHydrateUndo: @escaping () -> Void = {},
        onToggleHabit: @escaping (String, Bool) -> Void = { _, _ in },
        onStartFocusPreset: @escaping (String, String, Int?) -> Void = { _, _, _ in },
        onPauseResumeFocus: @escaping () -> Void = {},
        onStopFocusWithRating: @escaping (Int?) -> Void = { _ in },
        onCompleteTask: @escaping (String) -> Void = { _ in },
        onStartMitFocus: @escaping (String, String) -> Void = { _, _ in },
        onSyncWhoop: @escaping () -> Void = {},
        onToggleFocusPill: @escaping () -> Void = {},
        onInlineCaptureNote: @escaping (String) -> Void = { _ in },
        onInlineCaptureTask: @escaping (String, Bool) -> Void = { _, _ in },
        onInlineAppendScratchpad: @escaping (String) -> Void = { _ in },
        onExtendFocus: @escaping () -> Void = {},
        onCopySnapImage: @escaping (String) -> Void = { _ in },
        onCopySnapText: @escaping (String) -> Void = { _ in },
        onRevealSnap: @escaping (String) -> Void = { _ in },
        onDeleteSnap: @escaping (String) -> Void = { _ in },
        onOpenSnapsFolder: @escaping () -> Void = {},
        onLoadSnapThumbnail: @escaping (String) -> NSImage? = { _ in nil },
        recentSnapsProvider: @escaping @Sendable () -> [SnapIndexEntry] = { [] },
        snapTodayCountProvider: @escaping @Sendable () -> Int = { 0 },
        externalPIDProvider: @escaping () -> pid_t? = { nil },
        onStartLockInPreset: @escaping (LockInPreset) -> Void = { _ in },
        onEnterSleepMode: @escaping () -> Void = {},
        onTrimIdleAndResume: @escaping () -> Void = {},
        onKeepIdleAndResume: @escaping () -> Void = {},
        onSetSimpleMode: @escaping (Bool) -> Void = { _ in }
    ) {
        self.onHydrateBottle = onHydrateBottle
        self.onToggleFocus = onToggleFocus
        self.onOpenSpotlight = onOpenSpotlight
        self.onScreenOCR = onScreenOCR
        self.onRegionOCR = onRegionOCR
        self.onLockMorningPlan = onLockMorningPlan
        self.onKeepMit1 = onKeepMit1
        self.onCloseDay = onCloseDay
        self.onSaveDayCheckin = onSaveDayCheckin
        self.onHarvestUnlogged = onHarvestUnlogged
        self.onTogglePause = onTogglePause
        self.onToggleHologram = onToggleHologram
        self.onOpenMain = onOpenMain
        self.onOpenPreferences = onOpenPreferences
        self.onQuit = onQuit
        self.onHydrateHalf = onHydrateHalf
        self.onHydrateUndo = onHydrateUndo
        self.onToggleHabit = onToggleHabit
        self.onStartFocusPreset = onStartFocusPreset
        self.onPauseResumeFocus = onPauseResumeFocus
        self.onStopFocusWithRating = onStopFocusWithRating
        self.onCompleteTask = onCompleteTask
        self.onStartMitFocus = onStartMitFocus
        self.onSyncWhoop = onSyncWhoop
        self.onToggleFocusPill = onToggleFocusPill
        self.onInlineCaptureNote = onInlineCaptureNote
        self.onInlineCaptureTask = onInlineCaptureTask
        self.onInlineAppendScratchpad = onInlineAppendScratchpad
        self.onExtendFocus = onExtendFocus
        self.onCopySnapImage = onCopySnapImage
        self.onCopySnapText = onCopySnapText
        self.onRevealSnap = onRevealSnap
        self.onDeleteSnap = onDeleteSnap
        self.onOpenSnapsFolder = onOpenSnapsFolder
        self.onLoadSnapThumbnail = onLoadSnapThumbnail
        self.recentSnapsProvider = recentSnapsProvider
        self.snapTodayCountProvider = snapTodayCountProvider
        self.externalPIDProvider = externalPIDProvider
        self.onStartLockInPreset = onStartLockInPreset
        self.onEnterSleepMode = onEnterSleepMode
        self.onTrimIdleAndResume = onTrimIdleAndResume
        self.onKeepIdleAndResume = onKeepIdleAndResume
        self.onSetSimpleMode = onSetSimpleMode
        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        self.popover = NSPopover()
        self.model = MenuBarPopoverModel()
        super.init()
        model.hologramVisible = AppConfig.shared.hologramVisible
        model.simpleMode = AppConfig.shared.simpleMode
        configureStatusItem()
        configurePopover()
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
        focusTickTimer?.invalidate()
        focusCompletionTimer?.invalidate()
        if let popoverKeyMonitor {
            NSEvent.removeMonitor(popoverKeyMonitor)
        }
        for observer in popoverObservers {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    /// v2 Command-bus convenience initializer — eliminates 38-closure plumbing at call sites.
    public convenience init(
        onCommand: @escaping (MalexCommand) -> Void,
        onLoadSnapThumbnail: @escaping (String) -> NSImage? = { _ in nil },
        recentSnapsProvider: @escaping @Sendable () -> [SnapIndexEntry] = { [] },
        snapTodayCountProvider: @escaping @Sendable () -> Int = { 0 },
        externalPIDProvider: @escaping () -> pid_t? = { nil }
    ) {
        self.init(
            onHydrateBottle: { onCommand(.hydrateBottle) },
            onToggleFocus: { onCommand(.toggleFocus) },
            onOpenSpotlight: { onCommand(.openSpotlight) },
            onScreenOCR: { pid in onCommand(.captureSnapWindow(targetAppPID: pid)) },
            onRegionOCR: { pid in onCommand(.captureSnapRegion(targetAppPID: pid)) },
            onLockMorningPlan: { promote in onCommand(.lockMorningPlan(promoteYesterdayDrafts: promote)) },
            onKeepMit1: { onCommand(.keepMit1) },
            onCloseDay: { onCommand(.closeDay) },
            onSaveDayCheckin: { day, energy in onCommand(.saveDayCheckin(dayRating: day, energyLevel: energy)) },
            onHarvestUnlogged: { onCommand(.harvestUnloggedDeepWork) },
            onTogglePause: { onCommand(.toggleTrackingPause) },
            onToggleHologram: { onCommand(.toggleHologram) },
            onOpenMain: { onCommand(.openMainWindow(path: nil)) },
            onOpenPreferences: { onCommand(.openPreferences) },
            onQuit: { onCommand(.quitApp) },
            onHydrateHalf: { onCommand(.hydrateHalf) },
            onHydrateUndo: { onCommand(.hydrateUndo) },
            onToggleHabit: { id, done in onCommand(.toggleHabit(habitId: id, completed: done)) },
            onStartFocusPreset: { subject, mode, planned in
                onCommand(.startFocusPreset(subject: subject, mode: mode, plannedMin: planned))
            },
            onPauseResumeFocus: { onCommand(.pauseResumeFocus) },
            onStopFocusWithRating: { rating in onCommand(.stopFocus(rating: rating)) },
            onCompleteTask: { taskId in onCommand(.completeTask(taskId: taskId)) },
            onStartMitFocus: { title, taskId in onCommand(.startMitFocus(title: title, taskId: taskId)) },
            onSyncWhoop: { onCommand(.syncWhoop) },
            onToggleFocusPill: { onCommand(.toggleFocusPill) },
            onInlineCaptureNote: { text in onCommand(.inlineCaptureNote(text)) },
            onInlineCaptureTask: { title, isPriority in onCommand(.inlineCaptureTask(title: title, isPriority: isPriority)) },
            onInlineAppendScratchpad: { text in onCommand(.inlineAppendScratchpad(text)) },
            onExtendFocus: { onCommand(.extendFocus(minutes: 5)) },
            onCopySnapImage: { id in onCommand(.copySnapImage(id: id)) },
            onCopySnapText: { id in onCommand(.copySnapText(id: id)) },
            onRevealSnap: { id in onCommand(.revealSnap(id: id)) },
            onDeleteSnap: { id in onCommand(.deleteSnap(id: id)) },
            onOpenSnapsFolder: { onCommand(.openSnapsFolder) },
            onLoadSnapThumbnail: onLoadSnapThumbnail,
            recentSnapsProvider: recentSnapsProvider,
            snapTodayCountProvider: snapTodayCountProvider,
            externalPIDProvider: externalPIDProvider,
            onStartLockInPreset: { preset in onCommand(.startLockInPreset(preset)) },
            onEnterSleepMode: { onCommand(.enterSleepMode) },
            onTrimIdleAndResume: { onCommand(.trimLockInIdle) },
            onKeepIdleAndResume: { onCommand(.keepLockInIdle) },
            onSetSimpleMode: { enabled in onCommand(.setSimpleMode(enabled)) }
        )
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
        pruneCompletedFocusIds(active: status.focus.active)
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
        pruneCompletedFocusIds(active: status.focus.active)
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
        pruneCompletedFocusIds(active: currentStatus?.focus.active)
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

    public func showFeedback(_ message: String, isError: Bool = false) {
        model.feedback = message
        model.feedbackIsError = isError
    }

    public func clearFeedback() {
        model.feedback = nil
        model.feedbackIsError = false
    }

    public func markInlineCaptureSucceeded() {
        model.inlineCaptureClearNonce += 1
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
        Task { @MainActor [weak self] in
            let loaded = await Task.detached(priority: .utility) {
                (snapsProvider(), countProvider())
            }.value
            guard let self, self.recentSnapsRefreshGeneration == generation else { return }
            self.model.recentSnaps = loaded.0
            self.model.snapTodayCount = loaded.1
        }
    }

    public func closePopover() {
        popover.performClose(nil)
        removePopoverKeyMonitor()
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
            onHydrateBottle: { [weak self] in self?.handleHydrate() },
            onHydrateHalf: { [weak self] in self?.handleHydrateHalf() },
            onHydrateUndo: { [weak self] in self?.handleHydrateUndo() },
            onToggleFocus: { [weak self] in self?.handleToggleFocus() },
            onToggleHabit: { [weak self] habitId, completed in
                self?.handleToggleHabit(habitId: habitId, completed: completed)
            },
            onStartFocusPreset: { [weak self] subject, mode, plannedMin in
                self?.handleStartFocusPreset(subject: subject, mode: mode, plannedMin: plannedMin)
            },
            onPauseResumeFocus: { [weak self] in self?.handlePauseResumeFocus() },
            onStopFocusWithRating: { [weak self] rating in self?.handleStopFocusWithRating(rating) },
            onCompleteTask: { [weak self] taskId in self?.handleCompleteTask(taskId) },
            onStartMitFocus: { [weak self] title, taskId in
                self?.handleStartMitFocus(title: title, taskId: taskId)
            },
            onSyncWhoop: { [weak self] in self?.handleSyncWhoop() },
            onToggleFocusPill: { [weak self] in self?.handleToggleFocusPill() },
            onOpenSpotlight: { [weak self] in self?.handleOpenSpotlight() },
            onScreenOCR: { [weak self] in self?.handleScreenOCR() },
            onRegionOCR: { [weak self] in self?.handleRegionOCR() },
            onLockMorningPlan: { [weak self] promote in self?.handleLockMorningPlan(promote: promote) },
            onKeepMit1: { [weak self] in self?.handleKeepMit1() },
            onCloseDay: { [weak self] in self?.handleCloseDay() },
            onSaveDayCheckin: { [weak self] day, energy in
                self?.handleSaveDayCheckin(dayRating: day, energyLevel: energy)
            },
            onHarvestUnlogged: { [weak self] in self?.handleHarvestUnlogged() },
            onTogglePause: { [weak self] in self?.handleTogglePause() },
            onToggleHologram: { [weak self] in self?.handleToggleHologram() },
            onOpenMain: { [weak self] in self?.handleOpenMain() },
            onOpenPreferences: { [weak self] in self?.handleOpenPreferences() },
            onQuit: { [weak self] in self?.handleQuit() },
            onInlineCaptureNote: { [weak self] text in self?.handleInlineCaptureNote(text) },
            onInlineCaptureTask: { [weak self] title, isPriority in
                self?.handleInlineCaptureTask(title, isPriority: isPriority)
            },
            onInlineAppendScratchpad: { [weak self] text in self?.handleInlineAppendScratchpad(text) },
            onExtendFocus: { [weak self] in self?.handleExtendFocus() },
            onCopySnapImage: { [weak self] id in self?.handleCopySnapImage(id) },
            onCopySnapText: { [weak self] id in self?.handleCopySnapText(id) },
            onRevealSnap: { [weak self] id in self?.handleRevealSnap(id) },
            onDeleteSnap: { [weak self] id in self?.handleDeleteSnap(id) },
            onOpenSnapsFolder: { [weak self] in self?.handleOpenSnapsFolder() },
            onLoadSnapThumbnail: onLoadSnapThumbnail,
            onStartLockInPreset: { [weak self] preset in self?.handleStartLockInPreset(preset) },
            onEnterSleepMode: { [weak self] in self?.handleEnterSleepMode() },
            onTrimIdleAndResume: { [weak self] in self?.handleTrimIdleAndResume() },
            onKeepIdleAndResume: { [weak self] in self?.handleKeepIdleAndResume() }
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
        let simpleItem = menuItem("Simple Mode", action: #selector(menuToggleSimpleMode))
        simpleItem.state = .off
        menu.addItem(simpleItem)
        menu.addItem(menuItem("Open MalexOS", action: #selector(menuOpenMain)))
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
        statusItem.menu = nil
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

    private func handleHydrate() {
        showFeedback("Logging bottle…")
        onHydrateBottle()
    }

    private func handleHydrateHalf() {
        showFeedback("Logging half bottle…")
        onHydrateHalf()
    }

    private func handleHydrateUndo() {
        showFeedback("Undoing last bottle…")
        onHydrateUndo()
    }

    private func handleToggleFocus() {
        let starting = currentStatus?.focus.active == nil
        showFeedback(starting ? "Starting focus…" : "Stopping focus…")
        onToggleFocus()
    }

    private func handleToggleHabit(habitId: String, completed: Bool) {
        showFeedback(completed ? "Checking habit…" : "Updating habit…")
        onToggleHabit(habitId, completed)
    }

    private func handleStartFocusPreset(subject: String, mode: String, plannedMin: Int?) {
        if let plannedMin {
            showFeedback("Starting \(plannedMin)m focus…")
        } else {
            showFeedback("Starting focus…")
        }
        onStartFocusPreset(subject, mode, plannedMin)
    }

    private func handlePauseResumeFocus() {
        let paused = currentStatus?.focus.active?.pausedAt != nil
        showFeedback(paused ? "Resuming focus…" : "Pausing focus…")
        onPauseResumeFocus()
    }

    private func handleStopFocusWithRating(_ rating: Int?) {
        showFeedback("Finishing focus…")
        onStopFocusWithRating(rating)
    }

    private func handleCompleteTask(_ taskId: String) {
        showFeedback("Completing MIT…")
        onCompleteTask(taskId)
    }

    private func handleStartMitFocus(title: String, taskId: String) {
        showFeedback("Starting 50m focus…")
        onStartMitFocus(title, taskId)
    }

    private func handleSyncWhoop() {
        showFeedback("Syncing WHOOP…")
        onSyncWhoop()
    }

    private func handleToggleFocusPill() {
        model.focusPillEnabled.toggle()
        onToggleFocusPill()
        showFeedback(model.focusPillEnabled ? "Top Lock-In Bar on" : "Top Lock-In Bar off")
    }

    private func handleOpenSpotlight() {
        popover.performClose(nil)
        onOpenSpotlight()
    }

    private func handleScreenOCR() {
        triggerSnapFromPopover(region: false)
    }

    private func handleRegionOCR() {
        triggerSnapFromPopover(region: true)
    }

    private func triggerSnapFromPopover(region: Bool) {
        let targetPID = frozenCapturePID ?? externalPIDProvider()
        closePopover()
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000)
            guard let self else { return }
            if region {
                self.onRegionOCR(targetPID)
            } else {
                self.onScreenOCR(targetPID)
            }
        }
    }

    private func handleInlineCaptureNote(_ text: String) {
        showFeedback("Saving note…")
        onInlineCaptureNote(text)
    }

    private func handleInlineCaptureTask(_ title: String, isPriority: Bool) {
        showFeedback(isPriority ? "Adding MIT…" : "Saving task…")
        onInlineCaptureTask(title, isPriority)
    }

    private func handleInlineAppendScratchpad(_ text: String) {
        showFeedback("Appending scratchpad…")
        onInlineAppendScratchpad(text)
    }

    private func handleExtendFocus() {
        showFeedback("Extending focus 5m…")
        onExtendFocus()
    }

    private func handleCopySnapImage(_ id: String) {
        onCopySnapImage(id)
        showFeedback("Copied snap image")
    }

    private func handleCopySnapText(_ id: String) {
        onCopySnapText(id)
        showFeedback("Copied snap text")
    }

    private func handleRevealSnap(_ id: String) {
        onRevealSnap(id)
    }

    private func handleDeleteSnap(_ id: String) {
        onDeleteSnap(id)
        refreshRecentSnaps()
        showFeedback("Deleted snap")
    }

    private func handleOpenSnapsFolder() {
        onOpenSnapsFolder()
    }

    private func handleLockMorningPlan(promote: Bool) {
        guard !model.isRitualActionInFlight else { return }
        model.isRitualActionInFlight = true
        showFeedback(promote ? "Locking plan and promoting drafts…" : "Locking morning plan…")
        onLockMorningPlan(promote)
    }

    private func handleKeepMit1() {
        guard !model.isRitualActionInFlight else { return }
        model.isRitualActionInFlight = true
        showFeedback("Keeping MIT 1…")
        onKeepMit1()
    }

    private func handleCloseDay() {
        popover.performClose(nil)
        onCloseDay()
    }

    private func handleSaveDayCheckin(dayRating: Int?, energyLevel: Int?) {
        guard !model.isRitualActionInFlight else { return }
        model.isRitualActionInFlight = true
        showFeedback("Saving check-in…")
        onSaveDayCheckin(dayRating, energyLevel)
    }

    private func handleHarvestUnlogged() {
        guard !model.isHarvestInFlight else { return }
        model.isHarvestInFlight = true
        showFeedback("Saving unlogged deep work…")
        onHarvestUnlogged()
    }

    private func handleTogglePause() {
        showFeedback(model.trackingPaused ? "Resuming tracking…" : "Pausing tracking…")
        onTogglePause()
    }

    private func handleToggleHologram() {
        onToggleHologram()
        model.hologramVisible = AppConfig.shared.hologramVisible
        showFeedback(model.hologramVisible ? "Hologram on" : "Hologram off")
    }

    private func handleOpenMain() {
        popover.performClose(nil)
        onOpenMain()
    }

    private func handleOpenPreferences() {
        popover.performClose(nil)
        onOpenPreferences()
    }

    private func handleQuit() {
        popover.performClose(nil)
        onQuit()
    }

    @objc private func menuSnapRegion() {
        onRegionOCR(frozenCapturePID ?? externalPIDProvider())
    }

    @objc private func menuSnapWindow() {
        onScreenOCR(frozenCapturePID ?? externalPIDProvider())
    }

    @objc private func menuQuickCapture() {
        onOpenSpotlight()
    }

    @objc private func menuHydrateBottle() {
        handleHydrate()
    }

    @objc private func menuHydrateHalf() {
        handleHydrateHalf()
    }

    @objc private func menuFocusAction() {
        switch HUDTitleFormatter.nextFocusHotKeyAction(for: currentStatus?.focus.active) {
        case .start:
            handleStartFocusPreset(subject: "Deep work", mode: "pomodoro", plannedMin: 25)
        case .pause, .resume:
            handlePauseResumeFocus()
        }
    }

    public func applyLockInIdlePrompt(awaySeconds: Int?) {
        model.lockInIdleAwaySeconds = awaySeconds
    }

    private func handleStartLockInPreset(_ preset: LockInPreset) {
        showFeedback("Locking in · \(preset.label)…")
        onStartLockInPreset(preset)
    }

    private func handleEnterSleepMode() {
        popover.performClose(nil)
        onEnterSleepMode()
    }

    private func handleTrimIdleAndResume() {
        model.lockInIdleAwaySeconds = nil
        onTrimIdleAndResume()
    }

    private func handleKeepIdleAndResume() {
        model.lockInIdleAwaySeconds = nil
        onKeepIdleAndResume()
    }

    @objc private func menuLockInMalexMath() {
        if let preset = LockInPreset.defaults.first(where: { $0.key == "malex-math" }) {
            handleStartLockInPreset(preset)
        }
    }

    @objc private func menuLockInGedPrep() {
        if let preset = LockInPreset.defaults.first(where: { $0.key == "ged-prep" }) {
            handleStartLockInPreset(preset)
        }
    }

    @objc private func menuEnterSleepMode() {
        handleEnterSleepMode()
    }

    @objc private func menuToggleSimpleMode() {
        onSetSimpleMode(!AppConfig.shared.simpleMode)
    }

    @objc private func menuSyncWhoop() {
        handleSyncWhoop()
    }

    @objc private func menuOpenSnapsFolder() {
        handleOpenSnapsFolder()
    }

    @objc private func menuOpenMain() {
        onOpenMain()
    }

    @objc private func menuOpenPreferences() {
        onOpenPreferences()
    }

    @objc private func menuQuit() {
        onQuit()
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

    private func pruneCompletedFocusIds(active: DesktopStatus.ActiveFocus?) {
        if let active {
            completedFocusIds = completedFocusIds.filter { $0 == active.id }
        } else {
            completedFocusIds.removeAll()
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
