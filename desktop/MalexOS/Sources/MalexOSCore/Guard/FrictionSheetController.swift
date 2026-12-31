import AppKit
import SwiftUI

@MainActor
public final class FrictionSheetController {
    private let onReturnToMalexOS: () -> Void
    private var panel: NSPanel?
    public var isSuppressed: Bool = false {
        didSet {
            if isSuppressed {
                dismiss()
            }
        }
    }

    public init(onReturnToMalexOS: @escaping () -> Void = {}) {
        self.onReturnToMalexOS = onReturnToMalexOS
    }

    public func present(appName: String) {
        guard !isSuppressed else { return }
        dismiss()

        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 168),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.becomesKeyOnlyIfNeeded = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.isReleasedWhenClosed = false
        panel.isMovableByWindowBackground = true
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true

        let root = FrictionSheetView(
            appName: appName,
            onReturn: { [weak self] in
                self?.dismiss()
                self?.onReturnToMalexOS()
            },
            onContinue: { [weak self] in
                self?.dismiss()
            }
        )
        let hosting = NSHostingView(rootView: root)
        hosting.frame = panel.contentView?.bounds ?? NSRect(x: 0, y: 0, width: 420, height: 168)
        panel.contentView = hosting

        if let screen = NSScreen.main {
            let frame = screen.visibleFrame
            let x = frame.midX - 210
            let y = frame.midY - 84
            panel.setFrame(NSRect(x: x, y: y, width: 420, height: 168), display: true)
        }

        panel.orderFrontRegardless()
        self.panel = panel
    }

    public func dismiss() {
        panel?.orderOut(nil)
        panel = nil
    }
}

private struct FrictionSheetView: View {
    let appName: String
    let onReturn: () -> Void
    let onContinue: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("You're in Deep Work (or low WHOOP recovery) — still open \(appName)?")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255))
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 10) {
                Button(action: onReturn) {
                    Text("Return to MalexOS")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Color(red: 14 / 255, green: 14 / 255, blue: 14 / 255))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)

                Button(action: onContinue) {
                    Text("Continue anyway")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Color(red: 200 / 255, green: 197 / 255, blue: 203 / 255))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .overlay(
                            Capsule()
                                .stroke(Color(red: 71 / 255, green: 70 / 255, blue: 75 / 255), lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)

                Spacer(minLength: 0)
            }
        }
        .padding(20)
        .frame(width: 420, height: 168, alignment: .topLeading)
        .background(Color(red: 20 / 255, green: 19 / 255, blue: 19 / 255))
        .overlay(
            RoundedRectangle(cornerRadius: 14)
                .stroke(Color(red: 71 / 255, green: 70 / 255, blue: 75 / 255), lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }
}
