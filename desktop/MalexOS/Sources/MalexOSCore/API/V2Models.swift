import Foundation

public struct SleepSanctuaryStartRequest: Encodable, Sendable {
    public let id: String?
    public let day_date: String?
    public let started_at: String
    public let planned_wake_at: String?
    public let apps_closed_count: Int
    public let apps_kept_open: [String]
    public let default_wake_hhmm: String?
    public let keep_open_apps: [String]?

    public init(
        id: String? = nil,
        dayDate: String? = nil,
        startedAt: String,
        plannedWakeAt: String?,
        appsClosedCount: Int,
        appsKeptOpen: [String],
        defaultWakeHhmm: String? = nil,
        keepOpenApps: [String]? = nil
    ) {
        self.id = id
        self.day_date = dayDate
        self.started_at = startedAt
        self.planned_wake_at = plannedWakeAt
        self.apps_closed_count = appsClosedCount
        self.apps_kept_open = appsKeptOpen
        self.default_wake_hhmm = defaultWakeHhmm
        self.keep_open_apps = keepOpenApps
    }
}

public struct SleepSanctuaryCompleteRequest: Encodable, Sendable {
    public let id: String
    public let actual_wake_at: String
    public let wake_source: String
    public let alarm_snoozes: Int
    public let notes: String?

    public init(
        id: String,
        actualWakeAt: String,
        wakeSource: SleepWakeSource,
        alarmSnoozes: Int = 0,
        notes: String? = nil
    ) {
        self.id = id
        self.actual_wake_at = actualWakeAt
        self.wake_source = wakeSource.rawValue
        self.alarm_snoozes = alarmSnoozes
        self.notes = notes
    }
}

public struct SleepSanctuarySessionDTO: Codable, Equatable, Sendable {
    public let id: String
    public let day_date: String
    public let started_at: String
    public let planned_wake_at: String?
    public let actual_wake_at: String?
    public let wake_source: String
    public let apps_closed_count: Int
    public let alarm_snoozes: Int
}

public struct SleepSanctuaryResponseDTO: Codable, Equatable, Sendable {
    public let ok: Bool
    public let session: SleepSanctuarySessionDTO?
}

public struct MalexMathDueNodeDTO: Codable, Equatable, Sendable {
    public let nodeId: String
    public let masteryScore: Double
    public let lapses: Int
    public let dueAt: String
}

public struct MalexMathGuidanceDTO: Codable, Equatable, Sendable {
    public let zone: String
    public let headline: String
    public let suggestedBlockMin: Int
    public let mathMode: String
}

public struct MalexMathSummaryDTO: Codable, Equatable, Sendable {
    public let ok: Bool
    public let configured: Bool
    public let connected: Bool
    public let reason: String?
    public let launchUrl: String
    public let totalNodes: Int
    public let masteredNodes: Int
    public let learningNodes: Int
    public let dueReviewsCount: Int
    public let weakestDueNodes: [MalexMathDueNodeDTO]
    public let todayXp: Int
    public let weekXp: Int
    public let accuracy7dPct: Int?
    public let streakDays: Int
    public let completedLabMissions: Int
    public let lastStudiedAt: String?
    public let guidance: MalexMathGuidanceDTO
}
