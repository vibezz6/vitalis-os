import AppKit
import Foundation

@MainActor
public final class MainWindowController: NSWindowController, NSWindowDelegate, WebShellControlling {
    public let webController: MalexWebViewController
    private var appObservers: [NSObjectProtocol] = []

    public var onWebDataChanged: ((String) -> Void)? {
        get { webController.onWebDataChanged }
        set { webController.onWebDataChanged = newValue }
    }

    public var onWindowBecameActive: (() -> Void)? {
        get { webController.onWindowBecameActive }
        set { webController.onWindowBecameActive = newValue }
    }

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
        observeApplicationVisibility()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        let center = NotificationCenter.default
        for observer in appObservers {
            center.removeObserver(observer)
        }
    }

    public func showMainWindow() {
        guard let window else { return }
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        notifyWebVisibility()
    }

    public func load(path: String) {
        if webController.lifecycleState == .hibernated || webController.lifecycleState == .tearingDown {
            webController.prepareWakePath(path)
            showMainWindow()
            return
        }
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

    public func requestFreshAccessTokenResult() async -> TokenRenewalOutcome {
        await webController.requestFreshAccessTokenResult()
    }

    public func evaluateDesktopEvent(_ name: String, payloadJSON: String) {
        webController.evaluateDesktopEvent(name, payloadJSON: payloadJSON)
    }

    public func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        notifyWebVisibility()
        return false
    }

    public func windowDidMiniaturize(_ notification: Notification) {
        notifyWebVisibility()
    }

    public func windowDidDeminiaturize(_ notification: Notification) {
        notifyWebVisibility()
    }

    public func windowDidBecomeKey(_ notification: Notification) {
        handleWindowBecameActive()
    }

    private func observeApplicationVisibility() {
        let center = NotificationCenter.default
        appObservers.append(center.addObserver(
            forName: NSApplication.didHideNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.notifyWebVisibility()
            }
        })
        appObservers.append(center.addObserver(
            forName: NSApplication.didUnhideNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.notifyWebVisibility()
            }
        })
        appObservers.append(center.addObserver(
            forName: NSApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.handleWindowBecameActive()
            }
        })
    }

    private func handleWindowBecameActive() {
        guard isShellVisible else { return }
        webController.handleWindowBecameActive()
    }

    private func notifyWebVisibility() {
        webController.handleWindowVisibilityChanged(visible: isShellVisible)
    }

    private var isShellVisible: Bool {
        guard let window else { return false }
        if NSApp.isHidden { return false }
        if window.isMiniaturized { return false }
        if !window.isVisible { return false }
        return true
    }
}
