import AppKit
import Foundation

/// Remembers the last non-MalexOS app so Snap can target it after the menu bar activates.
@MainActor
public final class FrontmostAppTracker {
    public private(set) var lastExternalAppPID: pid_t?

    private let selfPID: pid_t
    private var observer: NSObjectProtocol?

    public init(selfPID: pid_t = ProcessInfo.processInfo.processIdentifier) {
        self.selfPID = selfPID
    }

    public func start() {
        stop()
        seedFromFrontmost()
        observer = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard let self else { return }
            let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            MainActor.assumeIsolated {
                self.handleActivation(app)
            }
        }
    }

    public func stop() {
        if let observer {
            NSWorkspace.shared.notificationCenter.removeObserver(observer)
            self.observer = nil
        }
    }

    /// MalexOS activations never overwrite the last external PID.
    nonisolated public static func nextExternalPID(
        activatedPID: pid_t,
        selfPID: pid_t,
        previous: pid_t?
    ) -> pid_t? {
        if activatedPID == selfPID {
            return previous
        }
        return activatedPID
    }

    public func resolvedCapturePID(explicit: pid_t?) -> pid_t? {
        if let explicit, isLiveNonSelf(explicit) {
            return explicit
        }
        if let lastExternalAppPID, isLiveNonSelf(lastExternalAppPID) {
            return lastExternalAppPID
        }
        return nil
    }

    private func seedFromFrontmost() {
        guard let app = NSWorkspace.shared.frontmostApplication, !app.isTerminated else { return }
        lastExternalAppPID = Self.nextExternalPID(
            activatedPID: app.processIdentifier,
            selfPID: selfPID,
            previous: lastExternalAppPID
        )
        if let lastExternalAppPID, !isLiveNonSelf(lastExternalAppPID) {
            self.lastExternalAppPID = nil
        }
    }

    private func handleActivation(_ app: NSRunningApplication?) {
        guard let app, !app.isTerminated else { return }
        lastExternalAppPID = Self.nextExternalPID(
            activatedPID: app.processIdentifier,
            selfPID: selfPID,
            previous: lastExternalAppPID
        )
    }

    private func isLiveNonSelf(_ pid: pid_t) -> Bool {
        guard pid != selfPID else { return false }
        guard let app = NSRunningApplication(processIdentifier: pid) else { return false }
        return !app.isTerminated
    }
}
