import AppKit
import Combine
import SwiftUI

@MainActor
public final class StatusItemController: NSObject, StatusPresenting {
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
    private var priorFrontmostPID: pid_t?
    private var lastFormattedTitleKey: String?
    private var screensAsleep = false
    private var completedFocusIds: Set<String> = []
    private var cancellables: Set<AnyCancellable> = []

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
        onToggleFocusPill: @escaping () -> Void = {}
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
        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        self.popover = NSPopover()
        self.model = MenuBarPopoverModel()
        super.init()
        model.hologramVisible = AppConfig.shared.hologramVisible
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
        if var status = currentStatus {
            status = DesktopStatus(
                ok: status.ok,
                serverTime: status.serverTime,
                todayDate: status.todayDate,
                timezone: status.timezone,
                displayName: status.displayName,
                desktop: DesktopStatus.DesktopInfo(
                    connected: status.desktop.connected,
                    deviceId: status.desktop.deviceId,
                    label: status.desktop.label,
                    lastSeenAt: status.desktop.lastSeenAt,
                    activeDeviceCount: status.desktop.activeDeviceCount,
                    trackingPaused: paused,
                    presence: status.desktop.presence
                ),
                whoop: status.whoop,
                vitals: status.vitals,
                hydration: status.hydration,
                focus: status.focus,
                tasks: status.tasks,
                habits: status.habits,
                todayMac: status.todayMac,
                circadian: status.circadian,
                wakeBriefing: status.wakeBriefing,
                recentRecoveries: status.recentRecoveries,
                rituals: status.rituals,
                yesterdayMac: status.yesterdayMac
            )
            currentStatus = status
            model.status = status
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

    public func setRitualActionInFlight(_ inFlight: Bool) {
        model.isRitualActionInFlight = inFlight
    }

    public func setHarvestInFlight(_ inFlight: Bool) {
        model.isHarvestInFlight = inFlight
    }

    private func configureStatusItem() {
        guard let button = statusItem.button else { return }
        button.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        button.target = self
        button.action = #selector(togglePopover(_:))
        button.sendAction(on: [.leftMouseUp])
        button.imagePosition = .noImage
        button.toolTip = "MalexOS"
    }

    private func configurePopover() {
        popover.behavior = .transient
        popover.animates = false
        popover.appearance = NSAppearance(named: .darkAqua)
        popover.contentSize = NSSize(width: 368, height: 520)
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
            onQuit: { [weak self] in self?.handleQuit() }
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

    @objc private func togglePopover(_ sender: Any?) {
        ensurePopoverContent()
        if popover.isShown {
            popover.performClose(sender)
            return
        }
        guard let button = statusItem.button else { return }
        onPopoverWillOpen?()
        model.now = Date()
        resizePopoverIfNeeded()
        priorFrontmostPID = NSWorkspace.shared.frontmostApplication?.processIdentifier
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
        popover.contentViewController?.view.window?.makeKey()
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
        showFeedback(model.focusPillEnabled ? "Focus Pill on" : "Focus Pill off")
    }

    private func handleOpenSpotlight() {
        popover.performClose(nil)
        onOpenSpotlight()
    }

    private func handleScreenOCR() {
        let targetPID = priorFrontmostPID
        popover.performClose(nil)
        NSApp.hide(nil)
        onScreenOCR(targetPID)
    }

    private func handleRegionOCR() {
        let targetPID = priorFrontmostPID
        popover.performClose(nil)
        NSApp.hide(nil)
        onRegionOCR(targetPID)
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

    private func refreshTitle() {
        guard let button = statusItem.button else { return }
        button.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let style = AppConfig.shared.menuBarStyle
        let showExtras = AppConfig.shared.menuBarShowExtras
        let title: NSAttributedString
        if currentStatus == nil {
            title = HUDTitleFormatter.attributedTitle(
                status: nil,
                offline: true,
                style: style,
                showExtras: showExtras
            )
        } else {
            title = HUDTitleFormatter.attributedTitle(
                status: currentStatus,
                now: Date(),
                offline: currentStatus == nil,
                style: style,
                showExtras: showExtras,
                cachedOffline: isOffline
            )
        }
        let zone = currentStatus?.vitals.recoveryZone.rawValue ?? "unknown"
        let key = "\(title.string)|\(style.rawValue)|\(isOffline)|\(zone)|\(showExtras)"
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
        guard let hosting = hostingController else { return }
        hosting.view.layoutSubtreeIfNeeded()
        let screen = statusItem.button?.window?.screen ?? NSScreen.main
        let visibleH = screen?.visibleFrame.height ?? 800
        let maxH = min(640, visibleH - 12)
        let fitting = hosting.view.fittingSize
        let height = min(max(fitting.height, 420), maxH)
        popover.contentSize = NSSize(width: 368, height: height)
    }
}
