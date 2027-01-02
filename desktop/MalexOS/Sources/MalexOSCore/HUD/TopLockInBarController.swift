import AppKit
import Combine
import SwiftUI

public enum TopLockInBarFormatter {
    public static func formatElapsed(ms: Int) -> String {
        let totalSec = max(0, ms / 1000)
        let hours = totalSec / 3600
        let mins = (totalSec % 3600) / 60
        let secs = totalSec % 60
        if hours > 0 {
            return String(format: "%d:%02d:%02d", hours, mins, secs)
        }
        return String(format: "%02d:%02d", mins, secs)
    }

    public static func formatAwayBanner(awaySeconds: Int) -> String {
        let mins = max(1, (awaySeconds + 30) / 60)
        return "Away \(mins)m · Clock frozen"
    }

    public static func formatTrimButton(awaySeconds: Int) -> String {
        let mins = max(1, (awaySeconds + 30) / 60)
        return "Trim \(mins)m & Resume"
    }

    /// Places the razor-slim bar dead-center directly beneath the macOS menu bar / notch safe band.
    public static func centeredTopFrame(panelSize: CGSize, visibleFrame: CGRect, topInset: CGFloat = 6) -> CGRect {
        let x = visibleFrame.midX - (panelSize.width / 2.0)
        let y = visibleFrame.maxY - panelSize.height - topInset
        return CGRect(x: round(x), y: round(y), width: ceil(panelSize.width), height: ceil(panelSize.height))
    }
}

@MainActor
final class TopLockInBarModel: ObservableObject {
    @Published var subject: String = "Malex Math"
    @Published var clock: String = "00:00"
    @Published var isPaused: Bool = false
    @Published var awaySeconds: Int? = nil
    @Published var simpleMode: Bool = false
    @Published var progressFraction: Double = 0
    @Published var driftAppName: String? = nil
    @Published var earnedBreakMin: Int? = nil
    @Published var parkingLotOpen: Bool = false
    @Published var parkingDraft: String = ""
    @Published var parkedCount: Int = 0
}

@MainActor
private final class LockInFloatingPanel: NSPanel {
    var allowsKeyFocus: Bool = false
    override var canBecomeKey: Bool { allowsKeyFocus }
    override var canBecomeMain: Bool { false }
}

private struct ParkingLotTextField: NSViewRepresentable {
    @Binding var text: String
    var shouldFocus: Bool
    var onSubmit: () -> Void
    var onEscape: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSTextField {
        let field = NSTextField()
        field.placeholderString = "Park intrusive thought -> Inbox (Enter)..."
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: 12, weight: .regular)
        field.textColor = ObsidianTokens.primaryTextNS
        field.delegate = context.coordinator
        return field
    }

    func updateNSView(_ nsView: NSTextField, context: Context) {
        if nsView.stringValue != text { nsView.stringValue = text }
        context.coordinator.parent = self
        if shouldFocus, let win = nsView.window, win.firstResponder !== nsView.currentEditor() {
            DispatchQueue.main.async {
                win.makeKeyAndOrderFront(nil)
                win.makeFirstResponder(nsView)
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTextFieldDelegate {
        var parent: ParkingLotTextField
        init(_ parent: ParkingLotTextField) { self.parent = parent }
        func controlTextDidChange(_ obj: Notification) {
            if let field = obj.object as? NSTextField {
                parent.text = field.stringValue
            }
        }
        func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
            if selector == #selector(NSResponder.insertNewline(_:)) {
                parent.onSubmit()
                return true
            }
            if selector == #selector(NSResponder.cancelOperation(_:)) {
                parent.onEscape()
                return true
            }
            return false
        }
    }
}

struct TopLockInBarView: View {
    @ObservedObject var model: TopLockInBarModel

    var onPauseResume: () -> Void
    var onSnap: () -> Void
    var onEnd: () -> Void
    var onTrimIdleAndResume: () -> Void
    var onKeepIdleAndResume: () -> Void
    var onOpenMain: () -> Void
    var onToggleParkingLot: () -> Void
    var onSubmitParkingLot: (String) -> Void
    var onDismissParkingLot: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            Group {
                if let away = model.awaySeconds {
                    idlePromptStrip(awaySeconds: away)
                } else {
                    activeLockInStrip
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 4)
            .frame(height: 32)

            if model.parkingLotOpen && model.awaySeconds == nil {
                Rectangle()
                    .fill(ObsidianTokens.hairlineSubtle)
                    .frame(height: 1)
                HStack(spacing: 8) {
                    Text("Park")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    ParkingLotTextField(
                        text: $model.parkingDraft,
                        shouldFocus: model.parkingLotOpen,
                        onSubmit: {
                            let draft = model.parkingDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !draft.isEmpty {
                                onSubmitParkingLot(draft)
                            }
                            model.parkingDraft = ""
                            onDismissParkingLot()
                        },
                        onEscape: {
                            model.parkingDraft = ""
                            onDismissParkingLot()
                        }
                    )
                    .frame(minWidth: 220).frame(height: 22)
                    Text("↵")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
                .padding(.horizontal, 12)
                .frame(height: 36)
            }
        }
        .background(ObsidianTokens.surface)
        .overlay(alignment: .bottom) {
            if model.awaySeconds == nil && model.progressFraction > 0 {
                GeometryReader { geo in
                    let fillWidth = max(0, min(geo.size.width, geo.size.width * CGFloat(model.progressFraction)))
                    Rectangle()
                        .fill((model.isPaused || model.driftAppName != nil) ? ObsidianTokens.recoveryAmber : ObsidianTokens.recoveryGreen)
                        .frame(width: fillWidth, height: 2)
                        .opacity(0.85)
                }
                .frame(height: 2)
            }
        }
        .overlay(
            RoundedRectangle(cornerRadius: model.parkingLotOpen ? 14 : 16, style: .continuous)
                .stroke(model.driftAppName != nil ? ObsidianTokens.recoveryAmber.opacity(0.55) : ObsidianTokens.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: model.parkingLotOpen ? 14 : 16, style: .continuous))
    }

    private var activeLockInStrip: some View {
        HStack(spacing: 10) {
            Button(action: onOpenMain) {
                HStack(spacing: 7) {
                    Circle()
                        .fill((model.isPaused || model.driftAppName != nil) ? ObsidianTokens.recoveryAmber : ObsidianTokens.recoveryGreen)
                        .frame(width: 6, height: 6)
                    if !model.simpleMode {
                        Text(model.subject)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .frame(maxWidth: 150, alignment: .leading)
                        Text("·")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                    }
                    Text(model.clock)
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .monospacedDigit()
                    if !model.simpleMode, !model.isPaused, let driftApp = model.driftAppName {
                        Text("· Drift \(driftApp)")
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(ObsidianTokens.recoveryAmber)
                            .lineLimit(1)
                            .frame(maxWidth: 110, alignment: .leading)
                    }
                }
            }
            .buttonStyle(.plain)

            Rectangle()
                .fill(ObsidianTokens.hairlineSubtle)
                .frame(width: 1, height: 14)

            Button(model.isPaused ? "Resume" : "Pause", action: onPauseResume)
                .buttonStyle(.plain)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.secondaryText)

            if !model.simpleMode, let brk = model.earnedBreakMin {
                Text("+\(brk)m brk")
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }

            if !model.simpleMode {
                Button(model.parkedCount > 0 ? "Park (\(model.parkedCount))" : "Park ⌘⇧P", action: onToggleParkingLot)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(model.parkingLotOpen ? ObsidianTokens.primaryText : ObsidianTokens.secondaryText)

                Button("Snap ⌘⇧R", action: onSnap)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.secondaryText)
            }

            Button("End", action: onEnd)
                .buttonStyle(.plain)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
        }
    }

    private func idlePromptStrip(awaySeconds: Int) -> some View {
        HStack(spacing: 10) {
            Circle()
                .fill(ObsidianTokens.recoveryAmber)
                .frame(width: 6, height: 6)

            Text(TopLockInBarFormatter.formatAwayBanner(awaySeconds: awaySeconds))
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.primaryText)
                .monospacedDigit()

            Button(action: onTrimIdleAndResume) {
                Text(TopLockInBarFormatter.formatTrimButton(awaySeconds: awaySeconds))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(ObsidianTokens.background)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 3)
                    .background(ObsidianTokens.primaryText)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button(action: onKeepIdleAndResume) {
                Text("Keep Paper Time")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.secondaryText)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(ObsidianTokens.surfaceContainer)
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)
        }
    }
}

/// Concept 2 Top-of-Screen Floating Lock-In Bar.
/// Ultra-minimal non-activating floating pill centered beneath the menu bar with near-0% idle CPU.
@MainActor
public final class TopLockInBarController: NSObject {
    public var isEnabled: Bool = true {
        didSet { syncVisibility() }
    }

    private let onPauseResume: () -> Void
    private let onSnap: () -> Void
    private let onEnd: () -> Void
    private let onTrimIdleAndResume: () -> Void
    private let onKeepIdleAndResume: () -> Void
    private let onOpenMain: () -> Void
    private let onParkThought: (String) -> Void

    private let model = TopLockInBarModel()
    private var panel: LockInFloatingPanel?
    private var outsideClickMonitor: Any?
    private var hostingController: NSHostingController<TopLockInBarView>?
    private var tickTimer: Timer?
    private var screensAsleep = false
    private weak var engine: LockInSessionEngine?
    private var fallbackActiveFocus: DesktopStatus.ActiveFocus?
    private var cancellables: Set<AnyCancellable> = []

    public init(
        onPauseResume: @escaping () -> Void = {},
        onSnap: @escaping () -> Void = {},
        onEnd: @escaping () -> Void = {},
        onTrimIdleAndResume: @escaping () -> Void = {},
        onKeepIdleAndResume: @escaping () -> Void = {},
        onOpenMain: @escaping () -> Void = {},
        onParkThought: @escaping (String) -> Void = { _ in }
    ) {
        self.onPauseResume = onPauseResume
        self.onSnap = onSnap
        self.onEnd = onEnd
        self.onTrimIdleAndResume = onTrimIdleAndResume
        self.onKeepIdleAndResume = onKeepIdleAndResume
        self.onOpenMain = onOpenMain
        self.onParkThought = onParkThought
        super.init()
        model.simpleMode = AppConfig.shared.simpleMode
        AppConfig.shared.$simpleMode
            .dropFirst()
            .receive(on: RunLoop.main)
            .sink { [weak self] enabled in
                self?.model.simpleMode = enabled
                self?.refresh()
            }
            .store(in: &cancellables)
        let center = NSWorkspace.shared.notificationCenter
        center.addObserver(
            self,
            selector: #selector(screensDidSleep(_:)),
            name: NSWorkspace.screensDidSleepNotification,
            object: nil
        )
        center.addObserver(
            self,
            selector: #selector(screensDidWake(_:)),
            name: NSWorkspace.screensDidWakeNotification,
            object: nil
        )
    }

    deinit {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        tickTimer?.invalidate()
        if let monitor = outsideClickMonitor {
            NSEvent.removeMonitor(monitor)
        }
    }

    public var isParkingLotOpen: Bool { model.parkingLotOpen }

    @discardableResult
    public func toggleParkingLot() -> Bool {
        guard hasActiveSession else { return false }
        if model.parkingLotOpen {
            collapseParkingLot()
        } else {
            expandParkingLot()
        }
        return true
    }

    public func expandParkingLot() {
        guard hasActiveSession, model.awaySeconds == nil else { return }
        model.parkingLotOpen = true
        present()
        panel?.allowsKeyFocus = true
        panel?.makeKeyAndOrderFront(nil)
        installOutsideClickMonitor()
    }

    public func collapseParkingLot() {
        guard model.parkingLotOpen else { return }
        removeOutsideClickMonitor()
        model.parkingLotOpen = false
        panel?.makeFirstResponder(nil)
        panel?.allowsKeyFocus = false
        panel?.resignKey()
        present()
    }

    private func installOutsideClickMonitor() {
        removeOutsideClickMonitor()
        outsideClickMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.collapseParkingLot()
            }
        }
    }

    private func removeOutsideClickMonitor() {
        if let monitor = outsideClickMonitor {
            NSEvent.removeMonitor(monitor)
            outsideClickMonitor = nil
        }
    }

    public func attach(engine: LockInSessionEngine) {
        self.engine = engine
        refresh()
    }

    public func updateFromServerStatus(_ status: DesktopStatus?) {
        fallbackActiveFocus = status?.focus.active
        refresh()
    }

    public func refresh() {
        updateModel()
        syncVisibility()
    }

    public func hide() {
        collapseParkingLot()
        stopTickTimer()
        panel?.orderOut(nil)
    }

    @objc private func screensDidSleep(_ notification: Notification) {
        screensAsleep = true
        stopTickTimer()
    }

    @objc private func screensDidWake(_ notification: Notification) {
        screensAsleep = false
        refresh()
    }

    private var hasActiveSession: Bool {
        if let engine, engine.phase.isActive {
            return true
        }
        return fallbackActiveFocus != nil
    }

    private var isActivelyTicking: Bool {
        if let engine, engine.phase.isActive {
            return engine.phase == .running
        }
        if let active = fallbackActiveFocus {
            return active.pausedAt == nil
        }
        return false
    }

    private func updateModel() {
        let now = Date()
        if let engine, engine.phase.isActive, let active = engine.active {
            model.subject = active.subject
            model.clock = TopLockInBarFormatter.formatElapsed(ms: engine.verifiedElapsedMs(at: now))
            model.progressFraction = engine.progressFraction(at: now)
            model.driftAppName = engine.isCurrentAppDistraction ? engine.currentAppName : nil
            let elapsedSec = engine.verifiedElapsedMs(at: now) / 1000
            model.earnedBreakMin = (active.mode == "stopwatch" && elapsedSec >= 1500) ? LockInSessionEngine.earnedBreakMinutes(forVerifiedSec: elapsedSec) : nil
            model.parkedCount = engine.parkingLotNotes.count
            switch engine.phase {
            case .running:
                model.isPaused = false
                model.awaySeconds = nil
            case .paused:
                model.isPaused = true
                model.awaySeconds = nil
                model.driftAppName = nil
            case .awaitingIdleDecision(let prompt):
                model.isPaused = true
                model.awaySeconds = prompt.awaySeconds
                model.driftAppName = nil
            case .idle:
                model.awaySeconds = nil
                model.driftAppName = nil
            }
            return
        }

        if let active = fallbackActiveFocus {
            model.subject = active.subject
            let ms = HUDTitleFormatter.elapsedMilliseconds(focus: active, now: now)
            model.clock = TopLockInBarFormatter.formatElapsed(ms: ms)
            model.isPaused = active.pausedAt != nil
            model.awaySeconds = nil
            model.driftAppName = nil
            let targetMin = (active.mode != "stopwatch" ? active.plannedMin : nil) ?? 50
            model.progressFraction = targetMin > 0 ? min(1.0, max(0.0, Double(ms) / Double(targetMin * 60_000))) : 0
        }
    }

    private func syncVisibility() {
        guard isEnabled, hasActiveSession else {
            hide()
            return
        }
        present()
        if isActivelyTicking && !screensAsleep {
            startTickTimer()
        } else {
            stopTickTimer()
        }
    }

    private func present() {
        if panel == nil {
            let view = TopLockInBarView(
                model: model,
                onPauseResume: onPauseResume,
                onSnap: onSnap,
                onEnd: onEnd,
                onTrimIdleAndResume: onTrimIdleAndResume,
                onKeepIdleAndResume: onKeepIdleAndResume,
                onOpenMain: onOpenMain,
                onToggleParkingLot: { [weak self] in _ = self?.toggleParkingLot() },
                onSubmitParkingLot: { [weak self] thought in
                    guard let self else { return }
                    _ = self.engine?.parkThought(thought)
                    self.model.parkedCount = self.engine?.parkingLotNotes.count ?? (self.model.parkedCount + 1)
                    self.onParkThought(thought)
                },
                onDismissParkingLot: { [weak self] in self?.collapseParkingLot() }
            )
            let hosting = NSHostingController(rootView: view)
            let p = LockInFloatingPanel(
                contentRect: CGRect(x: 0, y: 0, width: 380, height: 32),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = false
            p.level = .statusBar
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
            p.ignoresMouseEvents = false
            p.isMovableByWindowBackground = false
            p.hidesOnDeactivate = false
            p.contentViewController = hosting
            self.hostingController = hosting
            self.panel = p
        }

        guard let panel, let hosting = hostingController else { return }
        hosting.view.layoutSubtreeIfNeeded()
        let fitting = hosting.view.fittingSize
        let targetHeight: CGFloat = (model.parkingLotOpen && model.awaySeconds == nil) ? 69 : 32
        let size = CGSize(width: max(model.parkingLotOpen ? 360 : 300, fitting.width), height: targetHeight)
        if let screen = NSScreen.main ?? NSScreen.screens.first {
            let frame = TopLockInBarFormatter.centeredTopFrame(
                panelSize: size,
                visibleFrame: screen.visibleFrame,
                topInset: 6
            )
            panel.setFrame(frame, display: true)
        }
        panel.orderFrontRegardless()
    }

    private func startTickTimer() {
        guard tickTimer == nil else { return }
        let timer = Timer(timeInterval: 1.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.handleTick()
            }
        }
        timer.tolerance = 0.2
        RunLoop.main.add(timer, forMode: .common)
        tickTimer = timer
    }

    private func stopTickTimer() {
        tickTimer?.invalidate()
        tickTimer = nil
    }

    private func handleTick() {
        guard hasActiveSession else {
            hide()
            return
        }
        updateModel()
        if !isActivelyTicking {
            stopTickTimer()
        }
    }
}
