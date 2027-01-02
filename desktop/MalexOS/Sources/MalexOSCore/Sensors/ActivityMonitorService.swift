import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

@MainActor
public final class ActivityMonitorService: TrackingControlling {
    public var isPaused: Bool = false

    public private(set) var latestSample: LiveSampleSnapshot?
    public private(set) var lastFrontmostCoversScreen = false
    public private(set) var lastFrontmostBundleID: String?
    public private(set) var currentSampleIntervalSec: Int = 5
    public private(set) var sensorModeLabel: String = "5s precision"

    private let deviceIdProvider: () -> String
    private let idleThresholdProvider: () -> Int
    private let customRulesProvider: () -> [CustomCategoryRule]
    private let onSample: (LiveSampleSnapshot) -> Void
    private let onMorningWake: () -> Void
    public var onUploaded: ((Int) -> Void)? {
        get { uploader.onUploaded }
        set { uploader.onUploaded = newValue }
    }

    private let aggregator = ActivitySpanAggregator()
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

    // Event-driven AXObserver for frontmost window/title changes (zero polling overhead).
    private var axObserver: AXObserver?
    private var axObservedPID: pid_t = 0
    private var axObservedElement: AXUIElement?
    private var lastAXNotificationTickAt: Date?

    // Local-only sensor state (never leaves RAM).
    private var previousHIDSnapshot: HIDModalitySnapshot?
    private var passiveMediaStartedAt: Date?
    private var lastDeepWorkCompanionAt: Date?
    private var recentYouTubeTitles: [(title: String, seenAt: Date)] = []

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
        if shouldSampleNow {
            bindFrontmostAXObserver()
            startTimer()
            flushUploader(force: true)
        }
    }

    public func stop() {
        isRunning = false
        stopTimer()
        unbindAXObserver()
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
            bindFrontmostAXObserver()
            if timer == nil { startTimer() }
        } else {
            unbindAXObserver()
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
            bindFrontmostAXObserver()
            if timer == nil { startTimer() }
        } else {
            let closed = aggregator.flush(at: Date())
            queue.enqueue(closed)
            flushUploader(force: true)
            unbindAXObserver()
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
            unbindAXObserver()
            stopTimer()
        } else if shouldSampleNow {
            bindFrontmostAXObserver()
            startTimer()
        }
        refreshCadenceLabels()
    }

    /// Distinct from user-facing `isPaused`. Lock flushes the open span cleanly and stops sampling.
    public func setScreenLocked(_ locked: Bool) {
        guard locked != isScreenLocked else { return }
        isScreenLocked = locked
        if locked {
            let closed = aggregator.flush(at: Date())
            queue.enqueue(closed)
            flushUploader(force: true)
            unbindAXObserver()
            stopTimer()
        } else if shouldSampleNow {
            previousHIDSnapshot = nil
            passiveMediaStartedAt = nil
            bindFrontmostAXObserver()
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
        let now = Date()
        let idleThreshold = idleThresholdProvider()
        let customRules = customRulesProvider()
        let frontmost = NSWorkspace.shared.frontmostApplication
        let appName = frontmost?.localizedName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let bundleId = frontmost?.bundleIdentifier
        let pid = frontmost?.processIdentifier ?? 0
        let hidSnapshot = IdleMonitor.modalitySnapshot(now: now)
        let hidDelta = HIDModalityDelta.between(previous: previousHIDSnapshot, current: hidSnapshot)
        previousHIDSnapshot = hidSnapshot

        if hidDelta.hasDeliberateInput {
            passiveMediaStartedAt = nil
        }

        let passiveContinuousSec: TimeInterval = passiveMediaStartedAt.map { now.timeIntervalSince($0) } ?? 0
        let recentDeepWorkCompanion = lastDeepWorkCompanionAt.map { now.timeIntervalSince($0) <= 600 } ?? false
        let recentYTHops = countRecentYouTubeHops(now: now)
        let screenLocked = isScreenLocked

        sensorQueue.async { [weak self] in
            let collected = Self.collectSample(
                now: now,
                appName: appName,
                bundleId: bundleId,
                pid: pid,
                hidSnapshot: hidSnapshot,
                hidDelta: hidDelta,
                idleThreshold: idleThreshold,
                customRules: customRules,
                isScreenLocked: screenLocked,
                passiveMediaContinuousSec: passiveContinuousSec,
                recentDeepWorkCompanion: recentDeepWorkCompanion,
                rapidVideoHops: recentYTHops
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

        if collected.engagementMode == .passiveMedia {
            if passiveMediaStartedAt == nil {
                passiveMediaStartedAt = collected.timestamp
            }
        } else {
            passiveMediaStartedAt = nil
        }

        if collected.category == .deepWork && collected.domain != "youtube.com" {
            lastDeepWorkCompanionAt = collected.timestamp
        }

        if collected.domain == "youtube.com", let ytTitle = collected.localYouTubeTitle {
            recordYouTubeTitle(ytTitle, at: collected.timestamp)
        }

        let precisionSample = collected.asPrecisionSample(isLockIn: isLockInActive)
        let closed = aggregator.ingest(precisionSample)
        if !closed.isEmpty {
            queue.enqueue(closed)
            flushUploader(force: false)
        }
        let snapshot = aggregator.snapshot(from: precisionSample)
        latestSample = snapshot
        onSample(snapshot)
        refreshCadenceLabels()
    }

    private func recordYouTubeTitle(_ title: String, at now: Date) {
        let cutoff = now.addingTimeInterval(-300)
        recentYouTubeTitles.removeAll { $0.seenAt < cutoff }
        if recentYouTubeTitles.last?.title != title {
            recentYouTubeTitles.append((title: title, seenAt: now))
        }
    }

    private func countRecentYouTubeHops(now: Date) -> Int {
        let cutoff = now.addingTimeInterval(-300)
        let valid = recentYouTubeTitles.filter { $0.seenAt >= cutoff }
        return Set(valid.map(\.title)).count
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
        previousHIDSnapshot = nil
        passiveMediaStartedAt = nil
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

    // MARK: - Event-Driven AXObserver (Push Window & Tab Title Changes)

    private func bindFrontmostAXObserver() {
        guard shouldSampleNow, AXIsProcessTrusted() else {
            unbindAXObserver()
            return
        }
        guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier, pid > 0 else {
            unbindAXObserver()
            return
        }
        if pid == axObservedPID, axObserver != nil {
            return
        }

        unbindAXObserver()

        var observer: AXObserver?
        let callback: AXObserverCallback = { _, _, _, refcon in
            guard let refcon else { return }
            let service = Unmanaged<ActivityMonitorService>.fromOpaque(refcon).takeUnretainedValue()
            Task { @MainActor in
                service.handleAXWindowChange()
            }
        }
        guard AXObserverCreate(pid, callback, &observer) == .success, let observer else {
            return
        }

        let appElement = AXUIElementCreateApplication(pid)
        let refcon = Unmanaged.passUnretained(self).toOpaque()
        _ = AXObserverAddNotification(observer, appElement, kAXFocusedWindowChangedNotification as CFString, refcon)
        _ = AXObserverAddNotification(observer, appElement, kAXTitleChangedNotification as CFString, refcon)
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)

        axObserver = observer
        axObservedPID = pid
        axObservedElement = appElement
    }

    private func unbindAXObserver() {
        if let observer = axObserver {
            if let appElement = axObservedElement {
                _ = AXObserverRemoveNotification(observer, appElement, kAXFocusedWindowChangedNotification as CFString)
                _ = AXObserverRemoveNotification(observer, appElement, kAXTitleChangedNotification as CFString)
            }
            CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        }
        axObserver = nil
        axObservedPID = 0
        axObservedElement = nil
    }

    private func handleAXWindowChange() {
        guard shouldSampleNow else { return }
        BrowserDomainReader.invalidateTelemetryCache()
        TerminalProjectDetector.invalidateCache()
        let now = Date()
        if let last = lastAXNotificationTickAt, now.timeIntervalSince(last) < 1.2 {
            return
        }
        lastAXNotificationTickAt = now
        tick()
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
        TerminalProjectDetector.invalidateCache()
        lastSampleWasIdle = false
        refreshCadenceLabels()
        guard shouldSampleNow else { return }
        bindFrontmostAXObserver()
        let now = Date()
        if timer == nil || (currentSampleIntervalSec != 5 && !ProcessInfo.processInfo.isLowPowerModeEnabled) {
            lastActivationTickAt = now
            startTimer()
            return
        }
        // Coalesce rapid Cmd+Tab bursts instead of destroying/rebuilding the repeating Timer every switch.
        if let last = lastActivationTickAt, now.timeIntervalSince(last) < 1.0 {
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
                if self?.shouldSampleNow == true {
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
        now: Date,
        appName: String?,
        bundleId: String?,
        pid: pid_t,
        hidSnapshot: HIDModalitySnapshot,
        hidDelta: HIDModalityDelta,
        idleThreshold: Int,
        customRules: [CustomCategoryRule],
        isScreenLocked: Bool,
        passiveMediaContinuousSec: TimeInterval,
        recentDeepWorkCompanion: Bool,
        rapidVideoHops: Int
    ) -> CollectedSensorSample {
        let resolvedAppName = (appName?.isEmpty == false) ? appName! : "Unknown"
        let inspection = PresentationGuard.inspectFrontmostWindows(pid: pid)
        var windowTitle = inspection.title
        var projectLabel: String?

        let mediaAndCall = CallDetector.currentMediaAndCallSnapshot(
            frontmostPID: pid,
            frontmostBundleID: bundleId,
            frontmostCoversScreen: inspection.coversScreen,
            now: now
        )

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
        } else {
            // Native document & terminal project attribution (returns ONLY sanitized basename; zero raw paths uploaded).
            let nativeContext = NativeDocumentReader.inspectFrontmostWindow(pid: pid, appName: resolvedAppName)
            if (windowTitle?.isEmpty ?? true), let axTitle = nativeContext.windowTitle, !axTitle.isEmpty {
                windowTitle = axTitle
            }
            if TerminalProjectDetector.isTerminalApp(bundleId: bundleId, appName: resolvedAppName) {
                projectLabel = TerminalProjectDetector.detectProject(pid: pid, windowTitle: windowTitle)
                    ?? nativeContext.projectLabel
            } else {
                projectLabel = nativeContext.projectLabel
            }
        }

        let redacted = browserPrivate || PrivacyBlacklist.isRedacted(
            appName: resolvedAppName,
            bundleId: bundleId,
            windowTitle: windowTitle,
            domain: rawURL ?? storedDomain
        )

        let engagement = EngagementClassifier.classify(
            now: now,
            snapshot: hidSnapshot,
            delta: hidDelta,
            appName: resolvedAppName,
            domain: classifyDomain,
            baseIdleThresholdSec: idleThreshold,
            isScreenLocked: isScreenLocked,
            isCallActive: mediaAndCall.isCallActive,
            isPassiveMediaActive: mediaAndCall.isPassiveMediaLikely,
            passiveMediaContinuousSec: passiveMediaContinuousSec
        )

        let category = ActivityClassifier.classifyWithContext(
            appName: resolvedAppName,
            bundleId: bundleId,
            domain: classifyDomain,
            windowTitle: redacted ? nil : windowTitle,
            rawURL: redacted ? nil : rawURL,
            isCall: mediaAndCall.isCallActive,
            isIdle: engagement.isIdle,
            isPrivate: redacted,
            customRules: customRules,
            recentDeepWorkCompanion: recentDeepWorkCompanion,
            rapidVideoHops: rapidVideoHops
        )

        let emitPrivate = redacted || category == .private
        let isTier0 = ActivityClassifier.isTier0OSUtility(appName: resolvedAppName, bundleId: bundleId)
        let localYTTitle = (!emitPrivate && storedDomain == "youtube.com")
            ? ActivityClassifier.stripUnreadPrefix(windowTitle)
            : nil

        return CollectedSensorSample(
            timestamp: now,
            category: category,
            appName: emitPrivate ? "Private" : resolvedAppName,
            bundleId: emitPrivate ? nil : bundleId,
            domain: emitPrivate ? nil : storedDomain,
            projectLabel: emitPrivate ? nil : projectLabel,
            engagementMode: engagement.mode,
            inputCadenceScore: emitPrivate ? 0 : engagement.inputCadenceScore,
            isCall: mediaAndCall.isCallActive,
            isIdle: engagement.isIdle && !mediaAndCall.isCallActive,
            isTier0Utility: isTier0,
            lastRealActivityAt: engagement.lastRealActivityAt,
            frontmostCoversScreen: inspection.coversScreen,
            frontmostBundleID: bundleId,
            localYouTubeTitle: localYTTitle
        )
    }
}

private struct CollectedSensorSample: Sendable {
    let timestamp: Date
    let category: DesktopActivityCategory
    let appName: String
    let bundleId: String?
    let domain: String?
    let projectLabel: String?
    let engagementMode: EngagementMode
    let inputCadenceScore: Int
    let isCall: Bool
    let isIdle: Bool
    let isTier0Utility: Bool
    let lastRealActivityAt: Date
    let frontmostCoversScreen: Bool
    let frontmostBundleID: String?
    let localYouTubeTitle: String?

    func asPrecisionSample(isLockIn: Bool = false) -> PrecisionActivitySample {
        PrecisionActivitySample(
            timestamp: timestamp,
            category: category,
            appName: appName,
            bundleId: bundleId,
            domain: domain,
            projectLabel: projectLabel,
            engagementMode: engagementMode,
            inputCadenceScore: inputCadenceScore,
            isCall: isCall,
            isIdle: isIdle,
            isLockIn: isLockIn,
            isTier0Utility: isTier0Utility,
            lastRealActivityAt: lastRealActivityAt
        )
    }
}
