import AppKit
import CoreGraphics
import Foundation

@MainActor
public final class ScreenLockObserver: ScreenLockObserving {
    public private(set) var isLocked: Bool = false
    public var isPollingTimerActive: Bool { pollTimer != nil }

    private let onLocked: () -> Void
    private let onUnlocked: () -> Void
    private var observers: [NSObjectProtocol] = []
    private var workspaceObservers: [NSObjectProtocol] = []
    private var pollTimer: Timer?
    private var screensAsleep: Bool = false
    private var lastTransitionAt: Date?
    private var lastTransitionLocked: Bool?
    private let debounceInterval: TimeInterval = 1.0
    private let pollInterval: TimeInterval = 60.0

    public init(onLocked: @escaping () -> Void = {}, onUnlocked: @escaping () -> Void = {}) {
        self.onLocked = onLocked
        self.onUnlocked = onUnlocked
    }

    public func start() {
        stop()
        screensAsleep = false
        let center = DistributedNotificationCenter.default()
        observers.append(center.addObserver(
            forName: Notification.Name("com.apple.screenIsLocked"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.apply(locked: true)
            }
        })
        observers.append(center.addObserver(
            forName: Notification.Name("com.apple.screenIsUnlocked"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.apply(locked: false)
            }
        })
        let wsCenter = NSWorkspace.shared.notificationCenter
        workspaceObservers.append(wsCenter.addObserver(
            forName: NSWorkspace.screensDidSleepNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.handleScreensDidSleep()
            }
        })
        workspaceObservers.append(wsCenter.addObserver(
            forName: NSWorkspace.screensDidWakeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.handleScreensDidWake()
            }
        })
        startPollTimer()
        pollSessionLockState()
    }

    public func stop() {
        let center = DistributedNotificationCenter.default()
        for observer in observers {
            center.removeObserver(observer)
        }
        observers.removeAll()
        let wsCenter = NSWorkspace.shared.notificationCenter
        for observer in workspaceObservers {
            wsCenter.removeObserver(observer)
        }
        workspaceObservers.removeAll()
        stopPollTimer()
    }

    deinit {
        let center = DistributedNotificationCenter.default()
        for observer in observers {
            center.removeObserver(observer)
        }
        let wsCenter = NSWorkspace.shared.notificationCenter
        for observer in workspaceObservers {
            wsCenter.removeObserver(observer)
        }
        pollTimer?.invalidate()
    }

    public func handleScreensDidSleep() {
        screensAsleep = true
        stopPollTimer()
    }

    public func handleScreensDidWake() {
        screensAsleep = false
        if !observers.isEmpty {
            startPollTimer()
        }
        pollSessionLockState()
    }

    private func startPollTimer() {
        guard !screensAsleep, pollTimer == nil else { return }
        let timer = Timer(timeInterval: pollInterval, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.pollSessionLockState()
            }
        }
        timer.tolerance = 10.0
        RunLoop.main.add(timer, forMode: .common)
        pollTimer = timer
    }

    private func stopPollTimer() {
        pollTimer?.invalidate()
        pollTimer = nil
    }

    private func pollSessionLockState() {
        guard let locked = Self.sessionScreenIsLocked() else { return }
        apply(locked: locked)
    }

    private func apply(locked: Bool) {
        guard locked != isLocked else { return }
        let now = Date()
        if let lastTransitionAt,
           lastTransitionLocked == locked,
           now.timeIntervalSince(lastTransitionAt) < debounceInterval {
            return
        }
        isLocked = locked
        lastTransitionAt = now
        lastTransitionLocked = locked
        if locked {
            onLocked()
        } else {
            onUnlocked()
        }
    }

    /// Reads the CoreGraphics session dictionary. `nil` means the snapshot was unavailable.
    nonisolated public static func sessionScreenIsLocked() -> Bool? {
        guard let dictionary = CGSessionCopyCurrentDictionary() as NSDictionary? else {
            return nil
        }
        let key = "CGSSessionScreenIsLocked"
        if let flag = dictionary[key] as? Bool {
            return flag
        }
        if let number = dictionary[key] as? NSNumber {
            return number.boolValue
        }
        return false
    }
}
