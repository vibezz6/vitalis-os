import AppKit
import SwiftUI

@MainActor
public final class AmbientHologramController: HologramControlling {
    public private(set) var isVisible: Bool = false

    private var panel: NSPanel?
    private let model = AmbientHologramModel()

    public init() {}

    public func setVisible(_ visible: Bool) {
        isVisible = visible
        if visible {
            ensurePanel()
            panel?.orderFrontRegardless()
        } else {
            panel?.orderOut(nil)
        }
    }

    public func update(status: DesktopStatus) {
        model.recoveryScore = status.vitals.recoveryScore
        model.recoveryZone = status.vitals.recoveryZone
        if isVisible {
            ensurePanel()
        }
    }

    private func ensurePanel() {
        if panel != nil { return }

        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 96, height: 96),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.alphaValue = 0.92
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true

        if let screen = NSScreen.main {
            let frame = screen.visibleFrame
            let x = frame.maxX - 96 - 20
            let y = frame.maxY - 96 - 20
            panel.setFrame(NSRect(x: x, y: y, width: 96, height: 96), display: false)
        }

        let hosting = NSHostingView(rootView: AmbientHologramView(model: model))
        hosting.frame = NSRect(x: 0, y: 0, width: 96, height: 96)
        panel.contentView = hosting

        self.panel = panel
    }
}
