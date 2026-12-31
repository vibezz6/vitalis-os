import AppKit
import SwiftUI

@MainActor
public final class StatusItemController: NSObject, StatusPresenting {
    private let onHydrateBottle: () -> Void
    private let onToggleFocus: () -> Void
    private let onOpenSpotlight: () -> Void
    private let onScreenOCR: (pid_t?) -> Void
    private let onTogglePause: () -> Void
    private let onToggleHologram: () -> Void
    private let onOpenMain: () -> Void
    private let onOpenPreferences: () -> Void
    private let onQuit: () -> Void

    private let statusItem: NSStatusItem
    private let popover: NSPopover
    private let model: MenuBarPopoverModel
    private var hostingController: NSHostingController<MenuBarPopoverView>?
    private var focusTickTimer: Timer?
    private var currentStatus: DesktopStatus?
    private var isOffline = true
    private var priorFrontmostPID: pid_t?

    public init(
        onHydrateBottle: @escaping () -> Void = {},
        onToggleFocus: @escaping () -> Void = {},
        onOpenSpotlight: @escaping () -> Void = {},
        onScreenOCR: @escaping (pid_t?) -> Void = { _ in },
        onTogglePause: @escaping () -> Void = {},
        onToggleHologram: @escaping () -> Void = {},
        onOpenMain: @escaping () -> Void = {},
        onOpenPreferences: @escaping () -> Void = {},
        onQuit: @escaping () -> Void = {}
    ) {
        self.onHydrateBottle = onHydrateBottle
        self.onToggleFocus = onToggleFocus
        self.onOpenSpotlight = onOpenSpotlight
        self.onScreenOCR = onScreenOCR
        self.onTogglePause = onTogglePause
        self.onToggleHologram = onToggleHologram
        self.onOpenMain = onOpenMain
        self.onOpenPreferences = onOpenPreferences
        self.onQuit = onQuit
        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        self.popover = NSPopover()
        self.model = MenuBarPopoverModel()
        super.init()
        model.hologramVisible = AppConfig.shared.hologramVisible
        configureStatusItem()
        configurePopover()
        applyOffline(lastError: nil)
    }

    public func apply(status: DesktopStatus) {
        currentStatus = status
        isOffline = false
        model.status = status
        model.offline = false
        model.lastError = nil
        model.trackingPaused = status.desktop.trackingPaused
        model.now = Date()
        refreshTitle()
        syncFocusTickTimer()
        resizePopoverIfNeeded()
    }

    public func applyOffline(lastError: String?) {
        isOffline = true
        model.offline = true
        model.lastError = lastError
        if let lastError, !lastError.isEmpty {
            model.feedback = lastError
            model.feedbackIsError = true
        }
        refreshTitle()
        stopFocusTickTimer()
        resizePopoverIfNeeded()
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
                wakeBriefing: status.wakeBriefing
            )
            currentStatus = status
            model.status = status
        }
        refreshTitle()
    }

    public func applyHologramVisible(_ visible: Bool) {
        model.hologramVisible = visible
    }

    public func showFeedback(_ message: String, isError: Bool = false) {
        model.feedback = message
        model.feedbackIsError = isError
    }

    public func clearFeedback() {
        model.feedback = nil
        model.feedbackIsError = false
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
        popover.contentSize = NSSize(width: 312, height: 460)

        let view = MenuBarPopoverView(
            model: model,
            onHydrateBottle: { [weak self] in self?.handleHydrate() },
            onToggleFocus: { [weak self] in self?.handleToggleFocus() },
            onOpenSpotlight: { [weak self] in self?.handleOpenSpotlight() },
            onScreenOCR: { [weak self] in self?.handleScreenOCR() },
            onTogglePause: { [weak self] in self?.handleTogglePause() },
            onToggleHologram: { [weak self] in self?.handleToggleHologram() },
            onOpenMain: { [weak self] in self?.handleOpenMain() },
            onOpenPreferences: { [weak self] in self?.handleOpenPreferences() },
            onQuit: { [weak self] in self?.handleQuit() }
        )
        let hosting = NSHostingController(rootView: view)
        hosting.view.wantsLayer = true
        hosting.view.layer?.backgroundColor = HUDTitleFormatter.color(hex: "#141313").cgColor
        hosting.view.layer?.borderWidth = 1
        hosting.view.layer?.borderColor = HUDTitleFormatter.color(hex: "#2A292D").cgColor
        hostingController = hosting
        popover.contentViewController = hosting
    }

    @objc private func togglePopover(_ sender: Any?) {
        if popover.isShown {
            popover.performClose(sender)
            return
        }
        guard let button = statusItem.button else { return }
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

    private func handleToggleFocus() {
        let starting = currentStatus?.focus.active == nil
        showFeedback(starting ? "Starting focus…" : "Stopping focus…")
        onToggleFocus()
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
        if isOffline || currentStatus == nil {
            button.attributedTitle = HUDTitleFormatter.attributedTitle(status: nil, offline: true)
        } else {
            button.attributedTitle = HUDTitleFormatter.attributedTitle(
                status: currentStatus,
                now: Date(),
                offline: false
            )
        }
    }

    private func syncFocusTickTimer() {
        let shouldTick = currentStatus?.focus.active != nil
            && currentStatus?.focus.active?.pausedAt == nil
            && !isOffline
        if shouldTick {
            startFocusTickTimer()
        } else {
            stopFocusTickTimer()
        }
    }

    private func startFocusTickTimer() {
        guard focusTickTimer == nil else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tickFocusClock()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        focusTickTimer = timer
    }

    private func stopFocusTickTimer() {
        focusTickTimer?.invalidate()
        focusTickTimer = nil
    }

    private func tickFocusClock() {
        model.now = Date()
        refreshTitle()
        let stillRunning = currentStatus?.focus.active != nil
            && currentStatus?.focus.active?.pausedAt == nil
            && !isOffline
        if !stillRunning {
            stopFocusTickTimer()
        }
    }

    private func resizePopoverIfNeeded() {
        guard let hosting = hostingController else { return }
        hosting.view.layoutSubtreeIfNeeded()
        let fitting = hosting.view.fittingSize
        let height = max(fitting.height, 360)
        popover.contentSize = NSSize(width: 312, height: height)
    }
}
