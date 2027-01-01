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
            return "Saved OCR snap to Saved Links"
        case .journal:
            return "Saved OCR snap to Journal"
        case .task:
            return "Saved OCR snap to Tasks"
        }
    }

    public static func snapSaved(destination: SnapNoteDestination) -> String {
        switch destination {
        case .journal:
            return "Saved snap to Journal"
        case .vault:
            return "Saved snap to Saved Links"
        case .task:
            return "Saved snap to Tasks"
        case .scratchpad:
            return "Saved snap to Scratchpad"
        case .localOnly:
            return "Saved snap to Mac Snaps"
        }
    }

    public static let pairFirst = "Pair this Mac first"
}

public enum HUDToastKind: Equatable, Sendable {
    case water
    case recovery
    case mono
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
    private static let topInset: CGFloat = 10
    private static let horizontalPadding: CGFloat = 14
    private static let dotSize: CGFloat = 6
    private static let dotGap: CGFloat = 8
    private static let height: CGFloat = 32

    private var panel: HUDToastPanel?
    private var label: NSTextField?
    private var dot: NSView?
    private var fadeOutWorkItem: DispatchWorkItem?
    private var hideWorkItem: DispatchWorkItem?
    private var generation: UInt64 = 0

    public init() {}

    public func show(_ text: String) {
        show(text, kind: Self.classifiedKind(for: text))
    }

    public func show(_ text: String, kind: HUDToastKind) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        generation += 1
        let token = generation
        cancelPendingAnimations()

        let panel = ensurePanel()
        apply(text: trimmed, kind: kind, to: panel)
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

    nonisolated public static func classifiedKind(for text: String) -> HUDToastKind {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("+1 Bottle")
            || trimmed.hasPrefix("+½")
            || trimmed.hasPrefix("Undo") {
            return .water
        }
        let lowered = trimmed.lowercased()
        if lowered.contains("illness")
            || lowered.contains("recovery")
            || lowered.contains("whoop") {
            return .recovery
        }
        return .mono
    }

    nonisolated public static func dotColor(for kind: HUDToastKind, text: String) -> NSColor {
        switch kind {
        case .water:
            return ObsidianTokens.waterCyanNS
        case .recovery:
            if text.lowercased().contains("illness") {
                return ObsidianTokens.recoveryAmberNS
            }
            return ObsidianTokens.recoveryGreenNS
        case .mono:
            return ObsidianTokens.primaryTextNS
        }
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
            contentRect: NSRect(x: 0, y: 0, width: 180, height: Self.height),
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

        let content = NSView(frame: NSRect(x: 0, y: 0, width: 180, height: Self.height))
        content.wantsLayer = true
        content.layer?.backgroundColor = ObsidianTokens.surfaceNS.cgColor
        content.layer?.borderWidth = 1
        content.layer?.borderColor = ObsidianTokens.hairlineNS.cgColor
        content.layer?.cornerRadius = 16
        content.layer?.masksToBounds = true

        let dot = NSView(frame: NSRect(x: 0, y: 0, width: Self.dotSize, height: Self.dotSize))
        dot.wantsLayer = true
        dot.layer?.cornerRadius = Self.dotSize / 2
        dot.layer?.backgroundColor = ObsidianTokens.primaryTextNS.cgColor
        dot.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(dot)

        let label = NSTextField(labelWithString: "")
        label.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        label.textColor = ObsidianTokens.primaryTextNS
        label.alignment = .left
        label.drawsBackground = false
        label.isBezeled = false
        label.isEditable = false
        label.isSelectable = false
        label.lineBreakMode = .byTruncatingTail
        label.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(label)

        NSLayoutConstraint.activate([
            dot.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: Self.horizontalPadding),
            dot.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            dot.widthAnchor.constraint(equalToConstant: Self.dotSize),
            dot.heightAnchor.constraint(equalToConstant: Self.dotSize),
            label.leadingAnchor.constraint(equalTo: dot.trailingAnchor, constant: Self.dotGap),
            label.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -Self.horizontalPadding),
            label.centerYAnchor.constraint(equalTo: content.centerYAnchor)
        ])

        panel.contentView = content
        self.panel = panel
        self.label = label
        self.dot = dot
        return panel
    }

    private func apply(text: String, kind: HUDToastKind, to panel: HUDToastPanel) {
        label?.stringValue = text
        label?.sizeToFit()
        dot?.layer?.backgroundColor = Self.dotColor(for: kind, text: text).cgColor
        let textWidth = ceil(label?.fittingSize.width ?? 80)
        let width = max(
            96,
            textWidth + Self.horizontalPadding * 2 + Self.dotSize + Self.dotGap
        )
        panel.setContentSize(NSSize(width: width, height: Self.height))
        panel.contentView?.layer?.cornerRadius = 16
        panel.contentView?.frame = NSRect(x: 0, y: 0, width: width, height: Self.height)
    }

    private func position(_ panel: HUDToastPanel) {
        let screen = screenContainingMouse() ?? NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let size = panel.frame.size
        let x = visible.midX - size.width / 2
        let y = visible.maxY - size.height - Self.topInset
        panel.setFrameOrigin(NSPoint(x: x, y: y))
    }

    private func screenContainingMouse() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { screen in
            NSMouseInRect(mouse, screen.frame, false)
        }
    }
}
