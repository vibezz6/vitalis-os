import AppKit
import CoreGraphics
import Foundation

@MainActor
public final class ActivityMonitorService: TrackingControlling {
    public var isPaused: Bool = false

    public private(set) var latestSample: LiveSampleSnapshot?
    public private(set) var lastFrontmostCoversScreen = false
    public private(set) var lastFrontmostBundleID: String?
    public private(set) var currentSampleIntervalSec: Int = 5
    public private(set) var sensorModeLabel: String = "5s active"

    private let deviceIdProvider: () -> String
    private let idleThresholdProvider: () -> Int
    private let customRulesProvider: () -> [CustomCategoryRule]
    private let onSample: (LiveSampleSnapshot) -> Void
    private let onMorningWake: () -> Void
    public var onUploaded: ((Int) -> Void)? {
        get { uploader.onUploaded }
        set { uploader.onUploaded = newValue }
    }

    private let aggregator = ActivityBlockAggregator()
    private let queue = TelemetryQueueStore()
    private let uploader: TelemetryUploader
    private let sensorQueue = DispatchQueue(label: "app.malexos.sensor", qos: .utility)
    private var wakeObserver: WakeObserver?
    private var timer: Timer?
    private var isRunning = false
    private var isSampling = false
    private var isScreenLocked = false
    private var isLockInActive = false
    private var isSleepModeSuspended = false
    private var lastSampleWasIdle = false
    private var lastSampleWasCall = false
    private var lastActivationTickAt: Date?
    private var workspaceObservers: [NSObjectProtocol] = []
    private var powerObserver: NSObjectProtocol?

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
        CallDetector.startMonitoring()
        startWorkspaceObservers()
        startPowerObserver()
        // Wake handling stays independent of tracking pause so morning WHOOP sync,
        // wake briefing, and Obsidian mirror still run after sleep.
        ensureWakeObserver()
        prefetchFrontmostBrowserContext()
        refreshCadenceLabels()
        if !isPaused && !isScreenLocked {
            startTimer()
            flushUploader(force: true)
        }
    }

    public func stop() {
        isRunning = false
        stopTimer()
        stopWorkspaceObservers()
        stopPowerObserver()
        CallDetector.stopMonitoring()
        wakeObserver?.stop()
        wakeObserver = nil
        flushNow()
        refreshCadenceLabels()
    }

    /// True when either explicit 24/7 passive tracking is enabled OR a declared Lock-In session is running.
    private var shouldSampleNow: Bool {
        isRunning && !isScreenLocked && !isSleepModeSuspended && (!isPaused || isLockInActive)
    }

    public func setPaused(_ paused: Bool) {
        isPaused = paused
        if shouldSampleNow {
            if timer == nil { startTimer() }
        } else {
            stopTimer()
        }
        refreshCadenceLabels()
    }

    /// Activates low-CPU sampling strictly while an intentional Lock-In session is active,
    /// even when 24/7 passive tracking is off (v2 default).
    public func setLockInActive(_ active: Bool) {
        guard active != isLockInActive else { return }
        isLockInActive = active
        if shouldSampleNow {
            if timer == nil { startTimer() }
        } else {
            let closed = aggregator.flush(at: Date())
            queue.enqueue(closed)
            flushUploader(force: true)
            stopTimer()
        }
        refreshCadenceLabels()
    }

    /// Suspends all sampling and timers while Night Sanctuary / Sleep Mode is active.
    public func setSleepModeSuspended(_ suspended: Bool) {
        guard suspended != isSleepModeSuspended else { return }
        isSleepModeSuspended = suspended
        if suspended {
            let closed = aggregator.flush(at: Date())
            queue.enqueue(closed)
            flushUploader(force: true)
            stopTimer()
        } else if shouldSampleNow {
            startTimer()
        }
        refreshCadenceLabels()
    }

    /// Distinct from user-facing `isPaused`. Lock flushes the open bucket and stops sampling.
    public func setScreenLocked(_ locked: Bool) {
        guard locked != isScreenLocked else { return }
        isScreenLocked = locked
        if locked {
            let closed = aggregator.flush(at: Date())
            queue.enqueue(closed)
            flushUploader(force: true)
            stopTimer()
        } else if shouldSampleNow {
            startTimer()
        }
        refreshCadenceLabels()
    }

    public func flushNow() {
        let closed = aggregator.flush(at: Date())
        queue.enqueue(closed)
        flushUploader(force: true)
    }

    public func currentFrontmostBrowserContext() -> (title: String?, url: String?) {
        BrowserDomainReader.readFrontmostBrowserContext()
    }

    public func currentFrontmostBrowserContextAsync() async -> (title: String?, url: String?) {
        await BrowserDomainReader.readFrontmostBrowserContextAsync()
    }

    nonisolated public static func cadence(
        isPaused: Bool,
        isScreenLocked: Bool,
        isIdle: Bool,
        isCall: Bool,
        lowPowerMode: Bool
    ) -> (interval: Int, tolerance: TimeInterval, label: String) {
        if isPaused {
            return (0, 0, "paused")
        }
        if isScreenLocked {
            return (0, 0, "paused (locked)")
        }
        if lowPowerMode {
            return (15, 2.0, "15s low-power")
        }
        if isIdle && !isCall {
            return (15, 2.0, "15s idle")
        }
        return (5, 1.0, "5s active")
    }

    private func startTimer() {
        stopTimer()
        refreshCadenceLabels()
        let interval = TimeInterval(max(1, currentSampleIntervalSec))
        let cadence = Self.cadence(
            isPaused: isPaused && !isLockInActive,
            isScreenLocked: isScreenLocked,
            isIdle: lastSampleWasIdle,
            isCall: lastSampleWasCall,
            lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled
        )
        let timer = Timer(timeInterval: interval, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tick()
            }
        }
        timer.tolerance = cadence.tolerance
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
        tick()
    }

    private func stopTimer() {
        timer?.invalidate()
        timer = nil
    }

    private func tick() {
        guard shouldSampleNow, !isSampling else { return }

        if IdleMonitor.hadRecentInput(within: 1.0), currentSampleIntervalSec != 5,
           !ProcessInfo.processInfo.isLowPowerModeEnabled {
            lastSampleWasIdle = false
            refreshCadenceLabels()
            startTimer()
            return
        }

        isSampling = true
        let idleThreshold = idleThresholdProvider()
        let customRules = customRulesProvider()
        let frontmost = NSWorkspace.shared.frontmostApplication
        let appName = frontmost?.localizedName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let bundleId = frontmost?.bundleIdentifier
        let pid = frontmost?.processIdentifier ?? 0
        let idleSeconds = IdleMonitor.secondsSinceLastInput()

        sensorQueue.async { [weak self] in
            let collected = Self.collectSample(
                appName: appName,
                bundleId: bundleId,
                pid: pid,
                idleSeconds: idleSeconds,
                idleThreshold: idleThreshold,
                customRules: customRules
            )
            DispatchQueue.main.async {
                guard let self else { return }
                self.handleCollectedSample(collected)
                self.isSampling = false
                self.maybeRetuneTimer()
            }
        }
    }

    private func handleCollectedSample(_ collected: CollectedSensorSample) {
        guard shouldSampleNow else { return }
        lastFrontmostCoversScreen = collected.frontmostCoversScreen
        lastFrontmostBundleID = collected.frontmostBundleID
        lastSampleWasIdle = collected.isIdle
        lastSampleWasCall = collected.isCall
        let closed = aggregator.ingest(collected.asActivitySample(isLockIn: isLockInActive))
        if !closed.isEmpty {
            queue.enqueue(closed)
            flushUploader(force: false)
        }
        let snapshot = aggregator.snapshot(from: collected.asActivitySample(isLockIn: isLockInActive))
        latestSample = snapshot
        onSample(snapshot)
        refreshCadenceLabels()
    }

    private func maybeRetuneTimer() {
        guard shouldSampleNow else { return }
        let effectivePaused = isPaused && !isLockInActive
        let next = Self.cadence(
            isPaused: effectivePaused,
            isScreenLocked: isScreenLocked,
            isIdle: lastSampleWasIdle,
            isCall: lastSampleWasCall,
            lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled
        )
        if next.interval != currentSampleIntervalSec {
            startTimer()
        }
    }

    private func refreshCadenceLabels() {
        let effectivePaused = (isPaused && !isLockInActive) || !isRunning
        let cadence = Self.cadence(
            isPaused: effectivePaused,
            isScreenLocked: isScreenLocked,
            isIdle: lastSampleWasIdle,
            isCall: lastSampleWasCall,
            lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled
        )
        if isSleepModeSuspended {
            currentSampleIntervalSec = 0
            sensorModeLabel = "paused (sleep)"
        } else if effectivePaused {
            currentSampleIntervalSec = 0
            sensorModeLabel = "paused"
        } else if isScreenLocked {
            currentSampleIntervalSec = 0
            sensorModeLabel = "paused (locked)"
        } else {
            currentSampleIntervalSec = cadence.interval
            sensorModeLabel = (isPaused && isLockInActive) ? "\(cadence.interval)s lock-in" : cadence.label
        }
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
        guard !isPaused || isLockInActive else { return }
        let closed = aggregator.flush(at: Date())
        queue.enqueue(closed)
        flushUploader(force: true)
    }

    private func handleDidWake() {
        if !isPaused || isLockInActive {
            flushUploader(force: true)
        }
        onMorningWake()
    }

    private func flushUploader(force: Bool) {
        Task {
            await ActivityScope.withUserInitiatedActivity(reason: "MalexOS telemetry upload") {
                await uploader.flush(force: force)
            }
        }
    }

    private func startWorkspaceObservers() {
        guard workspaceObservers.isEmpty else { return }
        let observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.handleApplicationActivated()
            }
        }
        workspaceObservers.append(observer)
    }

    private func stopWorkspaceObservers() {
        let center = NSWorkspace.shared.notificationCenter
        for observer in workspaceObservers {
            center.removeObserver(observer)
        }
        workspaceObservers.removeAll()
    }

    private func handleApplicationActivated() {
        BrowserDomainReader.invalidateTelemetryCache()
        lastSampleWasIdle = false
        refreshCadenceLabels()
        guard shouldSampleNow else { return }
        let now = Date()
        if timer == nil || currentSampleIntervalSec != 5 && !ProcessInfo.processInfo.isLowPowerModeEnabled {
            lastActivationTickAt = now
            startTimer()
            return
        }
        // Coalesce rapid Cmd+Tab bursts instead of destroying/rebuilding the repeating Timer every switch.
        if let last = lastActivationTickAt, now.timeIntervalSince(last) < 1.5 {
            return
        }
        lastActivationTickAt = now
        tick()
    }

    private func startPowerObserver() {
        guard powerObserver == nil else { return }
        powerObserver = NotificationCenter.default.addObserver(
            forName: .NSProcessInfoPowerStateDidChange,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.refreshCadenceLabels()
                if self?.isRunning == true, self?.isPaused == false, self?.isScreenLocked == false {
                    self?.startTimer()
                }
            }
        }
    }

    private func stopPowerObserver() {
        if let powerObserver {
            NotificationCenter.default.removeObserver(powerObserver)
            self.powerObserver = nil
        }
    }

    nonisolated private static func collectSample(
        appName: String?,
        bundleId: String?,
        pid: pid_t,
        idleSeconds: TimeInterval,
        idleThreshold: Int,
        customRules: [CustomCategoryRule]
    ) -> CollectedSensorSample {
        let inspection = PresentationGuard.inspectFrontmostWindows(pid: pid)
        var windowTitle = inspection.title

        let isIdle = idleSeconds >= TimeInterval(max(1, idleThreshold))
        let isCall = CallDetector.isAnyInputDeviceActive()

        var rawURL: String?
        var browserPrivate = false
        var classifyDomain: String?
        var storedDomain: String?

        if BrowserDomainReader.isSupportedBrowser(bundleId: bundleId) {
            let browser = BrowserDomainReader.readTelemetryContext(
                bundleId: bundleId,
                pid: pid,
                windowTitle: windowTitle
            )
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
            isIdle: isIdle && !isCall,
            frontmostCoversScreen: inspection.coversScreen,
            frontmostBundleID: bundleId
        )
    }
}

private struct CollectedSensorSample: Sendable {
    let timestamp: Date
    let category: DesktopActivityCategory
    let appName: String
    let domain: String?
    let isCall: Bool
    let isIdle: Bool
    let frontmostCoversScreen: Bool
    let frontmostBundleID: String?

    func asActivitySample(isLockIn: Bool = false) -> ActivitySample {
        ActivitySample(
            timestamp: timestamp,
            category: category,
            appName: appName,
            domain: domain,
            isCall: isCall,
            isIdle: isIdle,
            isLockIn: isLockIn
        )
    }
}
