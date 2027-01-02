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
    public var onVisibilityChanged: ((Bool) -> Void)?
    public var onWebDataChanged: ((String) -> Void)?
    public var onWebCommand: ((String, [String: Any]) -> Void)?
    public var onWindowBecameActive: (() -> Void)?

    public private(set) var lifecycleState: WebShellLifecycleState = .liveVisible
    public private(set) var lastTrustedPath: String?
    public private(set) var lastHibernatedAt: Date?
    public private(set) var lastCacheHygieneAt: Date?
    public private(set) var lastAuthWakeAt: Date?
    public private(set) var lastTokenRenewAt: Date?
    public private(set) var lastTokenRenewSource: String?
    public private(set) var isWindowVisible = true
    public private(set) var pendingWebRefresh = false
    public private(set) var lastResumedEventAt: Date?
    public var isWebViewLoading: Bool { webView?.isLoading == true }

    private let config: AppConfig
    private let keychain: DesktopCredentialStoring
    private let downloadDelegate = WebDownloadDelegate()
    private let scriptMessageHandler: WeakScriptMessageHandler

    private var webView: WKWebView?
    nonisolated(unsafe) private var scriptControllerForTeardown: WKUserContentController?
    private var overlay: NSView?
    private var urlObservation: NSKeyValueObservation?
    private var urlPairDebounceTask: Task<Void, Never>?
    private var lastAutoPairObservedURL: String?
    private var pairingRequested = false
    private var pairInFlight = false
    private var didReloadAfterTermination = false
    private var lastPairAttemptAt: Date?
    private var lastPairFailureStatus: Int = 0
    private var pairTimeoutTask: Task<Void, Never>?
    private var freshTokenContinuation: CheckedContinuation<TokenRenewalOutcome, Never>?
    private var hideGraceTask: Task<Void, Never>?
    private var hibernateTimer: Timer?
    private var hibernateRetryTask: Task<Void, Never>?
    private var navigationWaiters: [CheckedContinuation<Void, Never>] = []
    private var lastNavigationFinished = false
    private var authWakeInFlight = false
    private var tokenRenewalInFlight = false
    private var hiddenAt: Date?
    private var pendingWakePath: String?

    public init(config: AppConfig, keychain: DesktopCredentialStoring) {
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
        urlObservation?.invalidate()
        urlObservation = nil
        urlPairDebounceTask?.cancel()
        hibernateTimer?.invalidate()
        hibernateTimer = nil
        pairTimeoutTask?.cancel()
        hideGraceTask?.cancel()
        hibernateRetryTask?.cancel()
        if let continuation = freshTokenContinuation {
            freshTokenContinuation = nil
            continuation.resume(returning: .transientFailure("Web shell deallocated."))
        }
        let pendingWaiters = navigationWaiters
        navigationWaiters.removeAll()
        for waiter in pendingWaiters {
            waiter.resume()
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
        mountWebView(hidden: false)
        loadHome()
        lifecycleState = .liveVisible
        isWindowVisible = true
    }

    public func loadHome() {
        load(path: "/")
    }

    public func load(path: String) {
        load(path: path, cachePolicy: .useProtocolCachePolicy)
    }

    public func load(path: String, cachePolicy: URLRequest.CachePolicy) {
        hideOfflineOverlay()
        if lifecycleState == .hibernated || lifecycleState == .tearingDown {
            pendingWakePath = path
            if isWindowVisible {
                showShell()
            }
            return
        }
        performLoad(path: path, cachePolicy: cachePolicy)
    }

    private func performLoad(path: String, cachePolicy: URLRequest.CachePolicy) {
        ensureWebViewMounted(hidden: !isWindowVisible)
        guard let webView else { return }

        if cachePolicy != .reloadIgnoringLocalCacheData,
           lifecycleState == .liveVisible || lifecycleState == .liveHidden,
           isTrustedHost(webView.url),
           currentPathMatches(path) {
            evaluateDesktopEvent("status", payloadJSON: "{\"changed\":true}")
            return
        }

        let base = config.baseURL
        let normalized = path.hasPrefix("/") ? path : "/\(path)"
        if cachePolicy != .reloadIgnoringLocalCacheData,
           lifecycleState == .liveVisible,
           isTrustedHost(webView.url),
           !webView.isLoading {
            let spaScript = DesktopJSBridge.spaNavigateScript(path: normalized)
            webView.evaluateJavaScript(spaScript) { [weak self] result, _ in
                if (result as? Bool) == true {
                    return
                }
                Task { @MainActor [weak self] in
                    guard let self, let webView = self.webView,
                          let fallbackURL = URL(string: normalized, relativeTo: self.config.baseURL)?.absoluteURL else {
                        return
                    }
                    self.lastNavigationFinished = false
                    webView.load(URLRequest(url: fallbackURL, cachePolicy: cachePolicy, timeoutInterval: 30))
                }
            }
            return
        }
        guard let url = URL(string: normalized, relativeTo: base)?.absoluteURL else {
            lastNavigationFinished = false
            webView.load(URLRequest(url: base, cachePolicy: cachePolicy, timeoutInterval: 30))
            return
        }
        lastNavigationFinished = false
        webView.load(URLRequest(url: url, cachePolicy: cachePolicy, timeoutInterval: 30))
    }

    public func prepareWakePath(_ path: String) {
        pendingWakePath = path
    }

    public func markPendingWebRefresh() {
        pendingWebRefresh = true
    }

    public func clearPendingWebRefresh() {
        pendingWebRefresh = false
    }

    public func handleWindowBecameActive() {
        guard isWindowVisible || lifecycleState == .liveVisible else { return }
        injectVisibility(hidden: false, hibernating: false)
        if shouldCoalesceResumedEvent() {
            return
        }
        onWindowBecameActive?()
    }

    /// Dock click / Cmd+Tab can fire `showShell()` and `didBecomeActive` /
    /// `didBecomeKey` together. Stamp the shared resume clock so native emits
    /// at most one `status` event and one `pollIfStale` within 1.5s.
    public func markResumedEvent() {
        lastResumedEventAt = Date()
    }

    public func shouldCoalesceResumedEvent(within interval: TimeInterval = 1.5) -> Bool {
        guard let lastResumedEventAt else { return false }
        return Date().timeIntervalSince(lastResumedEventAt) < interval
    }

    public func reload() {
        hideOfflineOverlay()
        ensureWebViewMounted(hidden: !isWindowVisible)
        guard let webView else { return }
        refreshBridgeScript()
        lastNavigationFinished = false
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
        switch await requestFreshAccessTokenResult() {
        case .renewed(let credentials):
            return credentials
        case .signedOut, .transientFailure:
            return nil
        }
    }

    public func requestFreshAccessTokenResult() async -> TokenRenewalOutcome {
        await ActivityScope.withUserInitiatedActivity(reason: "MalexOS auth wake / pairing") {
            await self.renewAccessToken()
        }
    }

    public func evaluateDesktopEvent(_ name: String, payloadJSON: String) {
        guard let webView, isTrustedHost(webView.url) else { return }
        let script = DesktopJSBridge.desktopEventScript(name: name, payloadJSON: payloadJSON)
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    public func currentHostMatchesConfig() -> Bool {
        isTrustedHost(webView?.url)
    }

    public func handleWindowVisibilityChanged(visible: Bool) {
        if visible {
            showShell()
        } else {
            hideShell()
        }
    }

    /// Diagnostics / tests: hide is assumed, then hibernate if the shell is idle.
    public func hibernateNowIfHidden() {
        if isWindowVisible {
            return
        }
        if lifecycleState == .liveVisible {
            hideShell()
        }
        if webView?.isLoading == true {
            webView?.stopLoading()
            lastNavigationFinished = true
        }
        beginHibernationIfIdle()
    }

    /// Builds the WKWebView custom user-agent suffix from the app bundle version (CFBundleShortVersionString).
    nonisolated public static func desktopUserAgentApplicationName(bundle: Bundle = .main) -> String {
        let raw = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let version = trimmed.isEmpty ? "1.0.0" : trimmed
        return "MalexOSDesktop/\(version)"
    }

    /// Transient WebKit caches safe to sweep during hibernation without touching
    /// auth cookies, localStorage, sessionStorage, or IndexedDB.
    nonisolated public static let hibernationTransientCacheTypes: Set<String> = [
        WKWebsiteDataTypeMemoryCache,
        WKWebsiteDataTypeFetchCache
    ]

    /// Runs transient URLCache + WebKit memory cache sweeps on first hibernation
    /// and at most once per `minimumInterval` (default 6h) during multi-day uptime.
    nonisolated public static func shouldRunHibernationCacheHygiene(
        lastCleanedAt: Date?,
        now: Date = Date(),
        minimumInterval: TimeInterval = 6 * 3600
    ) -> Bool {
        guard let lastCleanedAt else { return true }
        return now.timeIntervalSince(lastCleanedAt) >= minimumInterval
    }

    nonisolated public static func canHibernate(
        pairInFlight: Bool,
        waitingForToken: Bool,
        isLoading: Bool,
        isWindowVisible: Bool,
        state: WebShellLifecycleState
    ) -> Bool {
        if pairInFlight || waitingForToken || isLoading || isWindowVisible {
            return false
        }
        switch state {
        case .liveHidden:
            return true
        case .liveVisible, .hibernated, .tearingDown, .authWake:
            return false
        }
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
        lastNavigationFinished = true
        hideOfflineOverlay()
        rememberTrustedPath(from: webView.url)
        resumeNavigationWaiters()
        attemptAutoPairIfNeeded()
        if lifecycleState == .liveVisible {
            injectVisibility(hidden: false, hibernating: false)
        } else if lifecycleState == .liveHidden {
            injectVisibility(hidden: true, hibernating: false)
        } else if lifecycleState == .authWake {
            injectVisibility(hidden: true, hibernating: false)
        }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        lastNavigationFinished = true
        resumeNavigationWaiters()
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        lastNavigationFinished = true
        resumeNavigationWaiters()
    }

    public func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if lifecycleState == .hibernated || lifecycleState == .tearingDown {
            return
        }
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
        guard isTrustedHost(message.webView?.url ?? webView?.url) else { return }
        guard let parsed = DesktopBridgeMessage(body: message.body) else { return }

        switch parsed.type {
        case "pairResult":
            handlePairResult(parsed.payload)
        case "pairFailed":
            lastPairFailureStatus = Self.intValue(parsed.payload["status"]) ?? 0
            finishPairAttempt(outcome: outcomeForPairFailure(status: lastPairFailureStatus))
        case "dataChanged", "whoopSynced", "focusChanged":
            onWebDataChanged?(parsed.type)
        case "sleepModeStart", "sleepModeUpdateAlarm", "sleepModeWhoopEarly", "sleepModeDismiss", "lockInStart", "lockInPause", "lockInResume", "lockInStop", "openSnap", "setSimpleMode", "syncSimpleModeFromWeb":
            onWebCommand?(parsed.type, parsed.payload)
        default:
            break
        }
    }

    // MARK: - Lifecycle

    private func hideShell() {
        isWindowVisible = false
        onVisibilityChanged?(false)
        guard lifecycleState != .hibernated, lifecycleState != .tearingDown else { return }
        if lifecycleState == .authWake {
            return
        }

        lifecycleState = .liveHidden
        hiddenAt = Date()
        injectVisibility(hidden: true, hibernating: false)

        hideGraceTask?.cancel()
        hideGraceTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard let self, !Task.isCancelled, !self.isWindowVisible else { return }
            self.suspendHiddenWebView()
            self.scheduleHibernationTimer()
        }
    }

    private func showShell() {
        isWindowVisible = true
        hideGraceTask?.cancel()
        hideGraceTask = nil
        cancelHibernationTimer()
        hibernateRetryTask?.cancel()
        hibernateRetryTask = nil

        if lifecycleState == .tearingDown {
            Task { @MainActor [weak self] in
                await self?.waitUntilNotTearingDown()
                self?.showShell()
            }
            return
        }

        let wakingFromHibernation = webView == nil || lifecycleState == .hibernated
        if wakingFromHibernation {
            mountWebView(hidden: false)
            let path = pendingWakePath ?? lastTrustedPath ?? "/"
            pendingWakePath = nil
            performLoad(path: path, cachePolicy: .reloadIgnoringLocalCacheData)
        } else if lifecycleState == .authWake {
            promoteAuthWakeView()
        }

        webView?.isHidden = false
        setMediaPlaybackSuspended(false)
        injectVisibility(hidden: false, hibernating: false)
        lifecycleState = .liveVisible
        onVisibilityChanged?(true)

        let hiddenLongEnough = hiddenAt.map { Date().timeIntervalSince($0) > 4 } ?? false
        if pendingWebRefresh || hiddenLongEnough {
            if !shouldCoalesceResumedEvent() {
                evaluateDesktopEvent("status", payloadJSON: "{\"resumed\":true}")
                markResumedEvent()
            }
            pendingWebRefresh = false
        }
        hiddenAt = nil
    }

    private func suspendHiddenWebView() {
        webView?.isHidden = true
        setMediaPlaybackSuspended(true)
    }

    private func scheduleHibernationTimer() {
        cancelHibernationTimer()
        let delay = config.webHibernateDelaySec
        guard delay > 0 else { return }
        let timer = Timer(timeInterval: TimeInterval(delay), repeats: false) { [weak self] _ in
            Task { @MainActor in
                self?.beginHibernationIfIdle()
            }
        }
        timer.tolerance = 10
        RunLoop.main.add(timer, forMode: .common)
        hibernateTimer = timer
    }

    private func cancelHibernationTimer() {
        hibernateTimer?.invalidate()
        hibernateTimer = nil
    }

    private func beginHibernationIfIdle() {
        guard !isWindowVisible else { return }
        let loading = webView?.isLoading == true
        let allowed = Self.canHibernate(
            pairInFlight: pairInFlight,
            waitingForToken: freshTokenContinuation != nil || authWakeInFlight || tokenRenewalInFlight,
            isLoading: loading,
            isWindowVisible: isWindowVisible,
            state: lifecycleState == .liveVisible ? .liveHidden : lifecycleState
        )
        guard allowed else {
            scheduleHibernationRetry()
            return
        }
        Task { @MainActor [weak self] in
            await self?.hibernateNow()
        }
    }

    private func scheduleHibernationRetry() {
        hibernateRetryTask?.cancel()
        hibernateRetryTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 15_000_000_000)
            guard let self, !Task.isCancelled, !self.isWindowVisible else { return }
            self.beginHibernationIfIdle()
        }
    }

    private func hibernationIsBusy(fromAuthWake: Bool) -> Bool {
        if isWindowVisible { return true }
        if pairInFlight { return true }
        if freshTokenContinuation != nil { return true }
        if tokenRenewalInFlight { return true }
        if authWakeInFlight { return true }
        if !fromAuthWake, webView?.isLoading == true { return true }
        return false
    }

    private func restoreAfterAbortedHibernation() {
        if isWindowVisible {
            lifecycleState = .liveVisible
            webView?.isHidden = false
            setMediaPlaybackSuspended(false)
            injectVisibility(hidden: false, hibernating: false)
        } else {
            lifecycleState = .liveHidden
            webView?.isHidden = true
            setMediaPlaybackSuspended(true)
            injectVisibility(hidden: true, hibernating: false)
        }
    }

    private func hibernateNow(fromAuthWake: Bool = false) async {
        guard lifecycleState != .hibernated, lifecycleState != .tearingDown else { return }
        if fromAuthWake {
            guard lifecycleState == .authWake else { return }
        } else if lifecycleState == .authWake {
            return
        }
        guard !hibernationIsBusy(fromAuthWake: fromAuthWake) else { return }
        lifecycleState = .tearingDown
        injectVisibility(hidden: true, hibernating: true)
        try? await Task.sleep(nanoseconds: 350_000_000)
        if hibernationIsBusy(fromAuthWake: fromAuthWake) {
            restoreAfterAbortedHibernation()
            return
        }
        rememberTrustedPath(from: webView?.url)
        tearDownWebView()
        let now = Date()
        lastHibernatedAt = now
        performHibernationMemoryHygieneIfDue(now: now)
        lifecycleState = .hibernated
    }

    private func performHibernationMemoryHygieneIfDue(now: Date) {
        guard Self.shouldRunHibernationCacheHygiene(lastCleanedAt: lastCacheHygieneAt, now: now) else {
            return
        }
        lastCacheHygieneAt = now
        URLCache.shared.removeAllCachedResponses()
        WKWebsiteDataStore.default().removeData(
            ofTypes: Self.hibernationTransientCacheTypes,
            modifiedSince: .distantPast
        ) {}
    }

    private func renewAccessToken() async -> TokenRenewalOutcome {
        tokenRenewalInFlight = true
        defer { tokenRenewalInFlight = false }
        let outcome = await executeTokenRenewal()
        tokenRenewalInFlight = false
        await rehibernateIfStillHidden()
        return outcome
    }

    private func executeTokenRenewal() async -> TokenRenewalOutcome {
        if lifecycleState == .tearingDown {
            await waitUntilNotTearingDown()
        }

        let source: String
        if lifecycleState == .hibernated || webView == nil {
            source = "authWake"
            let woke = await enterAuthWake()
            if !woke {
                return .transientFailure("Auth wake could not load a trusted MalexOS page.")
            }
        } else if isWindowVisible {
            source = "visible"
        } else {
            source = "hidden"
        }

        if webView == nil {
            _ = view
        }
        guard webView != nil else {
            return .transientFailure("WKWebView is unavailable.")
        }

        let trusted = await waitForTrustedNavigation(timeout: source == "authWake" ? 20 : 4)
        guard trusted else {
            return .transientFailure("Timed out waiting for a trusted MalexOS host.")
        }

        let outcome = await withCheckedContinuation { (continuation: CheckedContinuation<TokenRenewalOutcome, Never>) in
            if let existing = self.freshTokenContinuation {
                existing.resume(returning: .transientFailure("Superseded by a newer token renewal."))
            }
            self.freshTokenContinuation = continuation
            self.pairingRequested = true
            self.startPairAttempt(force: true)
            self.schedulePairTimeout()
        }

        if case .renewed = outcome {
            lastTokenRenewAt = Date()
            lastTokenRenewSource = source
        }

        return outcome
    }

    private func enterAuthWake() async -> Bool {
        authWakeInFlight = true
        defer { authWakeInFlight = false }
        lifecycleState = .authWake
        lastAuthWakeAt = Date()
        mountWebView(hidden: true)
        webView?.isHidden = true
        setMediaPlaybackSuspended(true)
        lastNavigationFinished = false
        load(path: lastTrustedPath ?? "/")
        return await waitForTrustedNavigation(timeout: 20)
    }

    private func promoteAuthWakeView() {
        guard let webView else { return }
        if webView.superview !== view {
            attachWebView(webView)
        }
        webView.isHidden = false
    }

    private func rehibernateIfStillHidden() async {
        guard !isWindowVisible else { return }
        guard lifecycleState == .authWake else { return }
        guard !pairInFlight, freshTokenContinuation == nil else { return }
        guard !tokenRenewalInFlight else { return }
        await hibernateNow(fromAuthWake: true)
    }

    private func waitUntilNotTearingDown() async {
        for _ in 0..<40 {
            if lifecycleState != .tearingDown { return }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
    }

    private func waitForTrustedNavigation(timeout: TimeInterval) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if isTrustedHost(webView?.url), lastNavigationFinished || webView?.isLoading == false {
                if isTrustedHost(webView?.url) {
                    return true
                }
            }
            if isTrustedHost(webView?.url), lastNavigationFinished {
                return true
            }
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                navigationWaiters.append(continuation)
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    self.resumeNavigationWaiters()
                }
            }
        }
        return isTrustedHost(webView?.url)
    }

    private func resumeNavigationWaiters() {
        let waiters = navigationWaiters
        navigationWaiters.removeAll()
        for waiter in waiters {
            waiter.resume()
        }
    }

    // MARK: - Web view construction

    private func ensureWebViewMounted(hidden: Bool) {
        if webView == nil {
            mountWebView(hidden: hidden)
        }
    }

    private func mountWebView(hidden: Bool) {
        if let webView {
            if webView.superview !== view {
                attachWebView(webView)
            }
            webView.isHidden = hidden
            return
        }
        let created = makeWebView()
        webView = created
        attachWebView(created)
        created.isHidden = hidden
        observeURL()
    }

    private func attachWebView(_ webView: WKWebView) {
        webView.translatesAutoresizingMaskIntoConstraints = false
        if webView.superview !== view {
            view.addSubview(webView)
            NSLayoutConstraint.activate([
                webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                webView.topAnchor.constraint(equalTo: view.topAnchor),
                webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
            ])
        }
    }

    private func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore.default()
        configuration.applicationNameForUserAgent = Self.desktopUserAgentApplicationName()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true

        let controller = configuration.userContentController
        controller.add(scriptMessageHandler, name: DesktopJSBridge.handlerName)
        controller.addUserScript(DesktopJSBridge.userScript(trustedHosts: trustedBridgeHosts()))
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

    private func tearDownWebView() {
        urlObservation?.invalidate()
        urlObservation = nil
        urlPairDebounceTask?.cancel()
        urlPairDebounceTask = nil
        lastAutoPairObservedURL = nil
        if let controller = webView?.configuration.userContentController ?? scriptControllerForTeardown {
            controller.removeScriptMessageHandler(forName: DesktopJSBridge.handlerName)
        }
        webView?.navigationDelegate = nil
        webView?.uiDelegate = nil
        webView?.stopLoading()
        webView?.removeFromSuperview()
        webView = nil
        scriptControllerForTeardown = nil
        lastNavigationFinished = false
        resumeNavigationWaiters()
    }

    private func refreshBridgeScript() {
        guard let webView else { return }
        let controller = webView.configuration.userContentController
        controller.removeAllUserScripts()
        controller.addUserScript(DesktopJSBridge.userScript(trustedHosts: trustedBridgeHosts()))
    }

    private func trustedBridgeHosts() -> [String] {
        Array(WebNavigationPolicy(baseURL: config.baseURL).trustedAppHosts()).sorted()
    }

    private func currentPathMatches(_ path: String) -> Bool {
        guard let url = webView?.url else { return false }
        var current = url.path.isEmpty ? "/" : url.path
        if let query = url.query, !query.isEmpty {
            current += "?\(query)"
        }
        let target = path.hasPrefix("/") ? path : "/\(path)"
        return current == target
    }

    private func observeURL() {
        urlObservation?.invalidate()
        urlPairDebounceTask?.cancel()
        urlPairDebounceTask = nil
        guard let webView else { return }
        urlObservation = webView.observe(\.url, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in
                guard let self else { return }
                let currentURL = self.webView?.url
                self.rememberTrustedPath(from: currentURL)
                self.scheduleDebouncedAutoPairIfNeeded(for: currentURL)
            }
        }
    }

    private func scheduleDebouncedAutoPairIfNeeded(for url: URL?) {
        guard let url, isTrustedHost(url) else { return }
        guard DesktopJSBridge.isEligiblePairingPath(url.path) else { return }
        guard pairingRequested || keychain.load() == nil else {
            urlPairDebounceTask?.cancel()
            urlPairDebounceTask = nil
            return
        }
        guard !pairInFlight else { return }
        let urlString = url.absoluteString
        if !pairingRequested && lastAutoPairObservedURL == urlString {
            return
        }
        lastAutoPairObservedURL = urlString
        urlPairDebounceTask?.cancel()
        urlPairDebounceTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard !Task.isCancelled, let self, !self.pairInFlight else { return }
            self.attemptAutoPairIfNeeded()
        }
    }

    private func injectVisibility(hidden: Bool, hibernating: Bool) {
        guard let webView else { return }
        let script = DesktopJSBridge.visibilityScript(hidden: hidden, hibernating: hibernating)
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func setMediaPlaybackSuspended(_ suspended: Bool) {
        webView?.setAllMediaPlaybackSuspended(suspended, completionHandler: nil)
    }

    public func rememberTrustedPath(from url: URL?) {
        guard isTrustedHost(url), let url else { return }
        var path = url.path.isEmpty ? "/" : url.path
        if let query = url.query, !query.isEmpty {
            path += "?\(query)"
        }
        guard DesktopJSBridge.isEligiblePairingPath(url.path.isEmpty ? "/" : url.path) else { return }
        lastTrustedPath = path
    }

    private func attemptAutoPairIfNeeded() {
        guard let url = webView?.url else { return }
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
        guard let webView else {
            finishPairAttempt(outcome: .transientFailure("WKWebView is unavailable."))
            return
        }
        if pairInFlight && !force {
            return
        }

        pairInFlight = true
        lastPairAttemptAt = Date()
        lastPairFailureStatus = 0
        let script = DesktopJSBridge.pairScript(label: config.deviceLabel, deviceId: config.deviceId)
        webView.evaluateJavaScript(script) { [weak self] _, error in
            Task { @MainActor in
                if error != nil {
                    self?.finishPairAttempt(outcome: .transientFailure("Pair script evaluation failed."))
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
                self.finishPairAttempt(outcome: .transientFailure("Pair attempt timed out."))
            }
        }
    }

    private func handlePairResult(_ payload: [String: Any]) {
        guard let session = payload["session"] as? [String: Any] else {
            finishPairAttempt(outcome: .transientFailure("Pair response was missing a session."))
            return
        }
        guard let accessToken = session["accessToken"] as? String, !accessToken.isEmpty else {
            finishPairAttempt(outcome: .transientFailure("Pair response was missing an access token."))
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
            lastAutoPairObservedURL = nil
            urlPairDebounceTask?.cancel()
            urlPairDebounceTask = nil
            lastTokenRenewAt = Date()
            if lastTokenRenewSource == nil {
                lastTokenRenewSource = isWindowVisible ? "visible" : (lifecycleState == .authWake ? "authWake" : "hidden")
            }
            finishPairAttempt(outcome: .renewed(credentials))
            onPaired?()
            onPairingStateChanged?()
        } catch {
            pairingRequested = true
            finishPairAttempt(outcome: .transientFailure("Could not persist paired session."))
        }
    }

    private func finishPairAttempt(outcome: TokenRenewalOutcome) {
        pairInFlight = false
        pairTimeoutTask?.cancel()
        pairTimeoutTask = nil
        if let continuation = freshTokenContinuation {
            freshTokenContinuation = nil
            continuation.resume(returning: outcome)
        }
    }

    private func outcomeForPairFailure(status: Int) -> TokenRenewalOutcome {
        if status == 401 || status == 403 {
            return .signedOut
        }
        if status == 0 {
            return .transientFailure("Pair request failed or timed out.")
        }
        return .transientFailure("Pair request failed with HTTP \(status).")
    }

    private func isTrustedHost(_ url: URL?) -> Bool {
        WebNavigationPolicy(baseURL: config.baseURL).isTrustedAppURL(url)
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

    private static func intValue(_ value: Any?) -> Int? {
        if let int = value as? Int { return int }
        if let number = value as? NSNumber { return number.intValue }
        if let string = value as? String { return Int(string) }
        return nil
    }
}
