import Foundation

@MainActor
public final class StatusPoller {
    public var latestStatus: DesktopStatus?

    private let api: DesktopAPIClienting
    private let onStatus: (DesktopStatus) -> Void
    private let onOffline: (String?) -> Void
    private let interval: TimeInterval

    private var timer: Timer?
    private var pollTask: Task<Void, Never>?
    private var isRunning = false
    private var isPolling = false
    private var generation: UInt64 = 0

    public init(
        api: DesktopAPIClienting,
        onStatus: @escaping (DesktopStatus) -> Void = { _ in },
        onOffline: @escaping (String?) -> Void = { _ in }
    ) {
        self.api = api
        self.onStatus = onStatus
        self.onOffline = onOffline
        self.interval = 30
    }

    public func start() {
        isRunning = true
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
    }

    public func pollNow() {
        guard api.hasCredentials() else {
            onOffline("Sign in inside MalexOS to pair this Mac.")
            return
        }
        guard !isPolling else { return }

        isPolling = true
        generation &+= 1
        let requestGeneration = generation
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            guard let self else { return }
            do {
                let status = try await self.api.fetchStatus()
                guard !Task.isCancelled, self.generation == requestGeneration else {
                    self.isPolling = false
                    return
                }
                self.latestStatus = status
                self.isPolling = false
                self.onStatus(status)
            } catch is CancellationError {
                self.isPolling = false
            } catch {
                self.isPolling = false
                guard !Task.isCancelled, self.generation == requestGeneration else { return }
                self.onOffline(error.localizedDescription)
            }
        }
    }

    /// Apply a status payload returned by a quick action so `latestStatus`
    /// stays current without waiting for the next 30s poll.
    /// Callers (AppDelegate) fan the same payload out to HUD, hologram, and circadian guard.
    public func applyExternalStatus(_ status: DesktopStatus) {
        generation &+= 1
        latestStatus = status
    }

    private func scheduleTimer() {
        timer?.invalidate()
        let timer = Timer(timeInterval: interval, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.isRunning else { return }
                self.pollNow()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }
}
