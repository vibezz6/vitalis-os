import Foundation

public struct PrecisionActivitySample: Equatable, Sendable {
    public let timestamp: Date
    public let category: DesktopActivityCategory
    public let appName: String
    public let bundleId: String?
    public let domain: String?
    public let projectLabel: String?
    public let engagementMode: EngagementMode
    public let inputCadenceScore: Int
    public let isCall: Bool
    public let isIdle: Bool
    public let isLockIn: Bool
    public let isTier0Utility: Bool
    public let lastRealActivityAt: Date

    public init(
        timestamp: Date,
        category: DesktopActivityCategory,
        appName: String,
        bundleId: String? = nil,
        domain: String? = nil,
        projectLabel: String? = nil,
        engagementMode: EngagementMode = .activeCreation,
        inputCadenceScore: Int = 0,
        isCall: Bool = false,
        isIdle: Bool = false,
        isLockIn: Bool = false,
        isTier0Utility: Bool = false,
        lastRealActivityAt: Date? = nil
    ) {
        self.timestamp = timestamp
        self.category = category
        self.appName = appName
        self.bundleId = bundleId
        self.domain = domain
        self.projectLabel = projectLabel
        self.engagementMode = engagementMode
        self.inputCadenceScore = min(100, max(0, inputCadenceScore))
        self.isCall = isCall
        self.isIdle = isIdle
        self.isLockIn = isLockIn
        self.isTier0Utility = isTier0Utility
        self.lastRealActivityAt = lastRealActivityAt ?? timestamp
    }
}

/// Event-driven precision span aggregator (clean-room ActivityWatch + Trace + DraugrTime patterns):
/// - Replaces 5-minute winner-take-all buckets with heartbeat spans (`pulsetime = 12s`) split at exact context boundaries
/// - Caps emitted segments at 300s to match Postgres `duration_sec BETWEEN 1 AND 300` without losing precision
/// - Applies 3-tier micro-switch hysteresis (Tier 0 OS utilities, Tier 1 <= 8s A->B->A glances, Tier 2 working-sphere weighting)
/// - Backdates AFK start to `lastRealActivityAt` and enforces strictly monotonic timestamps
public final class ActivitySpanAggregator {
    public static let maxSegmentDurationSec = 300
    public static let pulseTimeSec: TimeInterval = 12.0
    public static let glanceMaxSec: TimeInterval = 8.0
    public static let defaultSampleStepSec: TimeInterval = 5.0

    private let calendar: Calendar
    private var openSpan: OpenSpan?
    private var pendingTransition: PendingTransition?
    private var lastAcceptedTimestamp: Date?
    private var lastEmittedStartedAt: Date?

    public private(set) var continuousActiveSec: Int = 0
    public private(set) var continuousDeepWorkSec: Int = 0
    public private(set) var continuousDistractionSec: Int = 0
    public private(set) var sessionMicroGlances: Int = 0

    public init(calendar: Calendar = Calendar.current) {
        self.calendar = calendar
    }

    public func ingest(_ sample: PrecisionActivitySample) -> [TelemetryBlock] {
        // Monotonic timestamp guard: ignore backward NTP/sleep clock jumps.
        if let lastTs = lastAcceptedTimestamp, sample.timestamp < lastTs {
            return []
        }
        let stepSec: TimeInterval = {
            guard let lastTs = lastAcceptedTimestamp else { return Self.defaultSampleStepSec }
            let dt = sample.timestamp.timeIntervalSince(lastTs)
            return dt > 0 ? min(dt, Self.pulseTimeSec) : Self.defaultSampleStepSec
        }()
        lastAcceptedTimestamp = sample.timestamp

        updateContinuousCounters(with: sample, stepSec: Int(stepSec.rounded()))

        let key = SpanKey.from(sample)
        var emitted: [TelemetryBlock] = []

        // 1. Handle gap exceeding pulsetime (e.g., sleep or paused interval): close open span cleanly first.
        //    Account for an active pendingTransition's timestamp so a buffered >8s transition isn't misread as sleep.
        if let current = openSpan {
            let latestKnownBeat = max(current.lastHeartbeatAt, pendingTransition?.lastSample.timestamp ?? .distantPast)
            if sample.timestamp.timeIntervalSince(latestKnownBeat) > Self.pulseTimeSec {
                pendingTransition = nil
                emitted.append(contentsOf: closeOpenSpan(endedAt: current.lastHeartbeatAt.addingTimeInterval(Self.defaultSampleStepSec)))
            }
        }

        // 2. If there is no open span yet, start one (unless this is a transient Tier 0 OS overlay).
        guard var current = openSpan else {
            if sample.isTier0Utility && sample.category != .private {
                return emitted
            }
            openSpan = OpenSpan(key: key, startedAt: sample.timestamp, sample: sample, incomingSwitches: 0)
            return emitted
        }

        // 3. Tier 0 OS Utilities (Spotlight, Raycast, ControlCenter, <8s 1Password autofill):
        //    keep open span alive without splitting or penalizing switches.
        if sample.isTier0Utility {
            if sample.category == .private {
                // Allow brief <= 8s autofill without shattering focus, but honor prolonged private sessions.
                if let pending = pendingTransition, pending.key == key {
                    if sample.timestamp.timeIntervalSince(pending.startedAt) > Self.glanceMaxSec {
                        emitted.append(contentsOf: commitPendingTransition(nextSample: sample))
                    } else {
                        pendingTransition?.update(with: sample)
                    }
                } else {
                    pendingTransition = PendingTransition(key: key, startedAt: sample.timestamp, sample: sample)
                }
                return emitted
            }
            current.extendHeartbeat(at: sample.timestamp, cadenceScore: sample.inputCadenceScore, isLockIn: sample.isLockIn)
            openSpan = current
            emitted.append(contentsOf: splitOpenSpanIfExceedsCap(at: sample.timestamp))
            return emitted
        }

        // 4. AFK backdating: active -> true_afk immediately trims active span back to lastRealActivityAt.
        if sample.engagementMode == .trueAFK && current.key.category != .idle {
            pendingTransition = nil
            let backdatedEnd = clampedBackdatedEnd(
                lastRealActivityAt: sample.lastRealActivityAt,
                spanStartedAt: current.startedAt,
                now: sample.timestamp
            )
            emitted.append(contentsOf: closeOpenSpan(endedAt: backdatedEnd))
            openSpan = OpenSpan(
                key: key,
                startedAt: backdatedEnd,
                sample: sample,
                incomingSwitches: 0
            )
            openSpan?.extendHeartbeat(at: sample.timestamp, cadenceScore: 0, isLockIn: sample.isLockIn)
            emitted.append(contentsOf: splitOpenSpanIfExceedsCap(at: sample.timestamp))
            return emitted
        }

        // 5. Same context as open span: absorb any pending <= 8s glance (Tier 1) and extend open span.
        if key == current.key {
            if let pending = pendingTransition {
                let glanceDur = sample.timestamp.timeIntervalSince(pending.startedAt)
                if glanceDur <= Self.glanceMaxSec {
                    current.microGlances += 1
                    sessionMicroGlances += 1
                }
                pendingTransition = nil
            }
            current.extendHeartbeat(at: sample.timestamp, cadenceScore: sample.inputCadenceScore, isLockIn: sample.isLockIn)
            openSpan = current
            emitted.append(contentsOf: splitOpenSpanIfExceedsCap(at: sample.timestamp))
            return emitted
        }

        // 6. Different context arrived — evaluate 3-tier hysteresis:
        //    - Calls, Idle, and Private transitions commit immediately when idle/call changes,
        //      while short A->B->A active app/tab hops buffer up to 8s as Tier 1 glances.
        let immediateCommit = current.key.category == .idle
            || sample.category == .call
            || current.key.category == .call
            || sample.engagementMode == .locked

        if immediateCommit {
            pendingTransition = nil
            let switches = Self.switchWeight(from: current.key, to: key)
            emitted.append(contentsOf: closeOpenSpan(endedAt: sample.timestamp))
            openSpan = OpenSpan(key: key, startedAt: sample.timestamp, sample: sample, incomingSwitches: switches)
            return emitted
        }

        if var pending = pendingTransition {
            if pending.key == key {
                pending.update(with: sample)
                let pendingElapsed = sample.timestamp.timeIntervalSince(pending.startedAt)
                if pendingElapsed > Self.glanceMaxSec {
                    pendingTransition = pending
                    emitted.append(contentsOf: commitPendingTransition(nextSample: sample))
                } else {
                    pendingTransition = pending
                }
            } else {
                // User hopped A -> B -> C without returning to A; commit B if > 2s, else skip pass-through B and buffer C.
                let bDuration = sample.timestamp.timeIntervalSince(pending.startedAt)
                if bDuration >= 2.0 {
                    emitted.append(contentsOf: commitPendingTransition(nextSample: pending.lastSample))
                    pendingTransition = PendingTransition(key: key, startedAt: sample.timestamp, sample: sample)
                } else {
                    // < 2s Cmd+Tab pass-through (Tier 0): drop B completely and buffer C from now.
                    pendingTransition = PendingTransition(key: key, startedAt: sample.timestamp, sample: sample)
                }
            }
        } else {
            pendingTransition = PendingTransition(key: key, startedAt: sample.timestamp, sample: sample)
        }

        return emitted
    }

    public func flush(at timestamp: Date? = nil) -> [TelemetryBlock] {
        var emitted: [TelemetryBlock] = []
        if let pending = pendingTransition {
            let now = timestamp ?? pending.lastSample.timestamp.addingTimeInterval(Self.defaultSampleStepSec)
            let pendingDur = now.timeIntervalSince(pending.startedAt)
            if pendingDur >= 2.0 {
                emitted.append(contentsOf: commitPendingTransition(nextSample: pending.lastSample))
            } else {
                pendingTransition = nil
            }
        }
        if let current = openSpan {
            let defaultEnd = current.lastHeartbeatAt.addingTimeInterval(Self.defaultSampleStepSec)
            let endedAt = timestamp.map { max($0, current.lastHeartbeatAt.addingTimeInterval(1)) } ?? defaultEnd
            emitted.append(contentsOf: closeOpenSpan(endedAt: endedAt))
        }
        return emitted
    }

    public func snapshot(from sample: PrecisionActivitySample) -> LiveSampleSnapshot {
        let isPrivate = sample.category == .private
        let quality = Self.computeFocusQuality(
            category: sample.category,
            engagementMode: sample.engagementMode,
            continuousDeepSec: continuousDeepWorkSec,
            contextSwitches: openSpan?.contextSwitches ?? 0,
            microGlances: openSpan?.microGlances ?? 0
        )
        return LiveSampleSnapshot(
            category: sample.category,
            appName: isPrivate ? "Private" : Self.sanitizedAppName(sample.appName),
            domain: isPrivate ? nil : sample.domain,
            isCall: sample.isCall,
            isIdle: sample.isIdle,
            continuousActiveSec: continuousActiveSec,
            continuousDistractionSec: continuousDistractionSec,
            engagementMode: sample.engagementMode,
            focusQuality: quality,
            projectLabel: isPrivate ? nil : sample.projectLabel,
            microGlances: openSpan?.microGlances ?? 0
        )
    }

    /// Tier 2A vs 2B working-sphere switch weight:
    /// Intra-sphere deep-work transitions (e.g. Cursor <-> Terminal <-> Docs <-> Obsidian) incur 0 harsh switch penalty;
    /// cross-sphere or distraction transitions incur 1 switch.
    public static func switchWeight(from lhs: SpanKey, to rhs: SpanKey) -> Int {
        if lhs.category == .idle || rhs.category == .idle { return 0 }
        if lhs.appName == rhs.appName && lhs.domain == rhs.domain { return 0 }
        let fromSphere = ActivityClassifier.workingSphere(for: lhs.category)
        let toSphere = ActivityClassifier.workingSphere(for: rhs.category)
        if fromSphere == .deepCreation && toSphere == .deepCreation {
            return 0
        }
        if toSphere == .distraction || fromSphere != toSphere {
            return 1
        }
        return 0
    }

    /// Deterministic per-span Focus Quality Score (0...100), nil for idle/private spans.
    public static func computeFocusQuality(
        category: DesktopActivityCategory,
        engagementMode: EngagementMode,
        continuousDeepSec: Int,
        contextSwitches: Int,
        microGlances: Int
    ) -> Int? {
        if category == .idle || category == .private || engagementMode == .trueAFK || engagementMode == .locked {
            return nil
        }

        var base: Int
        switch category {
        case .deepWork:
            switch engagementMode {
            case .activeCreation: base = 92
            case .activeReading: base = 88
            case .passiveMedia: base = 82
            default: base = 86
            }
        case .call:
            base = 74
        case .shallow:
            base = engagementMode == .activeCreation ? 64 : 58
        case .comms:
            base = 52
        case .distraction:
            base = 18
        case .idle, .private:
            return nil
        }

        if category == .deepWork {
            if continuousDeepSec >= 900 {
                base += 8
            } else if continuousDeepSec >= 300 {
                base += 4
            }
        }

        let penalty = (contextSwitches * 12) + (microGlances * 4)
        return min(100, max(0, base - penalty))
    }

    // MARK: - Internal Helpers

    private func commitPendingTransition(nextSample: PrecisionActivitySample) -> [TelemetryBlock] {
        guard let pending = pendingTransition else { return [] }
        pendingTransition = nil
        guard let current = openSpan else {
            openSpan = OpenSpan(key: pending.key, startedAt: pending.startedAt, sample: pending.lastSample, incomingSwitches: 0)
            return []
        }

        let switches = Self.switchWeight(from: current.key, to: pending.key)
        var emitted = closeOpenSpan(endedAt: pending.startedAt)
        var next = OpenSpan(key: pending.key, startedAt: pending.startedAt, sample: pending.firstSample, incomingSwitches: switches)
        next.extendHeartbeat(at: nextSample.timestamp, cadenceScore: nextSample.inputCadenceScore, isLockIn: nextSample.isLockIn)
        openSpan = next
        emitted.append(contentsOf: splitOpenSpanIfExceedsCap(at: nextSample.timestamp))
        return emitted
    }

    private func splitOpenSpanIfExceedsCap(at timestamp: Date) -> [TelemetryBlock] {
        guard let current = openSpan else { return [] }
        let elapsed = timestamp.timeIntervalSince(current.startedAt)
        guard elapsed >= TimeInterval(Self.maxSegmentDurationSec) else { return [] }

        let splitPoint = current.startedAt.addingTimeInterval(TimeInterval(Self.maxSegmentDurationSec))
        let emitted = closeOpenSpan(endedAt: splitPoint)
        var continued = OpenSpan(
            key: current.key,
            startedAt: splitPoint,
            sample: current.seedSample,
            incomingSwitches: 0
        )
        continued.lastHeartbeatAt = max(splitPoint, timestamp)
        continued.hasLockInSample = current.hasLockInSample
        openSpan = continued
        return emitted
    }

    private func closeOpenSpan(endedAt rawEnd: Date) -> [TelemetryBlock] {
        guard let span = openSpan else { return [] }
        openSpan = nil

        var start = span.startedAt
        if let lastStart = lastEmittedStartedAt, start <= lastStart {
            start = lastStart.addingTimeInterval(1)
        }
        var end = rawEnd
        if end <= start {
            end = start.addingTimeInterval(1)
        }

        // Split any multi-segment span cleanly into <= 300s Postgres-compatible blocks.
        var blocks: [TelemetryBlock] = []
        var cursor = start
        var remainingSwitches = span.contextSwitches
        var remainingGlances = span.microGlances

        while cursor < end {
            let chunkEnd = min(end, cursor.addingTimeInterval(TimeInterval(Self.maxSegmentDurationSec)))
            let durationSec = min(Self.maxSegmentDurationSec, max(1, Int(chunkEnd.timeIntervalSince(cursor).rounded())))
            let actualEnd = cursor.addingTimeInterval(TimeInterval(durationSec))

            let isPrivate = span.key.category == .private
            let quality = Self.computeFocusQuality(
                category: span.key.category,
                engagementMode: span.key.engagementMode,
                continuousDeepSec: continuousDeepWorkSec,
                contextSwitches: remainingSwitches,
                microGlances: remainingGlances
            )

            blocks.append(TelemetryBlock(
                started_at: ActivityBlockAggregator.isoString(cursor),
                ended_at: ActivityBlockAggregator.isoString(actualEnd),
                duration_sec: durationSec,
                category: span.key.category,
                app_name: isPrivate ? "Private" : Self.sanitizedAppName(span.key.appName),
                domain: isPrivate ? nil : span.key.domain,
                context_switches: min(500, max(0, remainingSwitches)),
                is_late_night: ActivityBlockAggregator.isLateNight(at: cursor, calendar: calendar),
                is_lock_in: span.hasLockInSample ? true : nil,
                engagement_mode: span.key.engagementMode,
                micro_glances: min(500, max(0, remainingGlances)),
                focus_quality: quality,
                input_cadence_score: isPrivate ? nil : span.averageCadenceScore,
                project_label: isPrivate ? nil : span.key.projectLabel
            ))

            lastEmittedStartedAt = cursor
            remainingSwitches = 0
            remainingGlances = 0
            cursor = actualEnd
        }

        return blocks
    }

    private func clampedBackdatedEnd(lastRealActivityAt: Date, spanStartedAt: Date, now: Date) -> Date {
        let minEnd = spanStartedAt.addingTimeInterval(1)
        let maxEnd = max(minEnd, now.addingTimeInterval(-1))
        return min(maxEnd, max(minEnd, lastRealActivityAt))
    }

    private func updateContinuousCounters(with sample: PrecisionActivitySample, stepSec: Int) {
        let delta = max(1, min(stepSec, 15))
        if sample.isIdle || sample.isCall || sample.category == .idle || sample.category == .call {
            continuousActiveSec = 0
            continuousDeepWorkSec = 0
            continuousDistractionSec = 0
            return
        }
        continuousActiveSec += delta
        if sample.category == .deepWork {
            continuousDeepWorkSec += delta
            continuousDistractionSec = 0
        } else if sample.category == .distraction {
            continuousDistractionSec += delta
            continuousDeepWorkSec = 0
        } else {
            continuousDistractionSec = 0
            // Brief Tier 0 overlays don't zero deep-work flow momentum.
            if !sample.isTier0Utility {
                continuousDeepWorkSec = 0
            }
        }
    }

    private static func sanitizedAppName(_ raw: String) -> String {
        let cleaned = raw.replacingOccurrences(of: "/", with: "")
            .replacingOccurrences(of: "\\", with: "")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.isEmpty { return "Unknown" }
        return String(cleaned.prefix(64))
    }
}

public struct SpanKey: Equatable, Sendable {
    public let category: DesktopActivityCategory
    public let appName: String
    public let domain: String?
    public let projectLabel: String?
    public let engagementMode: EngagementMode

    public static func from(_ sample: PrecisionActivitySample) -> SpanKey {
        let isPrivate = sample.category == .private
        return SpanKey(
            category: sample.category,
            appName: isPrivate ? "Private" : sample.appName,
            domain: isPrivate ? nil : sample.domain,
            projectLabel: isPrivate ? nil : sample.projectLabel,
            engagementMode: sample.engagementMode
        )
    }
}

private struct OpenSpan {
    let key: SpanKey
    let startedAt: Date
    let seedSample: PrecisionActivitySample
    var lastHeartbeatAt: Date
    var contextSwitches: Int
    var microGlances: Int = 0
    var hasLockInSample: Bool
    private var cadenceTotal: Int
    private var cadenceCount: Int

    var averageCadenceScore: Int {
        guard cadenceCount > 0 else { return 0 }
        return min(100, max(0, Int((Double(cadenceTotal) / Double(cadenceCount)).rounded())))
    }

    init(key: SpanKey, startedAt: Date, sample: PrecisionActivitySample, incomingSwitches: Int) {
        self.key = key
        self.startedAt = startedAt
        self.seedSample = sample
        self.lastHeartbeatAt = startedAt
        self.contextSwitches = incomingSwitches
        self.hasLockInSample = sample.isLockIn
        self.cadenceTotal = sample.inputCadenceScore
        self.cadenceCount = 1
    }

    mutating func extendHeartbeat(at timestamp: Date, cadenceScore: Int, isLockIn: Bool) {
        if timestamp > lastHeartbeatAt {
            lastHeartbeatAt = timestamp
        }
        if isLockIn {
            hasLockInSample = true
        }
        cadenceTotal += cadenceScore
        cadenceCount += 1
    }
}

private struct PendingTransition {
    let key: SpanKey
    let startedAt: Date
    let firstSample: PrecisionActivitySample
    var lastSample: PrecisionActivitySample

    init(key: SpanKey, startedAt: Date, sample: PrecisionActivitySample) {
        self.key = key
        self.startedAt = startedAt
        self.firstSample = sample
        self.lastSample = sample
    }

    mutating func update(with sample: PrecisionActivitySample) {
        lastSample = sample
    }
}
