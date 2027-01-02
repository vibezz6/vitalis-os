import Foundation

public struct LockInPreset: Codable, Equatable, Identifiable, Sendable {
    public var id: String { key }
    public let key: String
    public let label: String
    public let kind: String
    public let defaultMode: String
    public let defaultPlannedMin: Int?
    public let launchUrl: String?

    public init(
        key: String,
        label: String,
        kind: String = "study",
        defaultMode: String = "stopwatch",
        defaultPlannedMin: Int? = 50,
        launchUrl: String? = nil
    ) {
        self.key = key
        self.label = label
        self.kind = kind
        self.defaultMode = defaultMode
        self.defaultPlannedMin = defaultPlannedMin
        self.launchUrl = launchUrl
    }

    public static let defaults: [LockInPreset] = [
        LockInPreset(
            key: "malex-math",
            label: "Malex Math",
            kind: "study",
            defaultMode: "stopwatch",
            defaultPlannedMin: 50,
            launchUrl: "https://malex-app.vercel.app"
        ),
        LockInPreset(
            key: "khan-academy",
            label: "Khan Academy",
            kind: "study",
            defaultMode: "stopwatch",
            defaultPlannedMin: 45,
            launchUrl: "https://www.khanacademy.org"
        ),
        LockInPreset(
            key: "ged-prep",
            label: "GED Prep",
            kind: "study",
            defaultMode: "countdown",
            defaultPlannedMin: 50,
            launchUrl: nil
        ),
        LockInPreset(
            key: "coding",
            label: "Coding",
            kind: "building",
            defaultMode: "stopwatch",
            defaultPlannedMin: 60,
            launchUrl: nil
        ),
        LockInPreset(
            key: "reading",
            label: "Reading",
            kind: "reading",
            defaultMode: "countdown",
            defaultPlannedMin: 30,
            launchUrl: nil
        ),
    ]
}

public struct LockInAppSlice: Codable, Equatable, Sendable {
    public let app: String
    public let domain: String?
    public let sec: Int

    public init(app: String, domain: String?, sec: Int) {
        self.app = app
        self.domain = domain
        self.sec = sec
    }
}

public struct LockInIdlePrompt: Equatable, Sendable {
    public let idleStartedAt: Date
    public let awaySeconds: Int

    public init(idleStartedAt: Date, awaySeconds: Int) {
        self.idleStartedAt = idleStartedAt
        self.awaySeconds = awaySeconds
    }
}

public enum LockInPhase: Equatable, Sendable {
    case idle
    case running
    case paused
    case awaitingIdleDecision(LockInIdlePrompt)

    public var isActive: Bool {
        self != .idle
    }
}

public struct LockInActiveState: Equatable, Sendable {
    public let id: String
    public let presetKey: String?
    public let subject: String
    public let kind: String
    public let mode: String
    public let plannedMin: Int?
    public let taskId: String?
    public let goalId: String?
    public let sessionStartedAt: Date
    public var segmentStartedAt: Date
    public var accumulatedMs: Int
    public var trimmedIdleSec: Int
    public var idlePauses: Int
}

public struct LockInCompletionPayload: Equatable, Sendable {
    public let sessionId: String
    public let presetKey: String?
    public let subject: String
    public let kind: String
    public let mode: String
    public let plannedMin: Int?
    public let verifiedSec: Int
    public let durationMin: Int
    public let trimmedIdleSec: Int
    public let idlePauses: Int
    public let appBreakdown: [LockInAppSlice]
    public let focusRating: Int?
    public let notes: String?
}

/// Human-declared Lock-In engine with smart, low-CPU passive verification ONLY while locked in.
/// Never inflates session time when you walk away; lets you Trim or Keep idle time on return.
@MainActor
public final class LockInSessionEngine: ObservableObject {
    @Published public private(set) var phase: LockInPhase = .idle
    @Published public private(set) var active: LockInActiveState?
    @Published public private(set) var currentAppName: String?
    @Published public private(set) var isCurrentAppDistraction: Bool = false
    @Published public private(set) var parkingLotNotes: [String] = []

    private let idleThresholdProvider: () -> Int
    private let nowProvider: @Sendable () -> Date
    private var breakdownBuckets: [String: (app: String, domain: String?, sec: Int)] = [:]

    public var onSessionStarted: ((LockInActiveState) -> Void)?
    public var onIdlePausePrompt: ((LockInIdlePrompt) -> Void)?
    public var onSessionFinished: ((LockInCompletionPayload) -> Void)?

    public init(
        idleThresholdProvider: @escaping () -> Int = { 180 },
        nowProvider: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.idleThresholdProvider = idleThresholdProvider
        self.nowProvider = nowProvider
    }

    @discardableResult
    public func start(
        preset: LockInPreset? = nil,
        customSubject: String? = nil,
        kind: String? = nil,
        mode: String? = nil,
        plannedMin: Int? = nil,
        taskId: String? = nil,
        goalId: String? = nil,
        id: String = UUID().uuidString.lowercased()
    ) -> LockInActiveState {
        let now = nowProvider()
        let resolvedSubject = (customSubject?.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap { $0.isEmpty ? nil : $0 }
            ?? preset?.label
            ?? "Deep work"
        let resolvedMode = mode ?? preset?.defaultMode ?? "stopwatch"
        let resolvedPlanned = resolvedMode == "stopwatch" ? nil : (plannedMin ?? preset?.defaultPlannedMin ?? 50)
        let state = LockInActiveState(
            id: id,
            presetKey: preset?.key,
            subject: String(resolvedSubject.prefix(80)),
            kind: kind ?? preset?.kind ?? "study",
            mode: resolvedMode,
            plannedMin: resolvedPlanned,
            taskId: taskId,
            goalId: goalId,
            sessionStartedAt: now,
            segmentStartedAt: now,
            accumulatedMs: 0,
            trimmedIdleSec: 0,
            idlePauses: 0
        )
        breakdownBuckets.removeAll()
        parkingLotNotes.removeAll()
        currentAppName = nil
        isCurrentAppDistraction = false
        active = state
        phase = .running
        onSessionStarted?(state)
        return state
    }

    public func verifiedElapsedMs(at now: Date? = nil) -> Int {
        guard let active else { return 0 }
        let ts = now ?? nowProvider()
        switch phase {
        case .idle:
            return 0
        case .paused, .awaitingIdleDecision:
            return max(0, active.accumulatedMs)
        case .running:
            let extra = max(0, Int(ts.timeIntervalSince(active.segmentStartedAt) * 1000))
            return max(0, active.accumulatedMs + extra)
        }
    }

    public func progressFraction(at now: Date? = nil, defaultFlowTargetMin: Int = 50) -> Double {
        guard let active else { return 0 }
        let elapsed = Double(verifiedElapsedMs(at: now))
        let targetMin: Int
        if active.mode != "stopwatch", let planned = active.plannedMin, planned > 0 {
            targetMin = planned
        } else {
            targetMin = max(10, defaultFlowTargetMin)
        }
        let targetMs = Double(targetMin * 60_000)
        guard targetMs > 0 else { return 0 }
        return min(1.0, max(0.0, elapsed / targetMs))
    }

    public func pause() {
        guard phase == .running, var state = active else { return }
        let now = nowProvider()
        let extra = max(0, Int(now.timeIntervalSince(state.segmentStartedAt) * 1000))
        state.accumulatedMs += extra
        active = state
        isCurrentAppDistraction = false
        phase = .paused
    }

    public func resume() {
        guard phase == .paused, var state = active else { return }
        state.segmentStartedAt = nowProvider()
        active = state
        phase = .running
    }

    /// Processes a low-CPU verification sample ONLY while locked in.
    public func recordVerificationSample(
        idleSeconds: TimeInterval,
        appName: String,
        domain: String?,
        isPrivate: Bool = false,
        isCall: Bool = false,
        isDistraction: Bool = false,
        sampleIntervalSec: Int = 10
    ) {
        guard var state = active else { return }
        let now = nowProvider()
        let threshold = TimeInterval(max(60, idleThresholdProvider()))

        switch phase {
        case .running:
            if !isCall && idleSeconds >= threshold {
                // Freeze active clock at the moment inactivity began so idle minutes are NOT baked in.
                let idleStart = now.addingTimeInterval(-idleSeconds)
                let activeDeltaMs = max(0, Int(idleStart.timeIntervalSince(state.segmentStartedAt) * 1000))
                state.accumulatedMs += activeDeltaMs
                active = state
                let prompt = LockInIdlePrompt(
                    idleStartedAt: idleStart,
                    awaySeconds: max(1, Int(idleSeconds.rounded()))
                )
                phase = .awaitingIdleDecision(prompt)
                onIdlePausePrompt?(prompt)
                return
            }

            let safeApp = isPrivate ? "Private" : (appName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Unknown" : String(appName.prefix(64)))
            let safeDomain = isPrivate ? nil : domain
            currentAppName = isPrivate ? nil : safeApp
            isCurrentAppDistraction = !isPrivate && !isCall && isDistraction
            let bucketKey = "\(safeApp)|\(safeDomain ?? "")"
            let step = max(1, sampleIntervalSec)
            if let existing = breakdownBuckets[bucketKey] {
                breakdownBuckets[bucketKey] = (existing.app, existing.domain, existing.sec + step)
            } else {
                breakdownBuckets[bucketKey] = (safeApp, safeDomain, step)
            }

        case .awaitingIdleDecision(let prompt):
            let updatedAway = max(prompt.awaySeconds, Int(now.timeIntervalSince(prompt.idleStartedAt).rounded()))
            phase = .awaitingIdleDecision(
                LockInIdlePrompt(idleStartedAt: prompt.idleStartedAt, awaySeconds: updatedAway)
            )

        case .idle, .paused:
            break
        }
    }

    /// Trims away time so stats stay brutally honest, then resumes the active timer.
    public func trimIdleAndResume() {
        guard case .awaitingIdleDecision(let prompt) = phase, var state = active else { return }
        let now = nowProvider()
        let away = max(prompt.awaySeconds, Int(now.timeIntervalSince(prompt.idleStartedAt).rounded()))
        state.trimmedIdleSec += max(0, away)
        state.idlePauses += 1
        state.segmentStartedAt = now
        active = state
        phase = .running
    }

    /// Keeps away time (e.g., off-screen paper math proof solving), then resumes the active timer.
    public func keepIdleAndResume() {
        guard case .awaitingIdleDecision(let prompt) = phase, var state = active else { return }
        let now = nowProvider()
        let away = max(prompt.awaySeconds, Int(now.timeIntervalSince(prompt.idleStartedAt).rounded()))
        state.accumulatedMs += max(0, away * 1000)
        state.segmentStartedAt = now
        active = state
        phase = .running
    }

    /// Ends the Lock-In session. If currently in an idle prompt, trims the unconfirmed idle window by default.
    @discardableResult
    public func finish(focusRating: Int? = nil, notes: String? = nil) -> LockInCompletionPayload? {
        guard var state = active else { return nil }
        let now = nowProvider()

        if case .awaitingIdleDecision(let prompt) = phase {
            let away = max(prompt.awaySeconds, Int(now.timeIntervalSince(prompt.idleStartedAt).rounded()))
            state.trimmedIdleSec += max(0, away)
            state.idlePauses += 1
        } else if phase == .running {
            let extra = max(0, Int(now.timeIntervalSince(state.segmentStartedAt) * 1000))
            state.accumulatedMs += extra
        }

        let verifiedSec = min(86_400, max(0, state.accumulatedMs / 1000))
        let durationMin = max(1, min(720, Int((Double(verifiedSec) / 60.0).rounded())))
        let slices = sortedAppBreakdown()

        let payload = LockInCompletionPayload(
            sessionId: state.id,
            presetKey: state.presetKey,
            subject: state.subject,
            kind: state.kind,
            mode: state.mode,
            plannedMin: state.plannedMin,
            verifiedSec: verifiedSec,
            durationMin: durationMin,
            trimmedIdleSec: min(86_400, state.trimmedIdleSec),
            idlePauses: min(100, state.idlePauses),
            appBreakdown: slices,
            focusRating: focusRating,
            notes: notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        )

        active = nil
        phase = .idle
        currentAppName = nil
        isCurrentAppDistraction = false
        breakdownBuckets.removeAll()
        parkingLotNotes.removeAll()
        onSessionFinished?(payload)
        return payload
    }

    public func discard() {
        active = nil
        phase = .idle
        currentAppName = nil
        isCurrentAppDistraction = false
        breakdownBuckets.removeAll()
        parkingLotNotes.removeAll()
    }

    /// Flowmodoro earned-break ladder: never interrupts peak flow; scales recovery proportionally.
    /// <25m -> 5m, 25..49m -> 8m, 50..89m -> 10m, 90m+ -> 15m.
    nonisolated public static func earnedBreakMinutes(forVerifiedSec sec: Int) -> Int {
        let mins = max(0, sec) / 60
        if mins < 25 { return 5 }
        if mins < 50 { return 8 }
        if mins < 90 { return 10 }
        return 15
    }

    public func currentEarnedBreakMinutes(at now: Date? = nil) -> Int {
        Self.earnedBreakMinutes(forVerifiedSec: verifiedElapsedMs(at: now) / 1000)
    }

    @discardableResult
    public func parkThought(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let clean = String(trimmed.prefix(240))
        parkingLotNotes.append(clean)
        return clean
    }

    public func sortedAppBreakdown(limit: Int = 12) -> [LockInAppSlice] {
        let mapped: [LockInAppSlice] = breakdownBuckets.values.map { item in
            LockInAppSlice(app: item.app, domain: item.domain, sec: item.sec)
        }
        let ordered = mapped.sorted { lhs, rhs in
            if lhs.sec != rhs.sec { return lhs.sec > rhs.sec }
            return lhs.app < rhs.app
        }
        return Array(ordered.prefix(limit))
    }
}
