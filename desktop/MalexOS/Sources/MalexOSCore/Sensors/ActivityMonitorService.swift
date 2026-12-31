import AppKit
import CoreGraphics
import Foundation

@MainActor
public final class ActivityMonitorService: TrackingControlling {
    public var isPaused: Bool = false

    public private(set) var latestSample: LiveSampleSnapshot?

    private let deviceIdProvider: () -> String
    private let idleThresholdProvider: () -> Int
    private let customRulesProvider: () -> [CustomCategoryRule]
    private let onSample: (LiveSampleSnapshot) -> Void
    private let onMorningWake: () -> Void

    private let aggregator = ActivityBlockAggregator()
    private let queue = TelemetryQueueStore()
    private let uploader: TelemetryUploader
    private var wakeObserver: WakeObserver?
    private var timer: Timer?
    private var isRunning = false
    private var isSampling = false

    public init(
        api: DesktopAPIClienting,
        deviceIdProvider: @escaping () -> String = { "" },
        idleThresholdProvider: @escaping () -> Int = { 180 },
        onSample: @escaping (LiveSampleSnapshot) -> Void = { _ in },
        onMorningWake: @escaping () -> Void = {},
        customRulesProvider: @escaping () -> [CustomCategoryRule] = { [] }
    ) {
        self.deviceIdProvider = deviceIdProvider
        self.idleThresholdProvider = idleThresholdProvider
        self.customRulesProvider = customRulesProvider
        self.onSample = onSample
        self.onMorningWake = onMorningWake
        let deviceIdProvider = deviceIdProvider
        self.uploader = TelemetryUploader(
            api: api,
            queue: queue,
            deviceIdProvider: { deviceIdProvider() }
        )
    }

    public func diagnosticsInfo() -> (pendingCount: Int, lastUploadedAt: Date?, lastUploadError: String?, currentSample: LiveSampleSnapshot?) {
        (
            pendingCount: uploader.pendingCount,
            lastUploadedAt: uploader.lastUploadedAt,
            lastUploadError: uploader.lastUploadError,
            currentSample: latestSample
        )
    }

    public func start() {
        isRunning = true
        // Wake handling stays independent of tracking pause so morning WHOOP sync,
        // wake briefing, and Obsidian mirror still run after sleep.
        ensureWakeObserver()
        prefetchFrontmostBrowserContext()
        if !isPaused {
            startTimer()
            Task { await uploader.flush(force: true) }
        }
    }

    public func stop() {
        isRunning = false
        stopTimer()
        wakeObserver?.stop()
        wakeObserver = nil
        flushNow()
    }

    public func setPaused(_ paused: Bool) {
        isPaused = paused
        if paused {
            stopTimer()
        } else if isRunning {
            startTimer()
        }
    }

    public func flushNow() {
        let closed = aggregator.flush(at: Date())
        queue.enqueue(closed)
        Task { await uploader.flush(force: true) }
    }

    public func currentFrontmostBrowserContext() -> (title: String?, url: String?) {
        BrowserDomainReader.readFrontmostBrowserContext()
    }

    public func currentFrontmostBrowserContextAsync() async -> (title: String?, url: String?) {
        await BrowserDomainReader.readFrontmostBrowserContextAsync()
    }

    private func startTimer() {
        stopTimer()
        let timer = Timer(timeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tick()
            }
        }
        timer.tolerance = 0.4
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        tick()
    }

    private func stopTimer() {
        timer?.invalidate()
        timer = nil
    }

    private func tick() {
        guard isRunning, !isPaused, !isSampling else { return }
        isSampling = true
        let idleThreshold = idleThresholdProvider()
        let customRules = customRulesProvider()
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let collected = Self.collectSample(idleThreshold: idleThreshold, customRules: customRules)
            DispatchQueue.main.async {
                guard let self else { return }
                self.handleCollectedSample(collected)
                self.isSampling = false
            }
        }
    }

    private func handleCollectedSample(_ collected: CollectedSensorSample) {
        guard !isPaused else { return }
        let closed = aggregator.ingest(collected.asActivitySample())
        if !closed.isEmpty {
            queue.enqueue(closed)
            Task { await uploader.flush() }
        }
        let snapshot = aggregator.snapshot(from: collected.asActivitySample())
        latestSample = snapshot
        onSample(snapshot)
    }

    private func ensureWakeObserver() {
        guard wakeObserver == nil else { return }
        let observer = WakeObserver(
            onSleep: { [weak self] in
                self?.handleWillSleep()
            },
            onWake: { [weak self] in
                self?.handleDidWake()
            }
        )
        observer.start()
        wakeObserver = observer
    }

    private func prefetchFrontmostBrowserContext() {
        Task {
            _ = await BrowserDomainReader.readFrontmostBrowserContextAsync()
        }
    }

    private func handleWillSleep() {
        guard !isPaused else { return }
        let closed = aggregator.flush(at: Date())
        queue.enqueue(closed)
        Task { await uploader.flush(force: true) }
    }

    private func handleDidWake() {
        if !isPaused {
            Task { await uploader.flush(force: true) }
        }
        onMorningWake()
    }

    nonisolated private static func collectSample(
        idleThreshold: Int,
        customRules: [CustomCategoryRule]
    ) -> CollectedSensorSample {
        let frontmost = NSWorkspace.shared.frontmostApplication
        let appName = frontmost?.localizedName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let bundleId = frontmost?.bundleIdentifier
        let pid = frontmost?.processIdentifier ?? 0
        var windowTitle = pid > 0 ? frontWindowTitle(pid: pid) : nil

        let idleSeconds = IdleMonitor.secondsSinceLastInput()
        let isIdle = idleSeconds >= TimeInterval(max(1, idleThreshold))
        let isCall = CallDetector.isAnyInputDeviceActive()

        var rawURL: String?
        var browserPrivate = false
        var classifyDomain: String?
        var storedDomain: String?

        if BrowserDomainReader.isSupportedBrowser(bundleId: bundleId) {
            let browser = BrowserDomainReader.readTelemetryContext(bundleId: bundleId)
            if let title = browser.windowTitle, !title.isEmpty {
                windowTitle = title
            }
            rawURL = browser.rawURL
            browserPrivate = browser.isPrivate
            storedDomain = browser.domain
            classifyDomain = browser.domain ?? PrivacyBlacklist.hostnameForClassification(browser.rawURL)
        }

        let redacted = browserPrivate || PrivacyBlacklist.isRedacted(
            appName: appName,
            bundleId: bundleId,
            windowTitle: windowTitle,
            domain: rawURL ?? storedDomain
        )

        let category = ActivityClassifier.classify(
            appName: appName ?? "Unknown",
            bundleId: bundleId,
            domain: classifyDomain,
            isCall: isCall,
            isIdle: isIdle,
            isPrivate: redacted,
            customRules: customRules
        )

        let emitPrivate = redacted || category == .private
        return CollectedSensorSample(
            timestamp: Date(),
            category: category,
            appName: emitPrivate ? "Private" : (appName?.isEmpty == false ? appName! : "Unknown"),
            domain: emitPrivate ? nil : storedDomain,
            isCall: isCall,
            isIdle: isIdle && !isCall
        )
    }

    nonisolated private static func frontWindowTitle(pid: pid_t) -> String? {
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let info = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        for entry in info {
            let ownerPID = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
                ?? (entry[kCGWindowOwnerPID as String] as? pid_t)
            guard ownerPID == pid else { continue }
            let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue
                ?? (entry[kCGWindowLayer as String] as? Int)
                ?? 0
            guard layer == 0 else { continue }
            if let name = entry[kCGWindowName as String] as? String {
                let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { return trimmed }
            }
        }
        return nil
    }
}

private struct CollectedSensorSample: Sendable {
    let timestamp: Date
    let category: DesktopActivityCategory
    let appName: String
    let domain: String?
    let isCall: Bool
    let isIdle: Bool

    func asActivitySample() -> ActivitySample {
        ActivitySample(
            timestamp: timestamp,
            category: category,
            appName: appName,
            domain: domain,
            isCall: isCall,
            isIdle: isIdle
        )
    }
}
