import AppKit
import SwiftUI

/// Floating Obsidian chooser shown after on-device OCR. Pixels are already discarded.
@MainActor
public final class OCRDestinationPickerController {
    private var panel: KeyableOCRPickerPanel?
    private var keyMonitor: Any?
    private var continuation: CheckedContinuation<OCRDestination?, Never>?

    public init() {}

    /// Keep the chooser tall enough for a 2-line preview and three destination cards.
    nonisolated public static func panelHeight(fittingHeight: CGFloat) -> CGFloat {
        max(280, min(360, fittingHeight))
    }

    public func pick(preview: String) async -> OCRDestination? {
        dismiss(result: nil)
        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            self.present(preview: preview)
        }
    }

    public func dismiss(result: OCRDestination?) {
        removeMonitor()
        panel?.orderOut(nil)
        panel = nil
        if let continuation {
            self.continuation = nil
            continuation.resume(returning: result)
        }
    }

    private func present(preview: String) {
        let panel = KeyableOCRPickerPanel(
            contentRect: NSRect(x: 0, y: 0, width: 440, height: 280),
            styleMask: [.borderless, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.isReleasedWhenClosed = false
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.onCancelOperation = { [weak self] in
            self?.dismiss(result: nil)
        }

        let root = OCRDestinationPickerView(
            preview: preview,
            onPick: { [weak self] destination in
                self?.dismiss(result: destination)
            },
            onCancel: { [weak self] in
                self?.dismiss(result: nil)
            }
        )
        let hosting = NSHostingView(rootView: root)
        hosting.frame = NSRect(x: 0, y: 0, width: 440, height: 280)
        panel.contentView = hosting
        hosting.layoutSubtreeIfNeeded()
        let height = Self.panelHeight(fittingHeight: hosting.fittingSize.height)
        hosting.frame = NSRect(x: 0, y: 0, width: 440, height: height)

        if let screen = NSScreen.main {
            let frame = screen.visibleFrame
            let x = frame.midX - 220
            let y = frame.midY - height / 2
            panel.setFrame(NSRect(x: x, y: y, width: 440, height: height), display: true)
        } else {
            panel.setFrame(NSRect(x: 0, y: 0, width: 440, height: height), display: true)
        }

        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        self.panel = panel
        observeKeys()
    }

    private func removeMonitor() {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
    }

    private func observeKeys() {
        removeMonitor()
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.panel?.isKeyWindow == true else { return event }
            let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            let hasShortcutModifier = modifiers.contains(.command)
                || modifiers.contains(.control)
                || modifiers.contains(.option)
            switch event.charactersIgnoringModifiers {
            case "1":
                guard !hasShortcutModifier else { return event }
                self.dismiss(result: .vault)
                return nil
            case "2":
                guard !hasShortcutModifier else { return event }
                self.dismiss(result: .journal)
                return nil
            case "3":
                guard !hasShortcutModifier else { return event }
                self.dismiss(result: .task)
                return nil
            default:
                if event.keyCode == 53 {
                    self.dismiss(result: nil)
                    return nil
                }
                return event
            }
        }
    }
}

private final class KeyableOCRPickerPanel: NSPanel {
    var onCancelOperation: (() -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func cancelOperation(_ sender: Any?) {
        onCancelOperation?()
    }
}

private struct OCRDestinationPickerView: View {
    let preview: String
    var onPick: (OCRDestination) -> Void
    var onCancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Save OCR snap")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
            Text(preview)
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.primaryText)
                .lineLimit(2)
                .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                .padding(8)
                .background(ObsidianTokens.surfaceLow)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 8))

            destinationCard(key: "1", title: "Vault", detail: "Save to knowledge vault") {
                onPick(.vault)
            }
            destinationCard(key: "2", title: "Journal", detail: "Append as a journal bullet") {
                onPick(.journal)
            }
            destinationCard(key: "3", title: "Task", detail: "Create a Today task") {
                onPick(.task)
            }

            HStack(spacing: 8) {
                ObsidianKeycap("Esc")
                Button("Cancel", action: onCancel)
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                Spacer()
            }
        }
        .padding(14)
        .frame(width: 440, alignment: .topLeading)
        .background(ObsidianTokens.surface)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(ObsidianTokens.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private func destinationCard(
        key: String,
        title: String,
        detail: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                ObsidianKeycap(key)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(ObsidianTokens.primaryText)
                    Text(detail)
                        .font(.system(size: 11))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
        }
        .buttonStyle(ObsidianRowButtonStyle())
    }
}
