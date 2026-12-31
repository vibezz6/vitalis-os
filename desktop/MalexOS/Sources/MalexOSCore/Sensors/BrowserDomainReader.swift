import AppKit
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

    private static let cacheLock = NSLock()
    private static var cachedTelemetry = BrowserTelemetryContext.empty
    private static var cachedSpotlight: (title: String?, url: String?) = (nil, nil)
    private static var cacheUpdatedAt: Date?
    private static let cacheTTL: TimeInterval = 5.0
    private static let stableTabTTL: TimeInterval = 15.0
    private static var cachedPID: pid_t = 0
    private static var cachedWindowTitle: String?
    private static var refreshInFlight = false

    public static func isSupportedBrowser(bundleId: String?) -> Bool {
        guard let bundleId else { return false }
        switch bundleId {
        case safariBundleId, chromeBundleId, braveBundleId, arcBundleId:
            return true
        default:
            return false
        }
    }

    /// Telemetry-safe browser sample. Private windows yield `domain = nil` and `isPrivate = true`.
    /// Always hops work that can stall onto a background queue with a 400 ms hard timeout.
    public static func readTelemetryContext(bundleId: String?) -> BrowserTelemetryContext {
        readBrowserInfo(bundleId: bundleId)
    }

    /// Telemetry sample that can reuse a cached domain when the frontmost PID and window title are unchanged.
    public static func readTelemetryContext(
        bundleId: String?,
        pid: pid_t,
        windowTitle: String?
    ) -> BrowserTelemetryContext {
        let resolved = bundleId ?? NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        guard isSupportedBrowser(bundleId: resolved), let resolved else {
            return .empty
        }
        if let reused = reusedStableTabContext(pid: pid, windowTitle: windowTitle) {
            return reused
        }
        if Thread.isMainThread {
            scheduleBackgroundRefresh(bundleId: resolved)
            return cachedTelemetrySnapshot()
        }
        let context = performRead(bundleId: resolved)
        rememberStableTab(pid: pid, windowTitle: windowTitle)
        return context
    }

    public static func invalidateTelemetryCache() {
        cacheLock.lock()
        cacheUpdatedAt = nil
        cachedPID = 0
        cachedWindowTitle = nil
        cacheLock.unlock()
    }

    /// Browser tab snapshot used by telemetry and Spotlight. Private windows never leak title, URL, or domain.
    public static func readBrowserInfo(bundleId: String? = nil) -> BrowserTelemetryContext {
        let resolved = bundleId ?? NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        guard isSupportedBrowser(bundleId: resolved), let resolved else {
            return .empty
        }
        if Thread.isMainThread {
            scheduleBackgroundRefresh(bundleId: resolved)
            return cachedTelemetrySnapshot()
        }
        return performRead(bundleId: resolved)
    }

    /// On-demand Spotlight Link capture only. Never persist the returned title or URL in telemetry.
    /// Never blocks the main thread: returns the last Spotlight-safe cache and refreshes in the background.
    public static func readFrontmostBrowserContext() -> (title: String?, url: String?) {
        if Thread.isMainThread {
            let bundleId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
            if isSupportedBrowser(bundleId: bundleId), let bundleId {
                scheduleBackgroundRefresh(bundleId: bundleId)
            } else {
                storeSpotlightCache((nil, nil), telemetry: .empty)
            }
            return cachedSpotlightSnapshot()
        }
        return readFrontmostBrowserContextOffMain()
    }

    /// Spotlight Link capture that always runs the AppleScript hop on a background queue.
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

    /// Parses osascript browser output. Private, incognito, and blacklisted windows strip title, URL, and domain.
    public static func contextFromBrowserScriptOutput(_ output: String?, includeURL: Bool = true) -> BrowserTelemetryContext {
        guard let output, !output.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .empty
        }

        let lines = output.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let rawURL = includeURL ? lines[safe: 0]?.trimmingCharacters(in: .whitespacesAndNewlines) : nil
        let title = lines[safe: 1]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let modeOrWindow = lines[safe: 2]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

        let privateHint = [title, modeOrWindow, rawURL]
            .compactMap { $0 }
            .joined(separator: " ")
        let isPrivate = PrivacyBlacklist.isRedacted(windowTitle: privateHint, domain: rawURL)
            || modeOrWindow.lowercased().contains("incognito")
            || modeOrWindow.lowercased().contains("private")
            || (title?.lowercased().contains("incognito") == true)
            || (title?.lowercased().contains("private") == true)

        if isPrivate {
            return .privateRedacted
        }

        let domain = PrivacyBlacklist.sanitizeDomain(rawURL)
        return BrowserTelemetryContext(
            domain: domain,
            isPrivate: false,
            windowTitle: (title?.isEmpty == false) ? title : nil,
            rawURL: (rawURL?.isEmpty == false) ? rawURL : nil
        )
    }

    private static func readFrontmostBrowserContextOffMain() -> (title: String?, url: String?) {
        let bundleId = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        guard isSupportedBrowser(bundleId: bundleId), let bundleId else {
            storeSpotlightCache((nil, nil), telemetry: .empty)
            return (nil, nil)
        }
        let context = performRead(bundleId: bundleId)
        return spotlightLinkContext(from: context)
    }

    private static func performRead(bundleId: String) -> BrowserTelemetryContext {
        let context = readContextUnsynchronized(bundleId: bundleId, includeURL: true)
        storeSpotlightCache(spotlightLinkContext(from: context), telemetry: context)
        return context
    }

    private static func readContextUnsynchronized(bundleId: String, includeURL: Bool) -> BrowserTelemetryContext {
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

    private static func scheduleBackgroundRefresh(bundleId: String) {
        cacheLock.lock()
        if refreshInFlight {
            cacheLock.unlock()
            return
        }
        refreshInFlight = true
        cacheLock.unlock()

        DispatchQueue.global(qos: .userInitiated).async {
            _ = performRead(bundleId: bundleId)
            cacheLock.lock()
            refreshInFlight = false
            cacheLock.unlock()
        }
    }

    private static func reusedStableTabContext(pid: pid_t, windowTitle: String?) -> BrowserTelemetryContext? {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        guard pid > 0, cachedPID == pid else { return nil }
        let incoming = windowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cached = cachedWindowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard incoming == cached else { return nil }
        guard let cacheUpdatedAt, Date().timeIntervalSince(cacheUpdatedAt) <= stableTabTTL else {
            return nil
        }
        return cachedTelemetry
    }

    private static func rememberStableTab(pid: pid_t, windowTitle: String?) {
        cacheLock.lock()
        cachedPID = pid
        cachedWindowTitle = windowTitle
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

private extension Array {
    subscript(safe index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
