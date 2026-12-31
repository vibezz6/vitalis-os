import AppKit
import SwiftUI

@MainActor
public final class AmbientHologramController: HologramControlling {
    public private(set) var isVisible: Bool = false

    private var panel: NSPanel?
    private var recoveryScore: Double?
    private var recoveryZone: RecoveryZone = .unknown

    public init() {}

    public func setVisible(_ visible: Bool) {
        isVisible = visible
        if visible {
            ensurePanel()
            refreshContent()
            panel?.orderFrontRegardless()
        } else {
            panel?.orderOut(nil)
        }
    }

    public func update(status: DesktopStatus) {
        recoveryScore = status.vitals.recoveryScore
        recoveryZone = status.vitals.recoveryZone
        if isVisible {
            ensurePanel()
            refreshContent()
        }
    }

    private func ensurePanel() {
        if panel != nil { return }

        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 92, height: 92),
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
            let x = frame.maxX - 92 - 20
            let y = frame.maxY - 92 - 20
            panel.setFrame(NSRect(x: x, y: y, width: 92, height: 92), display: false)
        }

        self.panel = panel
        refreshContent()
    }

    private func refreshContent() {
        guard let panel else { return }
        let view = AmbientHologramView(recoveryScore: recoveryScore, recoveryZone: recoveryZone)
        let hosting = NSHostingView(rootView: view)
        hosting.frame = NSRect(x: 0, y: 0, width: 92, height: 92)
        panel.contentView = hosting
    }
}
