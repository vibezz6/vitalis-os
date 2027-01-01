import Foundation

@MainActor
public final class StatusPoller {
    public var latestStatus: DesktopStatus?
    public private(set) var currentInterval: TimeInterval = 30
    public private(set) var currentTolerance: TimeInterval = 5
    public private(set) var isStale = false
    public private(set) var cachedAt: Date?

    private let api: DesktopAPIClienting
    private let cache: StatusCacheStore
    private let nowProvider: @Sendable () -> Date
    private let onStatus: (DesktopStatus) -> Void
    private let onOffline: (String?) -> Void
    private let onCachedStatus: (DesktopStatus, Date) -> Void

    private var timer: Timer?
    private var pollTask: Task<Void, Never>?
    private var isRunning = false
    private var isPolling = false
    private var pollQueued = false
    private var generation: UInt64 = 0
    private var isWindowVisible = true
    private var isScreenLocked = false
    private var isSleepModeActive = false
    private var powerObserver: NSObjectProtocol?

    public init(
        api: DesktopAPIClienting,
        cache: StatusCacheStore = StatusCacheStore(),
        nowProvider: @escaping @Sendable () -> Date = { Date() },
        onStatus: @escaping (DesktopStatus) -> Void = { _ in },
        onOffline: @escaping (String?) -> Void = { _ in },
        onCachedStatus: @escaping (DesktopStatus, Date) -> Void = { _, _ in }
    ) {
        self.api = api
        self.cache = cache
        self.nowProvider = nowProvider
        self.onStatus = onStatus
        self.onOffline = onOffline
        self.onCachedStatus = onCachedStatus
        recomputeCadence()
    }

    public func start() {
        isRunning = true
        observePowerState()
        loadCachedStatusIfPaired()
        pollNow()
        scheduleTimer()
    }

    public func stop() {
        isRunning = false
        timer?.invalidate()
        timer = nil
        pollTask?.cancel()
        pollTask = nil
        isPolling = false
        pollQueued = false
        if let powerObserver {
            NotificationCenter.default.removeObserver(powerObserver)
            self.powerObserver = nil
        }
    }

    public func setWindowVisible(_ visible: Bool) {
        let changed = visible != isWindowVisible
        isWindowVisible = visible
        if changed {
            recomputeCadence()
            if isRunning {
                scheduleTimer()
            }
        }
        if visible, isRunning {
            pollIfStale(maxAge: 5)
        }
    }

    public func setScreenLocked(_ locked: Bool) {
        guard locked != isScreenLocked else { return }
        isScreenLocked = locked
        recomputeCadence()
        if isRunning {
            scheduleTimer()
        }
    }

    public func setSleepModeActive(_ active: Bool) {
        guard active != isSleepModeActive else { return }
        isSleepModeActive = active
        if active {
            timer?.invalidate()
            timer = nil
            pollTask?.cancel()
            pollTask = nil
            isPolling = false
            pollQueued = false
        } else if isRunning {
            recomputeCadence()
            scheduleTimer()
            pollNow()
        }
    }

    public func pollNow() {
        guard api.hasCredentials() else {
            onOffline("Sign in inside MalexOS to pair this Mac.")
            return
        }
        guard !isPolling else {
            pollQueued = true
            return
        }

        isPolling = true
        generation &+= 1
        let requestGeneration = generation
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            guard let self else { return }
            await ActivityScope.withUserInitiatedActivity(reason: "MalexOS status fetch") {
                do {
                    let status = try await self.api.fetchStatus()
                    guard !Task.isCancelled, self.generation == requestGeneration else {
                        self.completePollCycle()
                        return
                    }
                    self.latestStatus = status
                    self.isStale = false
                    self.cachedAt = Date()
                    self.cache.save(status, cachedAt: self.cachedAt ?? Date())
                    self.onStatus(status)
                    self.completePollCycle()
                } catch is CancellationError {
                    self.completePollCycle()
                } catch {
                    let shouldHandle = !Task.isCancelled && self.generation == requestGeneration
                    if shouldHandle {
                        self.handleOffline(error.localizedDescription)
                    }
                    self.completePollCycle()
                }
            }
        }
    }

    public func pollIfStale(maxAge: TimeInterval = 5) {
        // Passive stale-checks (didBecomeActive + setWindowVisible) must not
        // queue a trailing poll while a fetch is already in flight. Explicit
        // pollNow() still sets pollQueued for mutations, unlocks, and actions.
        if isPolling {
            return
        }
        if let cachedAt, Date().timeIntervalSince(cachedAt) < maxAge {
            return
        }
        pollNow()
    }

    /// Apply a status payload returned by a quick action so `latestStatus`
    /// stays current without waiting for the next poll.
    /// Callers (AppDelegate) fan the same payload out to HUD, hologram, and circadian guard.
    public func applyExternalStatus(_ status: DesktopStatus) {
        generation &+= 1
        latestStatus = status
        isStale = false
        cachedAt = Date()
        cache.save(status, cachedAt: cachedAt ?? Date())
    }

    public func clearCachedStatus() {
        latestStatus = nil
        isStale = false
        cachedAt = nil
        cache.clear()
    }

    nonisolated public static func adaptiveCadence(
        windowVisible: Bool,
        screenLocked: Bool,
        lowPowerMode: Bool
    ) -> (interval: TimeInterval, tolerance: TimeInterval) {
        if screenLocked || lowPowerMode {
            return (120, 20)
        }
        if windowVisible {
            return (30, 5)
        }
        return (90, 15)
    }

    private func completePollCycle() {
        isPolling = false
        guard pollQueued else { return }
        pollQueued = false
        pollNow()
    }

    private func loadCachedStatusIfPaired() {
        guard api.hasCredentials() else { return }
        guard let cached = cache.loadIfCurrentDay(now: nowProvider()) else {
            latestStatus = nil
            cachedAt = nil
            return
        }
        latestStatus = cached.status
        cachedAt = cached.cachedAt
        isStale = true
        onCachedStatus(cached.status, cached.cachedAt)
    }

    private func handleOffline(_ lastError: String?) {
        let now = nowProvider()
        if let latest = latestStatus, !StatusCacheStore.isFreshForCurrentDay(status: latest, now: now) {
            latestStatus = nil
            cachedAt = nil
            isStale = false
        } else if latestStatus == nil, let cached = cache.loadIfCurrentDay(now: now) {
            latestStatus = cached.status
            cachedAt = cached.cachedAt
            isStale = true
        } else if latestStatus != nil {
            isStale = true
        }
        onOffline(lastError)
    }

    private func recomputeCadence() {
        let cadence = Self.adaptiveCadence(
            windowVisible: isWindowVisible,
            screenLocked: isScreenLocked,
            lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled
        )
        currentInterval = cadence.interval
        currentTolerance = cadence.tolerance
    }

    private func scheduleTimer() {
        timer?.invalidate()
        recomputeCadence()
        let timer = Timer(timeInterval: currentInterval, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isRunning else { return }
                self.pollNow()
            }
        }
        timer.tolerance = currentTolerance
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private func observePowerState() {
        guard powerObserver == nil else { return }
        powerObserver = NotificationCenter.default.addObserver(
            forName: .NSProcessInfoPowerStateDidChange,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.recomputeCadence()
                if self?.isRunning == true {
                    self?.scheduleTimer()
                }
            }
        }
    }
}
