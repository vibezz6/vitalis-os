import AppKit
import Foundation
import WebKit

/// Breaks the WKUserContentController → handler retain cycle by holding the real handler weakly.
final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?

    init(delegate: WKScriptMessageHandler?) {
        self.delegate = delegate
        super.init()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}

@MainActor
public final class MalexWebViewController: NSViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    public var onPaired: (() -> Void)?
    public var onPairingStateChanged: (() -> Void)?

    private let config: AppConfig
    private let keychain: KeychainStore
    private let downloadDelegate = WebDownloadDelegate()
    private let scriptMessageHandler: WeakScriptMessageHandler

    private var webView: WKWebView!
    nonisolated(unsafe) private var scriptControllerForTeardown: WKUserContentController?
    private var overlay: NSView?
    private var urlObservation: NSKeyValueObservation?
    private var pairingRequested = false
    private var pairInFlight = false
    private var didReloadAfterTermination = false
    private var lastPairAttemptAt: Date?
    private var pairTimeoutTask: Task<Void, Never>?
    private var freshTokenContinuation: CheckedContinuation<DesktopSessionCredentials?, Never>?

    public init(config: AppConfig, keychain: KeychainStore) {
        self.config = config
        self.keychain = keychain
        self.scriptMessageHandler = WeakScriptMessageHandler(delegate: nil)
        super.init(nibName: nil, bundle: nil)
        self.scriptMessageHandler.delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        pairTimeoutTask?.cancel()
        if let continuation = freshTokenContinuation {
            freshTokenContinuation = nil
            continuation.resume(returning: nil)
        }
        let controller = scriptControllerForTeardown
        let handlerName = DesktopJSBridge.handlerName
        if Thread.isMainThread {
            MainActor.assumeIsolated {
                controller?.removeScriptMessageHandler(forName: handlerName)
            }
        } else {
            DispatchQueue.main.async {
                controller?.removeScriptMessageHandler(forName: handlerName)
            }
        }
    }

    public override func loadView() {
        let container = NSView(frame: NSRect(x: 0, y: 0, width: 1360, height: 860))
        container.wantsLayer = true
        container.layer?.backgroundColor = ObsidianTokens.backgroundNS.cgColor
        view = container
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        let webView = makeWebView()
        self.webView = webView
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        observeURL()
        loadHome()
    }

    public func loadHome() {
        load(path: "/")
    }

    public func load(path: String) {
        hideOfflineOverlay()
        let base = config.baseURL
        let normalized = path.hasPrefix("/") ? path : "/\(path)"
        guard let url = URL(string: normalized, relativeTo: base)?.absoluteURL else {
            webView.load(URLRequest(url: base))
            return
        }
        webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
    }

    public func reload() {
        hideOfflineOverlay()
        refreshBridgeScript()
        if webView.url == nil {
            loadHome()
        } else {
            webView.reload()
        }
    }

    public func triggerWebPairIfSignedIn() {
        pairingRequested = true
        attemptAutoPairIfNeeded()
    }

    /// Runs same-origin `POST /api/desktop/pair` inside WKWebView and returns a fresh access token.
    /// WKWebView remains the sole owner of the Supabase refresh token.
    public func requestFreshAccessToken() async -> DesktopSessionCredentials? {
        if webView == nil {
            _ = view
        }
        guard webView != nil else { return nil }

        if !isTrustedHost(webView.url) {
            for _ in 0..<16 {
                try? await Task.sleep(nanoseconds: 250_000_000)
                if isTrustedHost(webView.url) { break }
            }
        }
        guard isTrustedHost(webView.url) else {
            return nil
        }

        return await withCheckedContinuation { continuation in
            if let existing = self.freshTokenContinuation {
                existing.resume(returning: nil)
            }
            self.freshTokenContinuation = continuation
            self.pairingRequested = true
            self.startPairAttempt(force: true)
            self.schedulePairTimeout()
        }
    }

    public func evaluateDesktopEvent(_ name: String, payloadJSON: String) {
        guard isTrustedHost(webView.url) else { return }
        let script = DesktopJSBridge.desktopEventScript(name: name, payloadJSON: payloadJSON)
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    public func currentHostMatchesConfig() -> Bool {
        isTrustedHost(webView.url)
    }

    // MARK: - WKNavigationDelegate

    public func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        let policy = WebNavigationPolicy(baseURL: config.baseURL)
        switch policy.disposition(for: url) {
        case .allowInApp:
            decisionHandler(.allow)
        case .openExternally:
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        case .ignore:
            decisionHandler(.cancel)
        }
    }

    public func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if navigationResponse.canShowMIMEType {
            decisionHandler(.allow)
        } else {
            decisionHandler(.download)
        }
    }

    public func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = downloadDelegate
    }

    public func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = downloadDelegate
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        didReloadAfterTermination = false
        hideOfflineOverlay()
        attemptAutoPairIfNeeded()
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if !didReloadAfterTermination {
            didReloadAfterTermination = true
            webView.reload()
        } else {
            showOfflineOverlay()
        }
    }

    // MARK: - WKUIDelegate

    public func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            let policy = WebNavigationPolicy(baseURL: config.baseURL)
            switch policy.disposition(for: url) {
            case .allowInApp:
                webView.load(URLRequest(url: url))
            case .openExternally:
                NSWorkspace.shared.open(url)
            case .ignore:
                break
            }
        }
        return nil
    }

    public func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "MalexOS"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "OK")
        alert.runModal()
        completionHandler()
    }

    public func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "MalexOS"
        alert.informativeText = message
        alert.alertStyle = .informational
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    public func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "MalexOS"
        alert.informativeText = prompt
        alert.alertStyle = .informational
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")

        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        let response = alert.runModal()
        completionHandler(response == .alertFirstButtonReturn ? field.stringValue : nil)
    }

    public func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    // MARK: - WKScriptMessageHandler

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == DesktopJSBridge.handlerName else { return }
        guard isTrustedHost(message.webView?.url ?? webView.url) else { return }
        guard let parsed = DesktopBridgeMessage(body: message.body) else { return }

        switch parsed.type {
        case "pairResult":
            handlePairResult(parsed.payload)
        case "pairFailed":
            finishPairAttempt(credentials: nil)
        default:
            break
        }
    }

    // MARK: - Private

    private func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore.default()
        configuration.applicationNameForUserAgent = "MalexOSDesktop/1.0.0"
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true

        let controller = configuration.userContentController
        controller.add(scriptMessageHandler, name: DesktopJSBridge.handlerName)
        controller.addUserScript(DesktopJSBridge.userScript(appHost: config.baseURL.host ?? ""))
        scriptControllerForTeardown = controller

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.underPageBackgroundColor = ObsidianTokens.backgroundNS
        #if DEBUG
        if #available(macOS 13.3, *) {
            webView.isInspectable = true
        }
        #endif
        return webView
    }

    private func refreshBridgeScript() {
        let controller = webView.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(DesktopJSBridge.userScript(appHost: config.baseURL.host ?? ""))
    }

    private func observeURL() {
        urlObservation = webView.observe(\.url, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in
                self?.attemptAutoPairIfNeeded()
            }
        }
    }

    private func attemptAutoPairIfNeeded() {
        guard let url = webView.url else { return }
        guard isTrustedHost(url) else { return }
        guard DesktopJSBridge.isEligiblePairingPath(url.path) else { return }

        let needsPair = pairingRequested || keychain.load() == nil
        guard needsPair else { return }
        guard !pairInFlight else { return }

        if let lastPairAttemptAt, Date().timeIntervalSince(lastPairAttemptAt) < 1.5, !pairingRequested {
            return
        }

        startPairAttempt(force: false)
        schedulePairTimeout()
    }

    private func startPairAttempt(force: Bool) {
        guard webView != nil else {
            finishPairAttempt(credentials: nil)
            return
        }
        if pairInFlight && !force {
            return
        }

        pairInFlight = true
        lastPairAttemptAt = Date()
        let script = DesktopJSBridge.pairScript(label: config.deviceLabel, deviceId: config.deviceId)
        webView.evaluateJavaScript(script) { [weak self] _, error in
            Task { @MainActor in
                if error != nil {
                    self?.finishPairAttempt(credentials: nil)
                }
            }
        }
    }

    private func schedulePairTimeout() {
        pairTimeoutTask?.cancel()
        pairTimeoutTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard let self, !Task.isCancelled else { return }
            if self.pairInFlight || self.freshTokenContinuation != nil {
                self.finishPairAttempt(credentials: nil)
            }
        }
    }

    private func handlePairResult(_ payload: [String: Any]) {
        guard let session = payload["session"] as? [String: Any] else {
            finishPairAttempt(credentials: nil)
            return
        }
        guard let accessToken = session["accessToken"] as? String, !accessToken.isEmpty else {
            finishPairAttempt(credentials: nil)
            return
        }

        let device = payload["device"] as? [String: Any]
        let deviceId = (device?["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? config.deviceId
        let label = (device?["label"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? config.deviceLabel
        let expiresAt = Self.timeInterval(from: session["expiresAt"])

        let credentials = DesktopSessionCredentials(
            deviceId: deviceId,
            label: label,
            accessToken: accessToken,
            refreshToken: nil,
            expiresAt: expiresAt
        )

        do {
            try keychain.save(credentials)
            config.persistDeviceId(deviceId)
            pairingRequested = false
            finishPairAttempt(credentials: credentials)
            onPaired?()
            onPairingStateChanged?()
        } catch {
            pairingRequested = true
            finishPairAttempt(credentials: nil)
        }
    }

    private func finishPairAttempt(credentials: DesktopSessionCredentials?) {
        pairInFlight = false
        pairTimeoutTask?.cancel()
        pairTimeoutTask = nil
        if let continuation = freshTokenContinuation {
            freshTokenContinuation = nil
            continuation.resume(returning: credentials)
        }
    }

    private func isTrustedHost(_ url: URL?) -> Bool {
        WebNavigationPolicy(baseURL: config.baseURL).isConfiguredAppURL(url)
    }

    private func showOfflineOverlay() {
        if overlay != nil { return }

        let overlay = NSView(frame: view.bounds)
        overlay.translatesAutoresizingMaskIntoConstraints = false
        overlay.wantsLayer = true
        overlay.layer?.backgroundColor = ObsidianTokens.backgroundNS.cgColor

        let title = NSTextField(labelWithString: "MalexOS is offline")
        title.font = NSFont.systemFont(ofSize: 20, weight: .medium)
        title.textColor = ObsidianTokens.primaryTextNS
        title.alignment = .center
        title.translatesAutoresizingMaskIntoConstraints = false

        let detail = NSTextField(wrappingLabelWithString: "The window lost its web content. Retry to reload MalexOS.")
        detail.font = NSFont.systemFont(ofSize: 13)
        detail.textColor = ObsidianTokens.mutedTextNS
        detail.alignment = .center
        detail.translatesAutoresizingMaskIntoConstraints = false

        let retry = NSButton(title: "Retry", target: self, action: #selector(retryAfterProcessLoss))
        retry.bezelStyle = .rounded
        retry.translatesAutoresizingMaskIntoConstraints = false

        overlay.addSubview(title)
        overlay.addSubview(detail)
        overlay.addSubview(retry)
        view.addSubview(overlay)

        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            overlay.topAnchor.constraint(equalTo: view.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            title.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            title.centerYAnchor.constraint(equalTo: overlay.centerYAnchor, constant: -24),
            detail.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 8),
            detail.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            detail.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
            retry.topAnchor.constraint(equalTo: detail.bottomAnchor, constant: 16),
            retry.centerXAnchor.constraint(equalTo: overlay.centerXAnchor)
        ])

        self.overlay = overlay
    }

    private func hideOfflineOverlay() {
        overlay?.removeFromSuperview()
        overlay = nil
    }

    @objc private func retryAfterProcessLoss() {
        didReloadAfterTermination = false
        hideOfflineOverlay()
        reload()
    }

    private static func timeInterval(from value: Any?) -> TimeInterval? {
        if let number = value as? NSNumber {
            return number.doubleValue
        }
        if let double = value as? Double {
            return double
        }
        if let int = value as? Int {
            return TimeInterval(int)
        }
        if let string = value as? String, let parsed = TimeInterval(string) {
            return parsed
        }
        return nil
    }
}
