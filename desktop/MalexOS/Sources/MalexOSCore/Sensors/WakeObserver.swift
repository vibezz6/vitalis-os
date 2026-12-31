import AppKit
import Foundation

public final class WakeObserver {
    private let onSleep: () -> Void
    private let onWake: () -> Void
    private var observers: [NSObjectProtocol] = []
    private var lastWakeAt: Date?
    private let wakeDebounce: TimeInterval = 2

    public init(
        onSleep: @escaping () -> Void,
        onWake: @escaping () -> Void
    ) {
        self.onSleep = onSleep
        self.onWake = onWake
    }

    public func start() {
        stop()
        let center = NSWorkspace.shared.notificationCenter
        observers.append(center.addObserver(
            forName: NSWorkspace.willSleepNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.onSleep()
        })
        observers.append(center.addObserver(
            forName: NSWorkspace.didWakeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleWake()
        })
        observers.append(center.addObserver(
            forName: NSWorkspace.screensDidWakeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleWake()
        })
    }

    public func stop() {
        let center = NSWorkspace.shared.notificationCenter
        for observer in observers {
            center.removeObserver(observer)
        }
        observers.removeAll()
    }

    deinit {
        stop()
    }

    private func handleWake() {
        let now = Date()
        if let lastWakeAt, now.timeIntervalSince(lastWakeAt) < wakeDebounce {
            return
        }
        lastWakeAt = now
        onWake()
    }
}
