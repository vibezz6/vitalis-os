import AppKit
import Foundation

/// Pure, testable copy for the whisper-quiet HUD toast.
public enum HUDToastCopy {
    public static func bottle(todayBottles: Double, goalBottles: Int, half: Bool) -> String {
        let prefix = half ? "+½ Bottle" : "+1 Bottle"
        return "\(prefix) · \(HUDTitleFormatter.formatBottles(todayBottles))/\(goalBottles)"
    }

    public static func focusStarted(subject: String) -> String {
        let trimmed = subject.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolved = trimmed.isEmpty ? "Deep work" : trimmed
        return "Focus started · \(resolved)"
    }

    public static let focusPaused = "Focus paused"
    public static let focusResumed = "Focus resumed"
    public static let focusStopped = "Focus stopped"

    public static func ocrSaved(destination: OCRDestination) -> String {
        switch destination {
        case .vault:
            return "Saved OCR snap to Vault"
        case .journal:
            return "Saved OCR snap to Journal"
        case .task:
            return "Saved OCR snap to Tasks"
        }
    }

    public static let pairFirst = "Pair this Mac first"
}

private final class HUDToastPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

@MainActor
public final class HUDToastController: HUDToastPresenting {
    private static let fadeInDuration: TimeInterval = 0.12
    private static let holdUntil: TimeInterval = 1.8
    private static let fadeOutDuration: TimeInterval = 0.18
    private static let bottomInset: CGFloat = 28
    private static let horizontalPadding: CGFloat = 14
    private static let verticalPadding: CGFloat = 8

    private var panel: HUDToastPanel?
    private var label: NSTextField?
    private var fadeOutWorkItem: DispatchWorkItem?
    private var hideWorkItem: DispatchWorkItem?
    private var generation: UInt64 = 0

    public init() {}

    public func show(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        generation += 1
        let token = generation
        cancelPendingAnimations()

        let panel = ensurePanel()
        apply(text: trimmed, to: panel)
        position(panel)

        panel.alphaValue = 0
        panel.orderFrontRegardless()

        NSAnimationContext.runAnimationGroup { context in
            context.duration = Self.fadeInDuration
            context.timingFunction = CAMediaTimingFunction(name: .easeOut)
            panel.animator().alphaValue = 1
        }

        let fadeOut = DispatchWorkItem { [weak self] in
            self?.fadeOut(token: token)
        }
        fadeOutWorkItem = fadeOut
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.holdUntil, execute: fadeOut)
    }

    private func fadeOut(token: UInt64) {
        guard token == generation, let panel else { return }

        NSAnimationContext.runAnimationGroup { context in
            context.duration = Self.fadeOutDuration
            context.timingFunction = CAMediaTimingFunction(name: .easeIn)
            panel.animator().alphaValue = 0
        }

        let hide = DispatchWorkItem { [weak self] in
            guard let self, token == self.generation else { return }
            self.panel?.orderOut(nil)
            self.panel?.alphaValue = 0
        }
        hideWorkItem = hide
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.fadeOutDuration, execute: hide)
    }

    private func cancelPendingAnimations() {
        fadeOutWorkItem?.cancel()
        fadeOutWorkItem = nil
        hideWorkItem?.cancel()
        hideWorkItem = nil
        panel?.animator().alphaValue = panel?.alphaValue ?? 0
    }

    private func ensurePanel() -> HUDToastPanel {
        if let panel { return panel }

        let panel = HUDToastPanel(
            contentRect: NSRect(x: 0, y: 0, width: 180, height: 32),
            styleMask: [.nonactivatingPanel, .borderless],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .transient, .ignoresCycle]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovable = false
        panel.isMovableByWindowBackground = false
        panel.isReleasedWhenClosed = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.ignoresMouseEvents = true
        panel.animationBehavior = .none
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.isExcludedFromWindowsMenu = true

        let content = NSView(frame: NSRect(x: 0, y: 0, width: 180, height: 32))
        content.wantsLayer = true
        content.layer?.backgroundColor = HUDTitleFormatter.color(hex: "#141313").cgColor
        content.layer?.borderWidth = 1
        content.layer?.borderColor = HUDTitleFormatter.color(hex: "#47464B").cgColor
        content.layer?.cornerRadius = 16
        content.layer?.masksToBounds = true

        let label = NSTextField(labelWithString: "")
        label.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = HUDTitleFormatter.color(hex: "#E5E2E1")
        label.alignment = .center
        label.drawsBackground = false
        label.isBezeled = false
        label.isEditable = false
        label.isSelectable = false
        label.lineBreakMode = .byTruncatingTail
        label.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(label)

        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: Self.horizontalPadding),
            label.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -Self.horizontalPadding),
            label.centerYAnchor.constraint(equalTo: content.centerYAnchor)
        ])

        panel.contentView = content
        self.panel = panel
        self.label = label
        return panel
    }

    private func apply(text: String, to panel: HUDToastPanel) {
        label?.stringValue = text
        label?.sizeToFit()
        let textWidth = ceil(label?.fittingSize.width ?? 80)
        let textHeight = ceil(label?.fittingSize.height ?? 16)
        let width = max(96, textWidth + Self.horizontalPadding * 2)
        let height = max(32, textHeight + Self.verticalPadding * 2)
        panel.setContentSize(NSSize(width: width, height: height))
        panel.contentView?.layer?.cornerRadius = height / 2
        panel.contentView?.frame = NSRect(x: 0, y: 0, width: width, height: height)
    }

    private func position(_ panel: HUDToastPanel) {
        let screen = screenContainingMouse() ?? NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let size = panel.frame.size
        let x = visible.midX - size.width / 2
        let y = visible.minY + Self.bottomInset
        panel.setFrameOrigin(NSPoint(x: x, y: y))
    }

    private func screenContainingMouse() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { screen in
            NSMouseInRect(mouse, screen.frame, false)
        }
    }
}
