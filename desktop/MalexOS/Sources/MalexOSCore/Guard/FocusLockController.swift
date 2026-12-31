import Foundation

public enum LockUnlockDecision: Equatable, Sendable {
    case none
    case autoResume
    case notifyResume
}

@MainActor
public final class FocusLockController: FocusLockControlling {
    private let autoPauseProvider: () -> Bool
    private let autoResumeProvider: () -> Bool
    private let hasCredentialsProvider: () -> Bool
    private let onPauseFocus: () async -> Bool
    private let onResumeFocus: () async -> Bool
    private let notifications: NotificationCenterClient
    private let nowProvider: () -> Date

    private var screenIsLocked = false
    private var pendingLockPause = false
    private var pauseInFlight = false
    private var pausedByLockAt: Date?
    private var pausedSessionId: String?
    private var latestStatus: DesktopStatus?

    public init(
        autoPauseProvider: @escaping () -> Bool = { true },
        autoResumeProvider: @escaping () -> Bool = { false },
        hasCredentialsProvider: @escaping () -> Bool = { false },
        onPauseFocus: @escaping () async -> Bool = { false },
        onResumeFocus: @escaping () async -> Bool = { false },
        notifications: NotificationCenterClient = .shared,
        nowProvider: @escaping () -> Date = { Date() }
    ) {
        self.autoPauseProvider = autoPauseProvider
        self.autoResumeProvider = autoResumeProvider
        self.hasCredentialsProvider = hasCredentialsProvider
        self.onPauseFocus = onPauseFocus
        self.onResumeFocus = onResumeFocus
        self.notifications = notifications
        self.nowProvider = nowProvider
    }

    public func handleLocked(status: DesktopStatus?) {
        screenIsLocked = true
        if let status {
            latestStatus = status
        }
        if autoPauseProvider() && hasCredentialsProvider() {
            pendingLockPause = true
        }
        attemptLockPause(status: status ?? latestStatus)
    }

    public func handleUnlocked(status: DesktopStatus?) {
        screenIsLocked = false
        pendingLockPause = false
        if let status {
            latestStatus = status
        }
        let resolved = status ?? latestStatus
        if resolved?.focus.active?.pausedAt == nil, pausedByLockAt != nil {
            clearLockPauseState()
            return
        }

        let decision = Self.evaluateUnlock(
            pausedByLockAt: pausedByLockAt,
            now: nowProvider(),
            autoResumeEnabled: autoResumeProvider()
        )
        switch decision {
        case .none:
            if pausedByLockAt != nil {
                clearLockPauseState()
            }
        case .autoResume:
            Task { @MainActor in
                let resumed = await self.onResumeFocus()
                if !resumed {
                    // Keep lock ownership and fall back to manual resume notification.
                    self.postResumeNotification()
                    return
                }
                if self.screenIsLocked {
                    // Mac locked again while resume was in flight: re-pause and preserve ownership.
                    self.pendingLockPause = true
                    self.attemptLockPause(status: self.latestStatus)
                    return
                }
                self.clearLockPauseState()
            }
        case .notifyResume:
            postResumeNotification()
        }
    }

    public func handleStatus(_ status: DesktopStatus) {
        latestStatus = status

        if pendingLockPause, screenIsLocked {
            if !autoPauseProvider() {
                pendingLockPause = false
            } else {
                attemptLockPause(status: status)
            }
        }

        let active = status.focus.active

        if pausedByLockAt != nil {
            if active == nil {
                clearLockPauseState()
                return
            }
            if let pausedSessionId, active?.id != pausedSessionId {
                clearLockPauseState()
                return
            }
            // Only treat an unpaused snapshot as a manual resume once the Mac is unlocked.
            if !screenIsLocked && active?.pausedAt == nil {
                clearLockPauseState()
                return
            }
        }

        if pendingLockPause, active?.pausedAt != nil {
            pendingLockPause = false
        }
    }

    nonisolated public static func evaluateLock(
        status: DesktopStatus?,
        autoPauseEnabled: Bool,
        hasCredentials: Bool
    ) -> Bool {
        autoPauseEnabled
            && hasCredentials
            && status?.focus.active != nil
            && status?.focus.active?.pausedAt == nil
    }

    nonisolated public static func evaluateUnlock(
        pausedByLockAt: Date?,
        now: Date,
        autoResumeEnabled: Bool
    ) -> LockUnlockDecision {
        guard let pausedByLockAt else { return .none }
        let elapsed = now.timeIntervalSince(pausedByLockAt)
        guard elapsed <= 3600 else { return .none }
        return autoResumeEnabled ? .autoResume : .notifyResume
    }

    private func attemptLockPause(status: DesktopStatus?) {
        guard screenIsLocked else { return }
        guard Self.evaluateLock(
            status: status,
            autoPauseEnabled: autoPauseProvider(),
            hasCredentials: hasCredentialsProvider()
        ) else {
            return
        }
        guard !pauseInFlight else { return }

        pendingLockPause = true
        pauseInFlight = true
        let sessionId = status?.focus.active?.id
        Task { @MainActor in
            let succeeded = await self.onPauseFocus()
            self.pauseInFlight = false
            guard succeeded else { return }

            self.pausedByLockAt = self.nowProvider()
            self.pausedSessionId = sessionId
            self.pendingLockPause = false

            if !self.screenIsLocked {
                self.handleUnlocked(status: self.latestStatus)
            }
        }
    }

    private func postResumeNotification() {
        notifications.post(
            title: "MalexOS",
            body: "Focus paused while Mac was locked — click to resume",
            identifier: "malexos.lockResume",
            categoryIdentifier: NotificationActionID.categoryLockResume
        )
    }

    private func clearLockPauseState() {
        pendingLockPause = false
        pausedByLockAt = nil
        pausedSessionId = nil
    }
}
