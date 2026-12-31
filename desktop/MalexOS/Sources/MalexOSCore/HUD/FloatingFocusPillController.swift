import AppKit
import SwiftUI

@MainActor
final class FloatingFocusPillModel: ObservableObject {
    @Published var subject: String = "Deep work"
    @Published var clock: String = "00:00"
    @Published var paused: Bool = false
    @Published var pulse: Bool = false
}

struct FloatingFocusPillView: View {
    @ObservedObject var model: FloatingFocusPillModel
    var onPauseResume: () -> Void
    var onStop: () -> Void
    var onOpenMain: () -> Void

    private let surface = Color(nsColor: HUDTitleFormatter.color(hex: "#141313"))
    private let outline = Color(nsColor: HUDTitleFormatter.color(hex: "#47464B"))
    private let onSurface = Color(nsColor: HUDTitleFormatter.color(hex: "#E5E2E1"))
    private let muted = Color(nsColor: HUDTitleFormatter.color(hex: "#919095"))

    var body: some View {
        HStack(spacing: 8) {
            Button(action: onOpenMain) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(onSurface)
                        .frame(width: 6, height: 6)
                        .opacity(model.paused ? 0.4 : (model.pulse ? 1 : 0.35))
                    Text(model.clock)
                        .font(.system(size: 13, weight: .medium, design: .monospaced))
                        .foregroundStyle(onSurface)
                        .monospacedDigit()
                    Text(model.subject)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(muted)
                        .lineLimit(1)
                        .frame(maxWidth: 92, alignment: .leading)
                }
            }
            .buttonStyle(.plain)

            Button(action: onPauseResume) {
                Text(model.paused ? "Play" : "Pause")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(onSurface)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .overlay(
                        Capsule().stroke(outline, lineWidth: 1)
                    )
            }
            .buttonStyle(.plain)

            Button(action: onStop) {
                Text("Stop")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .overlay(
                        Capsule().stroke(outline.opacity(0.8), lineWidth: 1)
                    )
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(surface)
        .overlay(
            Capsule().stroke(outline, lineWidth: 1)
        )
        .clipShape(Capsule())
        .onAppear {
            if !model.paused {
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                    model.pulse = true
                }
            }
        }
        .onChange(of: model.paused) { _, paused in
            if paused {
                model.pulse = false
            } else {
                model.pulse = false
                withAnimation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true)) {
                    model.pulse = true
                }
            }
        }
    }
}

@MainActor
public final class FloatingFocusPillController: NSObject, NSWindowDelegate {
    public var isEnabled: Bool

    private let onPauseResume: () -> Void
    private let onStop: () -> Void
    private let onOpenMain: () -> Void
    private let model = FloatingFocusPillModel()
    private let originKey = "malexos.focusPillOrigin"

    private var panel: NSPanel?
    private var hostingController: NSHostingController<FloatingFocusPillView>?
    private var tickTimer: Timer?
    private var currentStatus: DesktopStatus?
    private var isApplyingFrame = false

    public init(
        onPauseResume: @escaping () -> Void = {},
        onStop: @escaping () -> Void = {},
        onOpenMain: @escaping () -> Void = {}
    ) {
        self.isEnabled = true
        self.onPauseResume = onPauseResume
        self.onStop = onStop
        self.onOpenMain = onOpenMain
        super.init()
    }

    public func setEnabled(_ enabled: Bool) {
        isEnabled = enabled
        refreshVisibility()
    }

    public func update(status: DesktopStatus?) {
        currentStatus = status
        refreshContent()
        refreshVisibility()
    }

    public func windowDidMove(_ notification: Notification) {
        guard !isApplyingFrame, let panel else { return }
        persistOrigin(panel.frame.origin)
    }

    private func refreshVisibility() {
        let shouldShow = isEnabled && currentStatus?.focus.active != nil
        if shouldShow {
            present()
        } else {
            hide()
        }
    }

    private func present() {
        let panel = ensurePanel()
        refreshContent()
        restoreOrPlace(panel)
        panel.orderFrontRegardless()
        startTickTimer()
    }

    private func hide() {
        stopTickTimer()
        panel?.orderOut(nil)
    }

    private func ensurePanel() -> NSPanel {
        if let panel { return panel }

        let view = FloatingFocusPillView(
            model: model,
            onPauseResume: { [weak self] in self?.onPauseResume() },
            onStop: { [weak self] in self?.onStop() },
            onOpenMain: { [weak self] in self?.onOpenMain() }
        )
        let hosting = NSHostingController(rootView: view)
        hosting.view.wantsLayer = true
        hosting.view.layer?.backgroundColor = NSColor.clear.cgColor
        hostingController = hosting

        let fitting = hosting.view.fittingSize
        let width = max(fitting.width, 248)
        let height = max(fitting.height, 36)

        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: width, height: height),
            styleMask: [.nonactivatingPanel, .borderless],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.isReleasedWhenClosed = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.contentViewController = hosting
        panel.delegate = self
        panel.ignoresMouseEvents = false

        hosting.view.wantsLayer = true
        hosting.view.layer?.cornerRadius = 18
        hosting.view.layer?.masksToBounds = true
        hosting.view.layer?.borderWidth = 1
        hosting.view.layer?.borderColor = HUDTitleFormatter.color(hex: "#47464B").cgColor
        hosting.view.layer?.backgroundColor = HUDTitleFormatter.color(hex: "#141313").cgColor

        self.panel = panel
        return panel
    }

    private func refreshContent() {
        guard let active = currentStatus?.focus.active else { return }
        model.subject = active.subject
        model.paused = active.pausedAt != nil
        model.clock = HUDTitleFormatter.formatFocusClock(
            elapsedSec: HUDTitleFormatter.elapsedSeconds(focus: active, now: Date())
        )
        resizeToFit()
    }

    private func resizeToFit() {
        guard let panel, let hosting = hostingController else { return }
        hosting.view.layoutSubtreeIfNeeded()
        let fitting = hosting.view.fittingSize
        let width = max(fitting.width, 248)
        let height = max(fitting.height, 36)
        var frame = panel.frame
        let origin = frame.origin
        frame.size = NSSize(width: width, height: height)
        frame.origin = origin
        isApplyingFrame = true
        panel.setFrame(frame, display: true)
        isApplyingFrame = false
    }

    private func restoreOrPlace(_ panel: NSPanel) {
        isApplyingFrame = true
        defer { isApplyingFrame = false }

        if let saved = loadOrigin() {
            let clamped = clamp(origin: saved, size: panel.frame.size)
            panel.setFrameOrigin(clamped)
            return
        }

        let screen = NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let x = visible.maxX - panel.frame.width - 20
        let y = visible.minY + 28
        panel.setFrameOrigin(NSPoint(x: x, y: y))
    }

    private func persistOrigin(_ origin: NSPoint) {
        UserDefaults.standard.set(
            ["x": Double(origin.x), "y": Double(origin.y)],
            forKey: originKey
        )
    }

    private func loadOrigin() -> NSPoint? {
        guard let stored = UserDefaults.standard.dictionary(forKey: originKey),
              let x = stored["x"] as? Double,
              let y = stored["y"] as? Double else {
            return nil
        }
        return NSPoint(x: x, y: y)
    }

    private func clamp(origin: NSPoint, size: NSSize) -> NSPoint {
        let screens = NSScreen.screens
        let fallback = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let frame = NSRect(origin: origin, size: size)
        let screen = screens.first(where: { $0.visibleFrame.intersects(frame) }) ?? NSScreen.main
        let visible = screen?.visibleFrame ?? fallback
        let x = min(max(origin.x, visible.minX), visible.maxX - size.width)
        let y = min(max(origin.y, visible.minY), visible.maxY - size.height)
        return NSPoint(x: x, y: y)
    }

    private func startTickTimer() {
        guard tickTimer == nil else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refreshContent()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        tickTimer = timer
    }

    private func stopTickTimer() {
        tickTimer?.invalidate()
        tickTimer = nil
    }
}
