import AppKit
import SwiftUI

/// Floating Obsidian chooser shown after on-device OCR. Pixels are already discarded.
@MainActor
public final class OCRDestinationPickerController {
    private var panel: KeyableOCRPickerPanel?
    private var keyMonitor: Any?
    private var continuation: CheckedContinuation<OCRDestination?, Never>?

    public init() {}

    /// Keep the chooser tall enough for a 2-line preview and three action buttons.
    nonisolated public static func panelHeight(fittingHeight: CGFloat) -> CGFloat {
        max(168, min(280, fittingHeight))
    }

    public func pick(preview: String) async -> OCRDestination? {
        dismiss(result: nil)
        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            self.present(preview: preview)
        }
    }

    public func dismiss(result: OCRDestination?) {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
        panel?.orderOut(nil)
        panel = nil
        if let continuation {
            self.continuation = nil
            continuation.resume(returning: result)
        }
    }

    private func present(preview: String) {
        let panel = KeyableOCRPickerPanel(
            contentRect: NSRect(x: 0, y: 0, width: 360, height: 168),
            styleMask: [.borderless, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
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
        hosting.frame = NSRect(x: 0, y: 0, width: 360, height: 168)
        panel.contentView = hosting
        hosting.layoutSubtreeIfNeeded()
        let height = Self.panelHeight(fittingHeight: hosting.fittingSize.height)
        hosting.frame = NSRect(x: 0, y: 0, width: 360, height: height)

        if let screen = NSScreen.main {
            let frame = screen.visibleFrame
            let x = frame.midX - 180
            let y = frame.midY - height / 2
            panel.setFrame(NSRect(x: x, y: y, width: 360, height: height), display: true)
        } else {
            panel.setFrame(NSRect(x: 0, y: 0, width: 360, height: height), display: true)
        }

        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        self.panel = panel
        observeKeys()
    }

    private func observeKeys() {
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            switch event.charactersIgnoringModifiers {
            case "1":
                self.dismiss(result: .vault)
                return nil
            case "2":
                self.dismiss(result: .journal)
                return nil
            case "3":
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

    private let surface = Color(nsColor: HUDTitleFormatter.color(hex: "#141313"))
    private let card = Color(nsColor: HUDTitleFormatter.color(hex: "#1C1B1C"))
    private let hairline = Color(nsColor: HUDTitleFormatter.color(hex: "#2A292D"))
    private let outline = Color(nsColor: HUDTitleFormatter.color(hex: "#47464B"))
    private let onSurface = Color(nsColor: HUDTitleFormatter.color(hex: "#E5E2E1"))
    private let muted = Color(nsColor: HUDTitleFormatter.color(hex: "#9A9695"))

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Save OCR snap")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(muted)
            Text(preview)
                .font(.system(size: 13))
                .foregroundStyle(onSurface)
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
                .background(card)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(hairline, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 8))

            HStack(spacing: 6) {
                pickButton("Vault", hint: "1") { onPick(.vault) }
                pickButton("Journal", hint: "2") { onPick(.journal) }
                pickButton("Task", hint: "3") { onPick(.task) }
            }

            HStack {
                Text("1 Vault · 2 Journal · 3 Task · Esc cancels")
                    .font(.system(size: 11))
                    .foregroundStyle(muted)
                Spacer()
                Button("Cancel", action: onCancel)
                    .buttonStyle(.plain)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(muted)
            }
        }
        .padding(14)
        .frame(width: 360, alignment: .topLeading)
        .background(surface)
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(outline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }

    private func pickButton(_ title: String, hint: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(onSurface)
                Text(hint)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(muted)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(outline, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }
}
