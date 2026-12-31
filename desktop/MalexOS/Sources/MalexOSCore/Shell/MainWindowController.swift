import AppKit
import Foundation

@MainActor
public final class MainWindowController: NSWindowController, NSWindowDelegate, WebShellControlling {
    public let webController: MalexWebViewController

    public init(webController: MalexWebViewController) {
        self.webController = webController

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1360, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "MalexOS"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = ObsidianTokens.backgroundNS
        window.isOpaque = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.minSize = NSSize(width: 960, height: 640)
        window.isReleasedWhenClosed = false
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.contentViewController = webController
        window.setFrameAutosaveName("MalexOSMainWindow")
        if !window.setFrameUsingName("MalexOSMainWindow") {
            window.setContentSize(NSSize(width: 1360, height: 860))
            window.center()
        }

        super.init(window: window)
        window.delegate = self
        shouldCascadeWindows = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public func showMainWindow() {
        guard let window else { return }
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    public func load(path: String) {
        showMainWindow()
        webController.load(path: path)
    }

    public func reload() {
        webController.reload()
    }

    public func triggerWebPairIfSignedIn() {
        showMainWindow()
        webController.triggerWebPairIfSignedIn()
    }

    public func requestFreshAccessToken() async -> DesktopSessionCredentials? {
        await webController.requestFreshAccessToken()
    }

    public func evaluateDesktopEvent(_ name: String, payloadJSON: String) {
        webController.evaluateDesktopEvent(name, payloadJSON: payloadJSON)
    }

    public func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }
}
