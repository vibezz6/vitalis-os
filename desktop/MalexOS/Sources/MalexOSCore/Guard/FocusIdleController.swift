import Foundation

public enum FocusIdleDecision: Equatable, Sendable {
    case none
    case pause
    case notifyResume
}

/// Auto-pauses an active Focus session after the user's idle threshold,
/// then offers the existing Resume Focus notification when they return.
@MainActor
public final class FocusIdleController {
    nonisolated public static let resumeWindowSec: TimeInterval = 3600

    private let autoPauseProvider: () -> Bool
    private let hasCredentialsProvider: () -> Bool
    private let onPauseFocus: () async -> Bool
    private let onNotifyResume: () -> Void
    private let nowProvider: () -> Date

    private var pauseInFlight = false
    private var pausedByIdle = false
    private var pausedByIdleAt: Date?
    private var pausedSessionId: String?
    private var latestStatus: DesktopStatus?
    private var notifiedReturn = false

    public var isPausedByIdle: Bool { pausedByIdle }

    public init(
        autoPauseProvider: @escaping () -> Bool = { true },
        hasCredentialsProvider: @escaping () -> Bool = { false },
        onPauseFocus: @escaping () async -> Bool = { false },
        onNotifyResume: @escaping () -> Void = {
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "Paused Focus while away",
                identifier: "malexos.idleResume",
                categoryIdentifier: NotificationActionID.categoryLockResume
            )
        },
        nowProvider: @escaping () -> Date = { Date() }
    ) {
        self.autoPauseProvider = autoPauseProvider
        self.hasCredentialsProvider = hasCredentialsProvider
        self.onPauseFocus = onPauseFocus
        self.onNotifyResume = onNotifyResume
        self.nowProvider = nowProvider
    }

    public func handleSample(_ sample: LiveSampleSnapshot, status: DesktopStatus?) {
        if let status {
            latestStatus = status
        }
        let resolved = status ?? latestStatus
        reconcile(with: resolved)

        if sample.isIdle, !sample.isCall {
            attemptIdlePause(sample: sample, status: resolved)
            return
        }

        if !sample.isIdle, !sample.isCall {
            handleReturn(status: resolved)
        }
    }

    public func handleStatus(_ status: DesktopStatus) {
        latestStatus = status
        reconcile(with: status)
    }

    nonisolated public static func evaluatePause(
        status: DesktopStatus?,
        sample: LiveSampleSnapshot,
        autoPauseEnabled: Bool,
        hasCredentials: Bool
    ) -> Bool {
        autoPauseEnabled
            && hasCredentials
            && sample.isIdle
            && !sample.isCall
            && status?.focus.active != nil
            && status?.focus.active?.pausedAt == nil
    }

    nonisolated public static func evaluateReturn(
        pausedByIdleAt: Date?,
        now: Date,
        isIdle: Bool
    ) -> FocusIdleDecision {
        guard let pausedByIdleAt, !isIdle else { return .none }
        let elapsed = now.timeIntervalSince(pausedByIdleAt)
        guard elapsed <= resumeWindowSec else { return .none }
        return .notifyResume
    }

    private func attemptIdlePause(sample: LiveSampleSnapshot, status: DesktopStatus?) {
        guard Self.evaluatePause(
            status: status,
            sample: sample,
            autoPauseEnabled: autoPauseProvider(),
            hasCredentials: hasCredentialsProvider()
        ) else {
            return
        }
        guard !pauseInFlight, !pausedByIdle else { return }

        pauseInFlight = true
        let sessionId = status?.focus.active?.id
        Task { @MainActor in
            let succeeded = await self.onPauseFocus()
            self.pauseInFlight = false
            guard succeeded else { return }
            self.pausedByIdle = true
            self.pausedByIdleAt = self.nowProvider()
            self.pausedSessionId = sessionId
            self.notifiedReturn = false
        }
    }

    private func handleReturn(status: DesktopStatus?) {
        guard pausedByIdle else { return }
        if status?.focus.active?.pausedAt == nil {
            clearIdlePauseState()
            return
        }
        let decision = Self.evaluateReturn(
            pausedByIdleAt: pausedByIdleAt,
            now: nowProvider(),
            isIdle: false
        )
        switch decision {
        case .notifyResume:
            if !notifiedReturn {
                notifiedReturn = true
                onNotifyResume()
            }
        case .none, .pause:
            if let pausedByIdleAt, nowProvider().timeIntervalSince(pausedByIdleAt) > Self.resumeWindowSec {
                clearIdlePauseState()
            }
        }
    }

    private func reconcile(with status: DesktopStatus?) {
        guard pausedByIdle else { return }
        let active = status?.focus.active
        if active == nil {
            clearIdlePauseState()
            return
        }
        if let pausedSessionId, active?.id != pausedSessionId {
            clearIdlePauseState()
            return
        }
        if active?.pausedAt == nil {
            clearIdlePauseState()
        }
    }

    private func clearIdlePauseState() {
        pausedByIdle = false
        pausedByIdleAt = nil
        pausedSessionId = nil
        notifiedReturn = false
    }
}
