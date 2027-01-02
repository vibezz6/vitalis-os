import AppKit
import ApplicationServices
import Darwin
import Foundation

public struct BrowserTelemetryContext: Equatable, Sendable {
    public let domain: String?
    public let isPrivate: Bool
    public let windowTitle: String?
    public let rawURL: String?

    public init(domain: String?, isPrivate: Bool, windowTitle: String?, rawURL: String?) {
        self.domain = domain
        self.isPrivate = isPrivate
        self.windowTitle = windowTitle
        self.rawURL = rawURL
    }

    public static let empty = BrowserTelemetryContext(
        domain: nil,
        isPrivate: false,
        windowTitle: nil,
        rawURL: nil
    )

    public static let privateRedacted = BrowserTelemetryContext(
        domain: nil,
        isPrivate: true,
        windowTitle: nil,
        rawURL: nil
    )
}

public enum BrowserDomainReader {
    public static let scriptTimeout: TimeInterval = 0.4

    public static let safariBundleId = "com.apple.Safari"
    public static let chromeBundleId = "com.google.Chrome"
    public static let braveBundleId = "com.brave.Browser"
    public static let arcBundleId = "company.thebrowser.Browser"
    public static let edgeBundleId = "com.microsoft.edgemac"
    public static let orionBundleId = "com.kagi.kagimacOS"
    public static let vivaldiBundleId = "com.vivaldi.Vivaldi"
    public static let firefoxBundleId = "org.mozilla.firefox"
    public static let zenBundleId = "app.zen-browser.zen"

    private static let axSupportedBrowsers: Set<String> = [
        safariBundleId, chromeBundleId, braveBundleId, arcBundleId,
        edgeBundleId, orionBundleId, vivaldiBundleId, firefoxBundleId, zenBundleId
    ]

    private static let scriptFallbackBrowsers: Set<String> = [
        safariBundleId, chromeBundleId, braveBundleId, arcBundleId
    ]

    private static let cacheLock = NSLock()
    private static var cachedTelemetry = BrowserTelemetryContext.empty
    private static var cachedSpotlight: (title: String?, url: String?) = (nil, nil)
    private static var cacheUpdatedAt: Date?
    private static let cacheTTL: TimeInterval = 5.0
    private static let stableTabTTL: TimeInterval = 15.0
    private static var cachedPID: pid_t = 0
    private static var cachedWindowTitle: String?
    private static var cachedFocusHash: Int = 0
    private static var refreshInFlight = false

    public static func isSupportedBrowser(bundleId: String?) -> Bool {
        guard let bundleId else { return false }
        return axSupportedBrowsers.contains(bundleId)
    }

    /// Telemetry-safe browser sample. Private windows yield `domain = nil` and `isPrivate = true`.
    public static func readTelemetryContext(bundleId: String?) -> BrowserTelemetryContext {
        readBrowserInfo(bundleId: bundleId)
    }

    /// Telemetry sample keyed by `(pid, windowTitle, focusedHash)` so Chromium's reused AXWebArea never serves stale tabs.
    public static func readTelemetryContext(
        bundleId: String?,
        pid: pid_t,
        windowTitle: String?
    ) -> BrowserTelemetryContext {
        let front = NSWorkspace.shared.frontmostApplication
        let resolved = bundleId ?? front?.bundleIdentifier
        let resolvedPID = pid > 0 ? pid : (front?.processIdentifier ?? 0)
        guard isSupportedBrowser(bundleId: resolved), let resolved else {
            return .empty
        }
        let focusHash = AXIsProcessTrusted() ? focusedElementHash(pid: resolvedPID) : 0
        if let reused = reusedStableTabContext(pid: resolvedPID, windowTitle: windowTitle, focusHash: focusHash) {
            return reused
        }
        if Thread.isMainThread {
            scheduleBackgroundRefresh(bundleId: resolved, pid: resolvedPID, windowTitle: windowTitle, focusHash: focusHash)
            return cachedTelemetrySnapshot()
        }
        let context = performRead(bundleId: resolved, pid: resolvedPID, fallbackWindowTitle: windowTitle)
        rememberStableTab(pid: resolvedPID, windowTitle: context.windowTitle ?? windowTitle, focusHash: focusHash)
        return context
    }

    public static func invalidateTelemetryCache() {
        cacheLock.lock()
        cacheUpdatedAt = nil
        cachedPID = 0
        cachedWindowTitle = nil
        cachedFocusHash = 0
        cacheLock.unlock()
    }

    /// Browser tab snapshot used by telemetry and Spotlight. Private windows never leak title, URL, or domain.
    public static func readBrowserInfo(bundleId: String? = nil) -> BrowserTelemetryContext {
        let front = NSWorkspace.shared.frontmostApplication
        let resolved = bundleId ?? front?.bundleIdentifier
        let resolvedPID = front?.processIdentifier ?? 0
        guard isSupportedBrowser(bundleId: resolved), let resolved else {
            return .empty
        }
        if Thread.isMainThread {
            scheduleBackgroundRefresh(bundleId: resolved, pid: resolvedPID, windowTitle: nil, focusHash: 0)
            return cachedTelemetrySnapshot()
        }
        return performRead(bundleId: resolved, pid: resolvedPID, fallbackWindowTitle: nil)
    }

    /// On-demand Spotlight Link capture only. Never persist the returned title or URL in telemetry.
    public static func readFrontmostBrowserContext() -> (title: String?, url: String?) {
        if Thread.isMainThread {
            let front = NSWorkspace.shared.frontmostApplication
            let bundleId = front?.bundleIdentifier
            if isSupportedBrowser(bundleId: bundleId), let bundleId {
                scheduleBackgroundRefresh(bundleId: bundleId, pid: front?.processIdentifier ?? 0, windowTitle: nil, focusHash: 0)
            } else {
                storeSpotlightCache((nil, nil), telemetry: .empty)
            }
            return cachedSpotlightSnapshot()
        }
        return readFrontmostBrowserContextOffMain()
    }

    /// Spotlight Link capture that always runs off the main thread.
    public static func readFrontmostBrowserContextAsync() async -> (title: String?, url: String?) {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                continuation.resume(returning: readFrontmostBrowserContextOffMain())
            }
        }
    }

    /// Maps a browser snapshot to Spotlight Link fields. Private windows always return `(nil, nil)`.
    public static func spotlightLinkContext(from context: BrowserTelemetryContext) -> (title: String?, url: String?) {
        if context.isPrivate {
            return (nil, nil)
        }
        let title = context.windowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = context.rawURL?.trimmingCharacters(in: .whitespacesAndNewlines)
        return (
            (title?.isEmpty == false) ? title : nil,
            (url?.isEmpty == false) ? url : nil
        )
    }

    /// Builds a privacy-scrubbed `BrowserTelemetryContext` from raw URL + title + mode strings.
    public static func buildContext(
        rawURL: String?,
        windowTitle: String?,
        modeHint: String? = nil,
        includeURL: Bool = true
    ) -> BrowserTelemetryContext {
        let cleanedURL = includeURL ? normalizeRawURL(rawURL) : nil
        let cleanedTitle = windowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        let modeOrWindow = modeHint?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

        let privateHint = [cleanedTitle, modeOrWindow, cleanedURL]
            .compactMap { $0 }
            .joined(separator: " ")
        let isPrivate = PrivacyBlacklist.isRedacted(windowTitle: privateHint, domain: cleanedURL)
            || modeOrWindow.lowercased().contains("incognito")
            || modeOrWindow.lowercased().contains("private")
            || (cleanedTitle?.lowercased().contains("incognito") == true)
            || (cleanedTitle?.lowercased().contains("private browsing") == true)
            || (cleanedTitle?.lowercased().contains("private window") == true)
            || (cleanedTitle?.lowercased().contains("inprivate") == true)

        if isPrivate {
            return .privateRedacted
        }

        let domain = PrivacyBlacklist.sanitizeDomain(cleanedURL)
        return BrowserTelemetryContext(
            domain: domain,
            isPrivate: false,
            windowTitle: (cleanedTitle?.isEmpty == false) ? cleanedTitle : nil,
            rawURL: (cleanedURL?.isEmpty == false) ? cleanedURL : nil
        )
    }

    /// Parses osascript browser output. Private, incognito, and blacklisted windows strip title, URL, and domain.
    public static func contextFromBrowserScriptOutput(_ output: String?, includeURL: Bool = true) -> BrowserTelemetryContext {
        guard let output, !output.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .empty
        }

        let lines = output.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let rawURL = lines[safe: 0]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = lines[safe: 1]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let modeOrWindow = lines[safe: 2]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return buildContext(rawURL: rawURL, windowTitle: title, modeHint: modeOrWindow, includeURL: includeURL)
    }

    /// Extracts a usable HTTP(S) URL string from either a full URL or an address-bar host string.
    public static func normalizeRawURL(_ raw: String?) -> String? {
        guard var trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        if trimmed.contains(" ") { return nil }
        let lower = trimmed.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
            return trimmed
        }
        if lower.contains("://") {
            return nil
        }
        // Address bars in Safari/Chrome/Firefox often omit "https://" (e.g., "github.com/vibezz6/vitalis-os").
        if trimmed.contains(".") || lower.hasPrefix("localhost") {
            trimmed = "https://" + trimmed
            return trimmed
        }
        return nil
    }

    // MARK: - AXUIElement Primary Reader (Zero Automation Prompts)

    /// Reads frontmost browser URL and window title via `AXUIElement` without spawning `osascript`.
    /// Returns `nil` if Accessibility is not granted or no browser window metadata could be read.
    public static func readViaAccessibility(
        pid: pid_t,
        fallbackWindowTitle: String? = nil
    ) -> BrowserTelemetryContext? {
        guard pid > 0, AXIsProcessTrusted() else { return nil }
        let appElement = AXUIElementCreateApplication(pid)

        var focusedWindow: AXUIElement?
        if let win = copyAXElement(appElement, attribute: kAXFocusedWindowAttribute as CFString) {
            focusedWindow = win
        } else if let win = copyAXElement(appElement, attribute: kAXMainWindowAttribute as CFString) {
            focusedWindow = win
        }

        let axWindowTitle = focusedWindow.flatMap { copyAXString($0, attribute: kAXTitleAttribute as CFString) }
        let effectiveTitle = (axWindowTitle?.isEmpty == false ? axWindowTitle : fallbackWindowTitle)

        // Fast-path privacy redaction from window title alone before traversing AX children.
        if let title = effectiveTitle,
           PrivacyBlacklist.isRedacted(windowTitle: title)
            || title.lowercased().contains("incognito")
            || title.lowercased().contains("private browsing")
            || title.lowercased().contains("private window")
            || title.lowercased().contains("inprivate")
        {
            return .privateRedacted
        }

        var foundURL: String?

        // 1. Check focused UI element first (fast path when web area or address bar has focus).
        if let focusedEl = copyAXElement(appElement, attribute: kAXFocusedUIElementAttribute as CFString) {
            foundURL = extractURL(from: focusedEl)
        }

        // 2. Check focused window's kAXDocumentAttribute / kAXURLAttribute directly.
        if foundURL == nil, let focusedWindow {
            foundURL = extractURL(from: focusedWindow)
        }

        // 3. Bounded BFS inside focused window (max depth 6, max 60 nodes) for AXWebArea/AXURL or toolbar address field.
        if foundURL == nil, let focusedWindow {
            foundURL = findBrowserURLInWindow(focusedWindow, maxDepth: 6, maxNodes: 60)
        }

        guard foundURL != nil || (effectiveTitle?.isEmpty == false) else {
            return nil
        }

        return buildContext(
            rawURL: foundURL,
            windowTitle: effectiveTitle,
            modeHint: axWindowTitle,
            includeURL: true
        )
    }

    private static func focusedElementHash(pid: pid_t) -> Int {
        guard pid > 0 else { return 0 }
        let appElement = AXUIElementCreateApplication(pid)
        guard let el = copyAXElement(appElement, attribute: kAXFocusedUIElementAttribute as CFString) else {
            return 0
        }
        return Int(CFHash(el))
    }

    private static func extractURL(from element: AXUIElement) -> String? {
        if let urlAttr = copyAXURLString(element, attribute: kAXURLAttribute as CFString),
           let normalized = normalizeRawURL(urlAttr)
        {
            return normalized
        }
        if let docAttr = copyAXURLString(element, attribute: kAXDocumentAttribute as CFString),
           let normalized = normalizeRawURL(docAttr)
        {
            return normalized
        }
        let role = copyAXString(element, attribute: kAXRoleAttribute as CFString) ?? ""
        if role == "AXTextField" || role == "AXComboBox" {
            let desc = (copyAXString(element, attribute: kAXDescriptionAttribute as CFString) ?? "").lowercased()
            let identifier = (copyAXString(element, attribute: kAXIdentifierAttribute as CFString) ?? "").lowercased()
            let looksLikeAddressBar = desc.contains("address") || desc.contains("url") || desc.contains("search")
                || identifier.contains("url") || identifier.contains("address") || identifier.contains("location")
            if looksLikeAddressBar,
               let val = copyAXString(element, attribute: kAXValueAttribute as CFString),
               let normalized = normalizeRawURL(val)
            {
                return normalized
            }
        }
        return nil
    }

    private static func findBrowserURLInWindow(_ window: AXUIElement, maxDepth: Int, maxNodes: Int) -> String? {
        var queue: [(element: AXUIElement, depth: Int)] = [(window, 0)]
        var visited = 0

        while !queue.isEmpty && visited < maxNodes {
            let (node, depth) = queue.removeFirst()
            visited += 1

            if depth > 0, let url = extractURL(from: node) {
                return url
            }
            guard depth < maxDepth else { continue }

            let role = copyAXString(node, attribute: kAXRoleAttribute as CFString) ?? ""
            // Skip dense content containers that don't host top-level web areas or address bars.
            if role == "AXMenu" || role == "AXMenuBar" || role == "AXStaticText" || role == "AXImage" {
                continue
            }

            if let children = copyAXChildren(node) {
                for child in children.prefix(20) {
                    queue.append((child, depth + 1))
                }
            }
        }
        return nil
    }

    private static func copyAXElement(_ element: AXUIElement, attribute: CFString) -> AXUIElement? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
              let ref = value,
              CFGetTypeID(ref) == AXUIElementGetTypeID()
        else {
            return nil
        }
        return (ref as! AXUIElement)
    }

    private static func copyAXString(_ element: AXUIElement, attribute: CFString) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
              let str = value as? String
        else {
            return nil
        }
        return str
    }

    private static func copyAXURLString(_ element: AXUIElement, attribute: CFString) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success, let value else {
            return nil
        }
        if let url = value as? URL {
            return url.absoluteString
        }
        if let str = value as? String {
            return str
        }
        return nil
    }

    private static func copyAXChildren(_ element: AXUIElement) -> [AXUIElement]? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &value) == .success,
              let children = value as? [AXUIElement]
        else {
            return nil
        }
        return children
    }

    // MARK: - Execution & Fallback

    private static func readFrontmostBrowserContextOffMain() -> (title: String?, url: String?) {
        let front = NSWorkspace.shared.frontmostApplication
        let bundleId = front?.bundleIdentifier
        guard isSupportedBrowser(bundleId: bundleId), let bundleId else {
            storeSpotlightCache((nil, nil), telemetry: .empty)
            return (nil, nil)
        }
        let context = performRead(bundleId: bundleId, pid: front?.processIdentifier ?? 0, fallbackWindowTitle: nil)
        return spotlightLinkContext(from: context)
    }

    private static func performRead(
        bundleId: String,
        pid: pid_t,
        fallbackWindowTitle: String?
    ) -> BrowserTelemetryContext {
        let context = readContextUnsynchronized(
            bundleId: bundleId,
            pid: pid,
            fallbackWindowTitle: fallbackWindowTitle,
            includeURL: true
        )
        storeSpotlightCache(spotlightLinkContext(from: context), telemetry: context)
        return context
    }

    private static func readContextUnsynchronized(
        bundleId: String,
        pid: pid_t,
        fallbackWindowTitle: String?,
        includeURL: Bool
    ) -> BrowserTelemetryContext {
        // 1. Primary path: zero-subprocess AXUIElement (works for Safari, Chrome, Brave, Arc, Edge, Orion, Firefox, Zen).
        if let axContext = readViaAccessibility(pid: pid, fallbackWindowTitle: fallbackWindowTitle) {
            if axContext.isPrivate || axContext.rawURL != nil || !scriptFallbackBrowsers.contains(bundleId) {
                return axContext
            }
        }

        // 2. Fallback: AppleScript only for legacy scriptable browsers when AX couldn't read a URL.
        guard scriptFallbackBrowsers.contains(bundleId) else {
            return .empty
        }
        let script: String
        switch bundleId {
        case safariBundleId:
            script = safariScript
        case chromeBundleId:
            script = chromiumScript(applicationId: chromeBundleId)
        case braveBundleId:
            script = chromiumScript(applicationId: braveBundleId)
        case arcBundleId:
            script = chromiumScript(applicationId: arcBundleId)
        default:
            return .empty
        }

        let output = runOsascript(script, timeout: scriptTimeout)
        return contextFromBrowserScriptOutput(output, includeURL: includeURL)
    }

    private static func scheduleBackgroundRefresh(
        bundleId: String,
        pid: pid_t,
        windowTitle: String?,
        focusHash: Int
    ) {
        cacheLock.lock()
        if refreshInFlight {
            cacheLock.unlock()
            return
        }
        refreshInFlight = true
        cacheLock.unlock()

        DispatchQueue.global(qos: .userInitiated).async {
            let context = performRead(bundleId: bundleId, pid: pid, fallbackWindowTitle: windowTitle)
            rememberStableTab(pid: pid, windowTitle: context.windowTitle ?? windowTitle, focusHash: focusHash)
            cacheLock.lock()
            refreshInFlight = false
            cacheLock.unlock()
        }
    }

    private static func reusedStableTabContext(pid: pid_t, windowTitle: String?, focusHash: Int) -> BrowserTelemetryContext? {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        guard pid > 0, cachedPID == pid else { return nil }
        guard focusHash == cachedFocusHash else { return nil }
        let incoming = windowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cached = cachedWindowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard incoming == cached else { return nil }
        guard let cacheUpdatedAt, Date().timeIntervalSince(cacheUpdatedAt) <= stableTabTTL else {
            return nil
        }
        return cachedTelemetry
    }

    private static func rememberStableTab(pid: pid_t, windowTitle: String?, focusHash: Int) {
        cacheLock.lock()
        cachedPID = pid
        cachedWindowTitle = windowTitle
        cachedFocusHash = focusHash
        cacheLock.unlock()
    }

    private static func cachedTelemetrySnapshot() -> BrowserTelemetryContext {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        if let cacheUpdatedAt, Date().timeIntervalSince(cacheUpdatedAt) <= cacheTTL {
            return cachedTelemetry
        }
        return cachedTelemetry.isPrivate ? .privateRedacted : cachedTelemetry
    }

    private static func cachedSpotlightSnapshot() -> (title: String?, url: String?) {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        if cachedTelemetry.isPrivate {
            return (nil, nil)
        }
        return cachedSpotlight
    }

    private static func storeSpotlightCache(
        _ spotlight: (title: String?, url: String?),
        telemetry: BrowserTelemetryContext
    ) {
        cacheLock.lock()
        cachedTelemetry = telemetry.isPrivate ? .privateRedacted : telemetry
        cachedSpotlight = telemetry.isPrivate ? (nil, nil) : spotlight
        cacheUpdatedAt = Date()
        cacheLock.unlock()
    }

    private static var safariScript: String {
        """
        tell application id "com.apple.Safari"
          if (count of windows) is 0 then return linefeed & linefeed
          set winName to ""
          set tabURL to ""
          set tabName to ""
          try
            set winName to name of front window
          end try
          try
            set tabURL to URL of current tab of front window
          end try
          try
            set tabName to name of current tab of front window
          end try
          return tabURL & linefeed & tabName & linefeed & winName
        end tell
        """
    }

    private static func chromiumScript(applicationId: String) -> String {
        """
        tell application id "\(applicationId)"
          if (count of windows) is 0 then return linefeed & linefeed
          set winMode to ""
          set tabURL to ""
          set tabTitle to ""
          try
            set winMode to mode of front window
          end try
          try
            set tabURL to URL of active tab of front window
          end try
          try
            set tabTitle to title of active tab of front window
          end try
          return tabURL & linefeed & tabTitle & linefeed & winMode
        end tell
        """
    }

    static func runOsascript(_ source: String, timeout: TimeInterval) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        process.arguments = ["-e", source]
        let stdout = Pipe()
        let stderr = Pipe()
        process.standardOutput = stdout
        process.standardError = stderr
        process.standardInput = FileHandle.nullDevice

        let finished = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in finished.signal() }

        do {
            try process.run()
        } catch {
            return nil
        }

        let waitResult = finished.wait(timeout: .now() + timeout)
        if waitResult == .timedOut {
            process.terminate()
            if finished.wait(timeout: .now() + 0.05) == .timedOut, process.isRunning {
                kill(process.processIdentifier, SIGKILL)
                _ = finished.wait(timeout: .now() + 0.05)
            }
            return nil
        }

        guard process.terminationStatus == 0 else { return nil }
        let data = stdout.fileHandleForReading.readDataToEndOfFile()
        let text = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return (text?.isEmpty == false) ? text : nil
    }
}

/// Reads local-only window title & sanitized project/vault basename from native apps via `AXUIElement`.
/// Raw filesystem paths and full titles NEVER leave the device.
public enum NativeDocumentReader {
    public struct LocalWindowContext: Equatable, Sendable {
        public let windowTitle: String?
        public let projectLabel: String?

        public init(windowTitle: String?, projectLabel: String?) {
            self.windowTitle = windowTitle
            self.projectLabel = projectLabel
        }
    }

    public static func inspectFrontmostWindow(pid: pid_t, appName: String) -> LocalWindowContext {
        guard pid > 0, AXIsProcessTrusted() else {
            return LocalWindowContext(windowTitle: nil, projectLabel: nil)
        }
        let appElement = AXUIElementCreateApplication(pid)
        var winRef: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(appElement, kAXFocusedWindowAttribute as CFString, &winRef)
        guard status == .success, let ref = winRef, CFGetTypeID(ref) == AXUIElementGetTypeID() else {
            return LocalWindowContext(windowTitle: nil, projectLabel: nil)
        }
        let window = ref as! AXUIElement

        var titleRef: CFTypeRef?
        let title = (AXUIElementCopyAttributeValue(window, kAXTitleAttribute as CFString, &titleRef) == .success)
            ? (titleRef as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            : nil

        var docRef: CFTypeRef?
        var docPath: String?
        if AXUIElementCopyAttributeValue(window, kAXDocumentAttribute as CFString, &docRef) == .success {
            if let url = docRef as? URL {
                docPath = url.path
            } else if let str = docRef as? String {
                if let url = URL(string: str), url.isFileURL {
                    docPath = url.path
                } else {
                    docPath = str
                }
            }
        }

        let project = projectLabel(fromDocumentPath: docPath, windowTitle: title, appName: appName)
        return LocalWindowContext(windowTitle: title, projectLabel: project)
    }

    /// Extracts a privacy-safe project/vault basename (never a full path).
    public static func projectLabel(fromDocumentPath docPath: String?, windowTitle: String?, appName: String) -> String? {
        if let docPath, !docPath.isEmpty {
            if let discovered = TerminalProjectDetector.discoverProjectName(startingAt: docPath) {
                return sanitizeProjectLabel(discovered)
            }
            let url = URL(fileURLWithPath: docPath)
            let candidate = url.deletingPathExtension().lastPathComponent
            if let clean = sanitizeProjectLabel(candidate) {
                return clean
            }
        }

        // Electron IDEs (Cursor / VS Code / Antigravity) & Obsidian encode workspace/vault in whole title segments.
        if let title = windowTitle, !title.isEmpty {
            return extractProjectFromIDETitle(title, appName: appName)
        }
        return nil
    }

    public static func extractProjectFromIDETitle(_ title: String, appName: String) -> String? {
        let lowerApp = appName.lowercased()
        let isIDEOrVault = lowerApp.contains("cursor") || lowerApp.contains("code") || lowerApp.contains("obsidian")
            || lowerApp.contains("xcode") || lowerApp.contains("zed") || lowerApp.contains("antigravity")
        guard isIDEOrVault else { return nil }

        // Split on em-dash / en-dash / spaced hyphen ("file.swift — vitalis-os — Cursor")
        let separators = [" — ", " – ", " - "]
        var segments = [title]
        for sep in separators where title.contains(sep) {
            segments = title.components(separatedBy: sep).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            break
        }
        guard segments.count >= 2 else { return nil }

        // Drop trailing app name segment (e.g., "Cursor", "Visual Studio Code", "Obsidian v1.x").
        let filtered = segments.filter { seg in
            let low = seg.lowercased()
            return !low.isEmpty && low != lowerApp && !low.hasPrefix("obsidian v") && !low.hasPrefix("visual studio")
        }
        guard let candidate = filtered.last else { return nil }
        return sanitizeProjectLabel(candidate)
    }

    public static func sanitizeProjectLabel(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let cleaned = raw
            .replacingOccurrences(of: "/", with: "")
            .replacingOccurrences(of: "\\", with: "")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, cleaned != ".", cleaned != "..", !cleaned.hasPrefix("~") else {
            return nil
        }
        if PrivacyBlacklist.isRedacted(windowTitle: cleaned) {
            return nil
        }
        return String(cleaned.prefix(64))
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
