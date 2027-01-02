import Foundation

public struct ActivitySample: Equatable, Sendable {
    public let timestamp: Date
    public let category: DesktopActivityCategory
    public let appName: String
    public let domain: String?
    public let isCall: Bool
    public let isIdle: Bool
    public let isLockIn: Bool

    public init(
        timestamp: Date,
        category: DesktopActivityCategory,
        appName: String,
        domain: String?,
        isCall: Bool,
        isIdle: Bool,
        isLockIn: Bool = false
    ) {
        self.timestamp = timestamp
        self.category = category
        self.appName = appName
        self.domain = domain
        self.isCall = isCall
        self.isIdle = isIdle
        self.isLockIn = isLockIn
    }
}

public final class ActivityBlockAggregator {
    public static let bucketDurationSec = 300
    public static let sampleIntervalSec = 5

    private let calendar: Calendar
    private var openBucket: OpenBucket?
    public private(set) var continuousActiveSec: Int = 0
    public private(set) var continuousDistractionSec: Int = 0

    public init(calendar: Calendar = Calendar.current) {
        self.calendar = calendar
    }

    public func ingest(_ sample: ActivitySample) -> [TelemetryBlock] {
        updateContinuousCounters(with: sample)

        var closed: [TelemetryBlock] = []
        let alignedStart = Self.alignedBucketStart(for: sample.timestamp)

        if let bucket = openBucket, bucket.start != alignedStart {
            if let block = closeOpenBucket(endedAt: bucket.start.addingTimeInterval(TimeInterval(Self.bucketDurationSec))) {
                closed.append(block)
            }
        }

        if openBucket == nil {
            openBucket = OpenBucket(start: alignedStart)
        }

        openBucket?.append(sample, intervalSec: Self.sampleIntervalSec)

        if let bucket = openBucket, bucket.accumulatedSec >= Self.bucketDurationSec {
            if let block = closeOpenBucket(endedAt: bucket.start.addingTimeInterval(TimeInterval(Self.bucketDurationSec))) {
                closed.append(block)
            }
        }

        return closed
    }

    public func flush(at timestamp: Date? = nil) -> [TelemetryBlock] {
        guard let bucket = openBucket else { return [] }
        let endedAt = timestamp ?? bucket.lastTimestamp?.addingTimeInterval(TimeInterval(Self.sampleIntervalSec))
            ?? bucket.start.addingTimeInterval(TimeInterval(max(bucket.accumulatedSec, 1)))
        if let block = closeOpenBucket(endedAt: endedAt) {
            return [block]
        }
        return []
    }

    public func snapshot(from sample: ActivitySample) -> LiveSampleSnapshot {
        let isPrivate = sample.category == .private
        return LiveSampleSnapshot(
            category: sample.category,
            appName: isPrivate ? "Private" : sanitizedAppName(sample.appName),
            domain: isPrivate ? nil : sample.domain,
            isCall: sample.isCall,
            isIdle: sample.isIdle,
            continuousActiveSec: continuousActiveSec,
            continuousDistractionSec: continuousDistractionSec
        )
    }

    public static func isLateNight(at date: Date, calendar: Calendar = Calendar.current) -> Bool {
        let hour = calendar.component(.hour, from: date)
        return hour >= 22 || hour < 5
    }

    public static func alignedBucketStart(for date: Date) -> Date {
        let interval = TimeInterval(bucketDurationSec)
        let aligned = floor(date.timeIntervalSince1970 / interval) * interval
        return Date(timeIntervalSince1970: aligned)
    }

    private func updateContinuousCounters(with sample: ActivitySample) {
        if sample.isIdle || sample.isCall || sample.category == .idle || sample.category == .call {
            continuousActiveSec = 0
            continuousDistractionSec = 0
            return
        }
        continuousActiveSec += Self.sampleIntervalSec
        if sample.category == .distraction {
            continuousDistractionSec += Self.sampleIntervalSec
        } else {
            continuousDistractionSec = 0
        }
    }

    private func closeOpenBucket(endedAt _: Date) -> TelemetryBlock? {
        guard let bucket = openBucket, !bucket.samples.isEmpty else {
            openBucket = nil
            return nil
        }
        openBucket = nil

        let dominantCategory = bucket.dominantCategory()
        let privacyForced = dominantCategory == .private
        let dominantApp = privacyForced ? "Private" : bucket.dominantAppName()
        let dominantDomain = privacyForced ? nil : bucket.dominantDomain(forApp: dominantApp)

        let clampedDuration = min(Self.bucketDurationSec, max(1, bucket.accumulatedSec))
        let started = bucket.firstSampleAt ?? bucket.start
        let lastSample = bucket.lastSampleAt ?? started
        var ended = max(
            started.addingTimeInterval(TimeInterval(clampedDuration)),
            lastSample.addingTimeInterval(TimeInterval(Self.sampleIntervalSec))
        )
        if ended <= started {
            ended = started.addingTimeInterval(TimeInterval(max(clampedDuration, 1)))
        }
        let maxEnded = started.addingTimeInterval(TimeInterval(Self.bucketDurationSec))
        if ended > maxEnded {
            ended = maxEnded
        }

        return TelemetryBlock(
            started_at: Self.isoString(started),
            ended_at: Self.isoString(ended),
            duration_sec: clampedDuration,
            category: dominantCategory,
            app_name: privacyForced ? "Private" : sanitizedAppName(dominantApp),
            domain: privacyForced ? nil : dominantDomain,
            context_switches: min(500, max(0, bucket.contextSwitches)),
            is_late_night: Self.isLateNight(at: started, calendar: calendar),
            is_lock_in: bucket.hasLockInSample ? true : nil
        )
    }

    private func sanitizedAppName(_ raw: String) -> String {
        let cleaned = raw.replacingOccurrences(of: "/", with: "")
            .replacingOccurrences(of: "\\", with: "")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.isEmpty { return "Unknown" }
        return String(cleaned.prefix(64))
    }

    static func isoString(_ date: Date) -> String {
        isoFormatter.string(from: date)
    }

    private static let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        return formatter
    }()
}

private struct OpenBucket {
    let start: Date
    var samples: [ActivitySample] = []
    var accumulatedSec: Int = 0
    var contextSwitches: Int = 0
    var lastNonIdleContext: (appName: String, domain: String?)?
    var lastTimestamp: Date?
    var firstSampleAt: Date?
    var lastSampleAt: Date?
    var hasLockInSample: Bool = false

    mutating func append(_ sample: ActivitySample, intervalSec: Int) {
        samples.append(sample)
        if sample.isLockIn {
            hasLockInSample = true
        }
        accumulatedSec += intervalSec
        lastTimestamp = sample.timestamp
        if firstSampleAt == nil {
            firstSampleAt = sample.timestamp
        }
        lastSampleAt = sample.timestamp

        let idle = sample.isIdle || sample.category == .idle
        if !idle {
            if let previous = lastNonIdleContext {
                if previous.appName != sample.appName || previous.domain != sample.domain {
                    contextSwitches += 1
                }
            }
            lastNonIdleContext = (sample.appName, sample.domain)
        }
    }

    func dominantCategory() -> DesktopActivityCategory {
        var weights: [DesktopActivityCategory: Int] = [:]
        for sample in samples {
            weights[sample.category, default: 0] += 1
        }
        let ranked = weights.max { lhs, rhs in
            if lhs.value != rhs.value { return lhs.value < rhs.value }
            return categoryPriority(lhs.key) < categoryPriority(rhs.key)
        }
        return ranked?.key ?? .shallow
    }

    func dominantAppName() -> String {
        var weights: [String: Int] = [:]
        for sample in samples {
            let name = sample.category == .private ? "Private" : sample.appName
            weights[name, default: 0] += 1
        }
        return weights.max { lhs, rhs in
            if lhs.value != rhs.value { return lhs.value < rhs.value }
            return lhs.key > rhs.key
        }?.key ?? "Unknown"
    }

    func dominantDomain(forApp appName: String) -> String? {
        var weights: [String: Int] = [:]
        for sample in samples where sample.appName == appName || (appName == "Private" && sample.category == .private) {
            if let domain = sample.domain, !domain.isEmpty {
                weights[domain, default: 0] += 1
            }
        }
        return weights.max { lhs, rhs in
            if lhs.value != rhs.value { return lhs.value < rhs.value }
            return lhs.key > rhs.key
        }?.key
    }

    private func categoryPriority(_ category: DesktopActivityCategory) -> Int {
        switch category {
        case .call: return 7
        case .private: return 6
        case .distraction: return 5
        case .deepWork: return 4
        case .comms: return 3
        case .shallow: return 2
        case .idle: return 1
        }
    }
}
