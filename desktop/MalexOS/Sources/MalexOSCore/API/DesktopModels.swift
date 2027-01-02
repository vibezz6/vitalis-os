import Foundation

public enum DesktopActivityCategory: String, Codable, CaseIterable, Sendable {
    case deepWork = "deep_work"
    case shallow = "shallow"
    case comms = "comms"
    case call = "call"
    case distraction = "distraction"
    case idle = "idle"
    case `private` = "private"
}

public enum EngagementMode: String, Codable, CaseIterable, Sendable {
    case activeCreation = "active_creation"
    case activeReading = "active_reading"
    case passiveMedia = "passive_media"
    case activeCall = "active_call"
    case trueAFK = "true_afk"
    case locked = "locked"

    public var displayLabel: String {
        switch self {
        case .activeCreation: return "Creating"
        case .activeReading: return "Reading"
        case .passiveMedia: return "Media"
        case .activeCall: return "On Call"
        case .trueAFK: return "Away"
        case .locked: return "Locked"
        }
    }
}

public enum RecoveryZone: String, Codable, Sendable {
    case green
    case amber
    case red
    case unknown

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let raw = try? container.decode(String.self) {
            self = RecoveryZone(rawValue: raw) ?? .unknown
        } else {
            self = .unknown
        }
    }
}

extension KeyedDecodingContainer {
    /// Decodes a JSON number as `Int`, accepting either `26` or `26.2` from JavaScript math.
    func decodeFlexibleInt(forKey key: Key) throws -> Int {
        if let intValue = try? decodeIfPresent(Int.self, forKey: key) {
            return intValue
        }
        if let doubleValue = try? decodeIfPresent(Double.self, forKey: key) {
            return Int(doubleValue.rounded())
        }
        if !contains(key) {
            throw DecodingError.keyNotFound(
                key,
                DecodingError.Context(
                    codingPath: codingPath,
                    debugDescription: "No value associated with key \(key.stringValue)."
                )
            )
        }
        if try decodeNil(forKey: key) {
            throw DecodingError.valueNotFound(
                Int.self,
                DecodingError.Context(
                    codingPath: codingPath + [key],
                    debugDescription: "Expected Int or Double but found null."
                )
            )
        }
        throw DecodingError.typeMismatch(
            Int.self,
            DecodingError.Context(
                codingPath: codingPath + [key],
                debugDescription: "Expected Int or Double."
            )
        )
    }

    /// Decodes a missing/`null` JSON number as `nil`, otherwise as a flexible `Int`.
    func decodeFlexibleIntIfPresent(forKey key: Key) throws -> Int? {
        guard contains(key) else { return nil }
        if try decodeNil(forKey: key) { return nil }
        return try decodeFlexibleInt(forKey: key)
    }
}

public struct DesktopStatus: Codable, Equatable, Sendable {
    public struct DesktopInfo: Codable, Equatable, Sendable {
        public let connected: Bool
        public let deviceId: String?
        public let label: String?
        public let lastSeenAt: String?
        public let activeDeviceCount: Int
        public let trackingPaused: Bool
        public let presence: String

        public init(connected: Bool, deviceId: String?, label: String?, lastSeenAt: String?, activeDeviceCount: Int, trackingPaused: Bool, presence: String) {
            self.connected = connected
            self.deviceId = deviceId
            self.label = label
            self.lastSeenAt = lastSeenAt
            self.activeDeviceCount = activeDeviceCount
            self.trackingPaused = trackingPaused
            self.presence = presence
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            connected = try container.decode(Bool.self, forKey: .connected)
            deviceId = try container.decodeIfPresent(String.self, forKey: .deviceId)
            label = try container.decodeIfPresent(String.self, forKey: .label)
            lastSeenAt = try container.decodeIfPresent(String.self, forKey: .lastSeenAt)
            activeDeviceCount = try container.decodeFlexibleInt(forKey: .activeDeviceCount)
            trackingPaused = try container.decode(Bool.self, forKey: .trackingPaused)
            presence = try container.decode(String.self, forKey: .presence)
        }
    }

    public struct WhoopInfo: Codable, Equatable, Sendable {
        public let connected: Bool
        public let isStale: Bool
        public let lastSyncedAt: String?
        public let lastSyncErrorCode: String?
        public let lastSyncError: String?

        public init(
            connected: Bool,
            isStale: Bool,
            lastSyncedAt: String?,
            lastSyncErrorCode: String?,
            lastSyncError: String? = nil
        ) {
            self.connected = connected
            self.isStale = isStale
            self.lastSyncedAt = lastSyncedAt
            self.lastSyncErrorCode = lastSyncErrorCode
            self.lastSyncError = lastSyncError
        }
    }

    public struct VitalsInfo: Codable, Equatable, Sendable {
        public let dayDate: String?
        public let recoveryScore: Double?
        public let recoveryZone: RecoveryZone
        public let hrvMs: Double?
        public let rhrBpm: Double?
        public let sleepMin: Double?
        public let sleepNeedMin: Double?
        public let sleepDebtMin: Double?
        public let deepMin: Double?
        public let sleepStart: String?
        public let sleepEnd: String?
        public let strain: Double?
        public let illnessActive: Bool
        public let isHistorical: Bool
        public let sleepNeedNapMin: Double?
        public let strainLive: Double?
        public let strainTarget: Double?
        public let strainRemaining: Double?
        public let strainTargetState: String?
        public let strainTargetN: Int?
        public let maxHrBpm: Double?
        public let dayPeakHrPct: Int?

        public init(
            dayDate: String?,
            recoveryScore: Double?,
            recoveryZone: RecoveryZone,
            hrvMs: Double?,
            rhrBpm: Double?,
            sleepMin: Double?,
            sleepNeedMin: Double?,
            sleepDebtMin: Double?,
            deepMin: Double?,
            sleepStart: String?,
            sleepEnd: String?,
            strain: Double?,
            illnessActive: Bool,
            isHistorical: Bool,
            sleepNeedNapMin: Double? = nil,
            strainLive: Double? = nil,
            strainTarget: Double? = nil,
            strainRemaining: Double? = nil,
            strainTargetState: String? = nil,
            strainTargetN: Int? = nil,
            maxHrBpm: Double? = nil,
            dayPeakHrPct: Int? = nil
        ) {
            self.dayDate = dayDate
            self.recoveryScore = recoveryScore
            self.recoveryZone = recoveryZone
            self.hrvMs = hrvMs
            self.rhrBpm = rhrBpm
            self.sleepMin = sleepMin
            self.sleepNeedMin = sleepNeedMin
            self.sleepDebtMin = sleepDebtMin
            self.deepMin = deepMin
            self.sleepStart = sleepStart
            self.sleepEnd = sleepEnd
            self.strain = strain
            self.illnessActive = illnessActive
            self.isHistorical = isHistorical
            self.sleepNeedNapMin = sleepNeedNapMin
            self.strainLive = strainLive
            self.strainTarget = strainTarget
            self.strainRemaining = strainRemaining
            self.strainTargetState = strainTargetState
            self.strainTargetN = strainTargetN
            self.maxHrBpm = maxHrBpm
            self.dayPeakHrPct = dayPeakHrPct
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            dayDate = try container.decodeIfPresent(String.self, forKey: .dayDate)
            recoveryScore = try container.decodeIfPresent(Double.self, forKey: .recoveryScore)
            recoveryZone = try container.decode(RecoveryZone.self, forKey: .recoveryZone)
            hrvMs = try container.decodeIfPresent(Double.self, forKey: .hrvMs)
            rhrBpm = try container.decodeIfPresent(Double.self, forKey: .rhrBpm)
            sleepMin = try container.decodeIfPresent(Double.self, forKey: .sleepMin)
            sleepNeedMin = try container.decodeIfPresent(Double.self, forKey: .sleepNeedMin)
            sleepDebtMin = try container.decodeIfPresent(Double.self, forKey: .sleepDebtMin)
            deepMin = try container.decodeIfPresent(Double.self, forKey: .deepMin)
            sleepStart = try container.decodeIfPresent(String.self, forKey: .sleepStart)
            sleepEnd = try container.decodeIfPresent(String.self, forKey: .sleepEnd)
            strain = try container.decodeIfPresent(Double.self, forKey: .strain)
            illnessActive = try container.decode(Bool.self, forKey: .illnessActive)
            isHistorical = try container.decode(Bool.self, forKey: .isHistorical)
            sleepNeedNapMin = try container.decodeIfPresent(Double.self, forKey: .sleepNeedNapMin)
            strainLive = try container.decodeIfPresent(Double.self, forKey: .strainLive)
            strainTarget = try container.decodeIfPresent(Double.self, forKey: .strainTarget)
            strainRemaining = try container.decodeIfPresent(Double.self, forKey: .strainRemaining)
            strainTargetState = try container.decodeIfPresent(String.self, forKey: .strainTargetState)
            strainTargetN = try container.decodeFlexibleIntIfPresent(forKey: .strainTargetN)
            maxHrBpm = try container.decodeIfPresent(Double.self, forKey: .maxHrBpm)
            dayPeakHrPct = try container.decodeFlexibleIntIfPresent(forKey: .dayPeakHrPct)
        }
    }

    public struct HydrationInfo: Codable, Equatable, Sendable {
        public let todayMl: Int
        public let goalMl: Int
        public let bottleSizeMl: Int
        public let todayBottles: Double
        public let goalBottles: Int

        public init(todayMl: Int, goalMl: Int, bottleSizeMl: Int, todayBottles: Double, goalBottles: Int) {
            self.todayMl = todayMl
            self.goalMl = goalMl
            self.bottleSizeMl = bottleSizeMl
            self.todayBottles = todayBottles
            self.goalBottles = goalBottles
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            todayMl = try container.decodeFlexibleInt(forKey: .todayMl)
            goalMl = try container.decodeFlexibleInt(forKey: .goalMl)
            bottleSizeMl = try container.decodeFlexibleInt(forKey: .bottleSizeMl)
            todayBottles = try container.decode(Double.self, forKey: .todayBottles)
            goalBottles = try container.decodeFlexibleInt(forKey: .goalBottles)
        }
    }

    public struct ActiveFocus: Codable, Equatable, Sendable {
        public let id: String
        public let kind: String
        public let subject: String
        public let mode: String
        public let plannedMin: Int?
        public let startedAt: String
        public let pausedAt: String?
        public let accumulatedMs: Int
        public let taskId: String?
        public let goalId: String?

        public init(id: String, kind: String, subject: String, mode: String, plannedMin: Int?, startedAt: String, pausedAt: String?, accumulatedMs: Int, taskId: String? = nil, goalId: String? = nil) {
            self.id = id
            self.kind = kind
            self.subject = subject
            self.mode = mode
            self.plannedMin = plannedMin
            self.startedAt = startedAt
            self.pausedAt = pausedAt
            self.accumulatedMs = accumulatedMs
            self.taskId = taskId
            self.goalId = goalId
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            kind = try container.decode(String.self, forKey: .kind)
            subject = try container.decode(String.self, forKey: .subject)
            mode = try container.decode(String.self, forKey: .mode)
            plannedMin = try container.decodeFlexibleIntIfPresent(forKey: .plannedMin)
            startedAt = try container.decode(String.self, forKey: .startedAt)
            pausedAt = try container.decodeIfPresent(String.self, forKey: .pausedAt)
            accumulatedMs = try container.decodeFlexibleInt(forKey: .accumulatedMs)
            taskId = try container.decodeIfPresent(String.self, forKey: .taskId)
            goalId = try container.decodeIfPresent(String.self, forKey: .goalId)
        }
    }

    public struct FocusInfo: Codable, Equatable, Sendable {
        public let active: ActiveFocus?
        public let elapsedSec: Int
        public let displayClock: String?
        public let remainingSec: Int?
        public let loggedMinToday: Int?

        public init(
            active: ActiveFocus?,
            elapsedSec: Int,
            displayClock: String?,
            remainingSec: Int? = nil,
            loggedMinToday: Int? = nil
        ) {
            self.active = active
            self.elapsedSec = elapsedSec
            self.displayClock = displayClock
            self.remainingSec = remainingSec
            self.loggedMinToday = loggedMinToday
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            active = try container.decodeIfPresent(ActiveFocus.self, forKey: .active)
            elapsedSec = try container.decodeFlexibleInt(forKey: .elapsedSec)
            displayClock = try container.decodeIfPresent(String.self, forKey: .displayClock)
            remainingSec = try container.decodeFlexibleIntIfPresent(forKey: .remainingSec)
            loggedMinToday = try container.decodeFlexibleIntIfPresent(forKey: .loggedMinToday)
        }
    }

    public struct OpenMitItem: Codable, Equatable, Sendable, Identifiable {
        public let id: String
        public let title: String
        public let slot: Int?

        public init(id: String, title: String, slot: Int? = nil) {
            self.id = id
            self.title = title
            self.slot = slot
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            title = try container.decode(String.self, forKey: .title)
            slot = try container.decodeFlexibleIntIfPresent(forKey: .slot)
        }
    }

    public struct TaskSummaryItem: Codable, Equatable, Sendable, Identifiable {
        public let id: String
        public let title: String
        public let isPriority: Bool
        public let slot: Int?
        public let scheduledDate: String?

        public init(
            id: String,
            title: String,
            isPriority: Bool = false,
            slot: Int? = nil,
            scheduledDate: String? = nil
        ) {
            self.id = id
            self.title = title
            self.isPriority = isPriority
            self.slot = slot
            self.scheduledDate = scheduledDate
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            id = try container.decode(String.self, forKey: .id)
            title = try container.decode(String.self, forKey: .title)
            isPriority = try container.decodeIfPresent(Bool.self, forKey: .isPriority) ?? false
            slot = try container.decodeFlexibleIntIfPresent(forKey: .slot)
            scheduledDate = try container.decodeIfPresent(String.self, forKey: .scheduledDate)
        }
    }

    public struct TasksInfo: Codable, Equatable, Sendable {
        public let openMitCount: Int
        public let openMitTitles: [String]
        public let mitPlanned: Int
        public let mitCompleted: Int
        public let openMits: [OpenMitItem]?
        public let openTasks: [TaskSummaryItem]?
        public let completedToday: [TaskSummaryItem]?
        public let openTaskCount: Int?
        public let completedTodayCount: Int?

        public init(
            openMitCount: Int,
            openMitTitles: [String],
            mitPlanned: Int,
            mitCompleted: Int,
            openMits: [OpenMitItem]? = nil,
            openTasks: [TaskSummaryItem]? = nil,
            completedToday: [TaskSummaryItem]? = nil,
            openTaskCount: Int? = nil,
            completedTodayCount: Int? = nil
        ) {
            self.openMitCount = openMitCount
            self.openMitTitles = openMitTitles
            self.mitPlanned = mitPlanned
            self.mitCompleted = mitCompleted
            self.openMits = openMits
            self.openTasks = openTasks
            self.completedToday = completedToday
            self.openTaskCount = openTaskCount
            self.completedTodayCount = completedTodayCount
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            openMitCount = try container.decodeFlexibleInt(forKey: .openMitCount)
            openMitTitles = try container.decode([String].self, forKey: .openMitTitles)
            mitPlanned = try container.decodeFlexibleInt(forKey: .mitPlanned)
            mitCompleted = try container.decodeFlexibleInt(forKey: .mitCompleted)
            openMits = try container.decodeIfPresent([OpenMitItem].self, forKey: .openMits)
            openTasks = try container.decodeIfPresent([TaskSummaryItem].self, forKey: .openTasks)
            completedToday = try container.decodeIfPresent([TaskSummaryItem].self, forKey: .completedToday)
            openTaskCount = try container.decodeFlexibleIntIfPresent(forKey: .openTaskCount)
            completedTodayCount = try container.decodeFlexibleIntIfPresent(forKey: .completedTodayCount)
        }

        /// Prefer Wave 19 `openMits`; fall back to Wave 17.5 titles without ids.
        public var resolvedOpenMits: [OpenMitItem] {
            if let openMits, !openMits.isEmpty {
                return openMits
            }
            return openMitTitles.enumerated().map { index, title in
                OpenMitItem(id: "", title: title, slot: index + 1)
            }
        }
    }

    public struct HabitItem: Codable, Equatable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let completed: Bool
        public let timeOfDay: String?
        public let exempt: Bool?

        public init(id: String, name: String, completed: Bool, timeOfDay: String? = nil, exempt: Bool? = nil) {
            self.id = id
            self.name = name
            self.completed = completed
            self.timeOfDay = timeOfDay
            self.exempt = exempt
        }

        public var isSettled: Bool {
            completed || exempt == true
        }
    }

    public struct HabitsInfo: Codable, Equatable, Sendable {
        public let remaining: Int
        public let items: [HabitItem]

        public init(remaining: Int, items: [HabitItem]) {
            self.remaining = remaining
            self.items = items
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            remaining = try container.decodeFlexibleInt(forKey: .remaining)
            items = try container.decode([HabitItem].self, forKey: .items)
        }
    }

    public struct CircadianInfo: Codable, Equatable, Sendable {
        public let localHour: Int
        public let isLateNight: Bool
        public let sleepNeedMin: Double?
        public let suggestedWindDownAt: String?
        public let lateNightScreenMin: Double
        public let guardState: String
        public let targetBedtimeAt: String?
        public let targetBedtimeState: String?
        public let sleepDebtPayoff: SleepDebtPayoff?

        enum CodingKeys: String, CodingKey {
            case localHour, isLateNight, sleepNeedMin, suggestedWindDownAt, lateNightScreenMin
            case guardState = "guard"
            case targetBedtimeAt, targetBedtimeState, sleepDebtPayoff
        }

        public init(
            localHour: Int,
            isLateNight: Bool,
            sleepNeedMin: Double?,
            suggestedWindDownAt: String?,
            lateNightScreenMin: Double,
            guardState: String,
            targetBedtimeAt: String? = nil,
            targetBedtimeState: String? = nil,
            sleepDebtPayoff: SleepDebtPayoff? = nil
        ) {
            self.localHour = localHour
            self.isLateNight = isLateNight
            self.sleepNeedMin = sleepNeedMin
            self.suggestedWindDownAt = suggestedWindDownAt
            self.lateNightScreenMin = lateNightScreenMin
            self.guardState = guardState
            self.targetBedtimeAt = targetBedtimeAt
            self.targetBedtimeState = targetBedtimeState
            self.sleepDebtPayoff = sleepDebtPayoff
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            localHour = try container.decodeFlexibleInt(forKey: .localHour)
            isLateNight = try container.decode(Bool.self, forKey: .isLateNight)
            sleepNeedMin = try container.decodeIfPresent(Double.self, forKey: .sleepNeedMin)
            suggestedWindDownAt = try container.decodeIfPresent(String.self, forKey: .suggestedWindDownAt)
            lateNightScreenMin = try container.decode(Double.self, forKey: .lateNightScreenMin)
            guardState = try container.decode(String.self, forKey: .guardState)
            targetBedtimeAt = try container.decodeIfPresent(String.self, forKey: .targetBedtimeAt)
            targetBedtimeState = try container.decodeIfPresent(String.self, forKey: .targetBedtimeState)
            sleepDebtPayoff = try container.decodeIfPresent(SleepDebtPayoff.self, forKey: .sleepDebtPayoff)
        }
    }

    public struct SleepDebtPayoff: Codable, Equatable, Sendable {
        public let debtMin: Int
        public let extraPerNight: Int
        public let nights: Int
        public let payoffBedtimeAt: String?

        public init(debtMin: Int, extraPerNight: Int, nights: Int, payoffBedtimeAt: String? = nil) {
            self.debtMin = debtMin
            self.extraPerNight = extraPerNight
            self.nights = nights
            self.payoffBedtimeAt = payoffBedtimeAt
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            debtMin = try container.decodeFlexibleInt(forKey: .debtMin)
            extraPerNight = try container.decodeFlexibleInt(forKey: .extraPerNight)
            nights = try container.decodeFlexibleInt(forKey: .nights)
            payoffBedtimeAt = try container.decodeIfPresent(String.self, forKey: .payoffBedtimeAt)
        }
    }

    public struct TopAppEntry: Codable, Equatable, Sendable {
        public let appName: String
        public let minutes: Int

        public init(appName: String, minutes: Int) {
            self.appName = appName
            self.minutes = minutes
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            appName = try container.decode(String.self, forKey: .appName)
            minutes = try container.decodeFlexibleInt(forKey: .minutes)
        }
    }

    public struct TopProjectEntry: Codable, Equatable, Sendable {
        public let project: String
        public let minutes: Int

        public init(project: String, minutes: Int) {
            self.project = project
            self.minutes = minutes
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            project = try container.decode(String.self, forKey: .project)
            minutes = try container.decodeFlexibleInt(forKey: .minutes)
        }
    }

    public struct TodayMacRollup: Codable, Equatable, Sendable {
        public let dayDate: String
        public let deepWorkMin: Double
        public let shallowMin: Double
        public let commsMin: Double
        public let callMin: Double
        public let distractionMin: Double
        public let activeMin: Double
        public let contextSwitches: Int
        public let lateNightScreenMin: Double
        public let topApps: [TopAppEntry]?
        public let microGlances: Int?
        public let avgFocusQuality: Int?
        public let creationMin: Double?
        public let readingMin: Double?
        public let passiveMediaMin: Double?
        public let topProjects: [TopProjectEntry]?

        public init(
            dayDate: String,
            deepWorkMin: Double,
            shallowMin: Double,
            commsMin: Double,
            callMin: Double,
            distractionMin: Double,
            activeMin: Double,
            contextSwitches: Int,
            lateNightScreenMin: Double,
            topApps: [TopAppEntry]? = nil,
            microGlances: Int? = nil,
            avgFocusQuality: Int? = nil,
            creationMin: Double? = nil,
            readingMin: Double? = nil,
            passiveMediaMin: Double? = nil,
            topProjects: [TopProjectEntry]? = nil
        ) {
            self.dayDate = dayDate
            self.deepWorkMin = deepWorkMin
            self.shallowMin = shallowMin
            self.commsMin = commsMin
            self.callMin = callMin
            self.distractionMin = distractionMin
            self.activeMin = activeMin
            self.contextSwitches = contextSwitches
            self.lateNightScreenMin = lateNightScreenMin
            self.topApps = topApps
            self.microGlances = microGlances
            self.avgFocusQuality = avgFocusQuality
            self.creationMin = creationMin
            self.readingMin = readingMin
            self.passiveMediaMin = passiveMediaMin
            self.topProjects = topProjects
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            dayDate = try container.decode(String.self, forKey: .dayDate)
            deepWorkMin = try container.decode(Double.self, forKey: .deepWorkMin)
            shallowMin = try container.decode(Double.self, forKey: .shallowMin)
            commsMin = try container.decode(Double.self, forKey: .commsMin)
            callMin = try container.decode(Double.self, forKey: .callMin)
            distractionMin = try container.decode(Double.self, forKey: .distractionMin)
            activeMin = try container.decode(Double.self, forKey: .activeMin)
            contextSwitches = try container.decodeFlexibleInt(forKey: .contextSwitches)
            lateNightScreenMin = try container.decode(Double.self, forKey: .lateNightScreenMin)
            topApps = try container.decodeIfPresent([TopAppEntry].self, forKey: .topApps)
            microGlances = try container.decodeFlexibleIntIfPresent(forKey: .microGlances)
            avgFocusQuality = try container.decodeFlexibleIntIfPresent(forKey: .avgFocusQuality)
            creationMin = try container.decodeIfPresent(Double.self, forKey: .creationMin)
            readingMin = try container.decodeIfPresent(Double.self, forKey: .readingMin)
            passiveMediaMin = try container.decodeIfPresent(Double.self, forKey: .passiveMediaMin)
            topProjects = try container.decodeIfPresent([TopProjectEntry].self, forKey: .topProjects)
        }
    }

    public struct WakeBriefingInfo: Codable, Equatable, Sendable {
        public let ready: Bool
        public let firstMorningSyncNeeded: Bool

        public init(ready: Bool, firstMorningSyncNeeded: Bool) {
            self.ready = ready
            self.firstMorningSyncNeeded = firstMorningSyncNeeded
        }
    }

    public struct RitualsInfo: Codable, Equatable, Sendable {
        public let morningDoneAt: String?
        public let eveningDoneAt: String?
        public let eveningWins: String?
        public let eveningOpenLoops: String?
        public let tomorrowMitDrafts: [String]?
        public let dayRating: Int?
        public let energyLevel: Int?
        public let yesterdayTomorrowMitDrafts: [String]?

        public init(
            morningDoneAt: String? = nil,
            eveningDoneAt: String? = nil,
            eveningWins: String? = nil,
            eveningOpenLoops: String? = nil,
            tomorrowMitDrafts: [String]? = nil,
            dayRating: Int? = nil,
            energyLevel: Int? = nil,
            yesterdayTomorrowMitDrafts: [String]? = nil
        ) {
            self.morningDoneAt = morningDoneAt
            self.eveningDoneAt = eveningDoneAt
            self.eveningWins = eveningWins
            self.eveningOpenLoops = eveningOpenLoops
            self.tomorrowMitDrafts = tomorrowMitDrafts
            self.dayRating = dayRating
            self.energyLevel = energyLevel
            self.yesterdayTomorrowMitDrafts = yesterdayTomorrowMitDrafts
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            morningDoneAt = try container.decodeIfPresent(String.self, forKey: .morningDoneAt)
            eveningDoneAt = try container.decodeIfPresent(String.self, forKey: .eveningDoneAt)
            eveningWins = try container.decodeIfPresent(String.self, forKey: .eveningWins)
            eveningOpenLoops = try container.decodeIfPresent(String.self, forKey: .eveningOpenLoops)
            tomorrowMitDrafts = try container.decodeIfPresent([String].self, forKey: .tomorrowMitDrafts)
            dayRating = try container.decodeFlexibleIntIfPresent(forKey: .dayRating)
            energyLevel = try container.decodeFlexibleIntIfPresent(forKey: .energyLevel)
            yesterdayTomorrowMitDrafts = try container.decodeIfPresent([String].self, forKey: .yesterdayTomorrowMitDrafts)
        }
    }

    public struct YesterdayMacRollup: Codable, Equatable, Sendable {
        public let dayDate: String
        public let deepWorkMin: Int
        public let lateNightScreenMin: Int
        public let activeMin: Int

        private enum CodingKeys: String, CodingKey {
            case dayDate, deepWorkMin, lateNightScreenMin, activeMin
        }

        public init(dayDate: String, deepWorkMin: Int, lateNightScreenMin: Int, activeMin: Int) {
            self.dayDate = dayDate
            self.deepWorkMin = deepWorkMin
            self.lateNightScreenMin = lateNightScreenMin
            self.activeMin = activeMin
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            dayDate = try container.decode(String.self, forKey: .dayDate)
            deepWorkMin = try container.decodeFlexibleInt(forKey: .deepWorkMin)
            lateNightScreenMin = try container.decodeFlexibleInt(forKey: .lateNightScreenMin)
            activeMin = try container.decodeFlexibleInt(forKey: .activeMin)
        }
    }

    public struct RecentNote: Codable, Equatable, Sendable, Identifiable {
        public let id: String
        public let text: String
        public let createdAt: String

        public init(id: String, text: String, createdAt: String) {
            self.id = id
            self.text = text
            self.createdAt = createdAt
        }
    }

    public let ok: Bool
    public let serverTime: String
    public let todayDate: String
    public let timezone: String
    public let displayName: String
    public let desktop: DesktopInfo
    public let whoop: WhoopInfo
    public let vitals: VitalsInfo
    public let hydration: HydrationInfo
    public let focus: FocusInfo
    public let tasks: TasksInfo
    public let habits: HabitsInfo
    public let todayMac: TodayMacRollup?
    public let circadian: CircadianInfo
    public let wakeBriefing: WakeBriefingInfo
    public let recentRecoveries: [RecentRecovery]?
    public let rituals: RitualsInfo?
    public let yesterdayMac: YesterdayMacRollup?
    public let recentNotes: [RecentNote]?
    public struct PreferencesInfo: Codable, Equatable, Sendable {
        public let simpleMode: Bool

        public init(simpleMode: Bool) {
            self.simpleMode = simpleMode
        }
    }

    public let scratchpadPreview: String?
    public let preferences: PreferencesInfo?

    public init(
        ok: Bool,
        serverTime: String,
        todayDate: String,
        timezone: String,
        displayName: String,
        desktop: DesktopInfo,
        whoop: WhoopInfo,
        vitals: VitalsInfo,
        hydration: HydrationInfo,
        focus: FocusInfo,
        tasks: TasksInfo,
        habits: HabitsInfo,
        todayMac: TodayMacRollup? = nil,
        circadian: CircadianInfo,
        wakeBriefing: WakeBriefingInfo,
        recentRecoveries: [RecentRecovery]? = nil,
        rituals: RitualsInfo? = nil,
        yesterdayMac: YesterdayMacRollup? = nil,
        recentNotes: [RecentNote]? = nil,
        scratchpadPreview: String? = nil,
        preferences: PreferencesInfo? = nil
    ) {
        self.ok = ok
        self.serverTime = serverTime
        self.todayDate = todayDate
        self.timezone = timezone
        self.displayName = displayName
        self.desktop = desktop
        self.whoop = whoop
        self.vitals = vitals
        self.hydration = hydration
        self.focus = focus
        self.tasks = tasks
        self.habits = habits
        self.todayMac = todayMac
        self.circadian = circadian
        self.wakeBriefing = wakeBriefing
        self.recentRecoveries = recentRecoveries
        self.rituals = rituals
        self.yesterdayMac = yesterdayMac
        self.recentNotes = recentNotes
        self.scratchpadPreview = scratchpadPreview
        self.preferences = preferences
    }
}

/// Pure snapshot of the fields that should refresh the Mac tab when a poll changes them.
public struct StatusSyncFingerprint: Equatable, Sendable {
    public let recoveryScore: Double?
    public let lastSyncedAt: String?
    public let todayBottles: Double
    public let activeFocusId: String?
    public let activeFocusPausedAt: String?
    public let activeFocusAccumulatedMs: Int?
    public let openMitCount: Int
    public let habitsRemaining: Int
    public let todayMacDeepWorkMin: Double?
    public let trackingPaused: Bool

    public init(status: DesktopStatus) {
        recoveryScore = status.vitals.recoveryScore
        lastSyncedAt = status.whoop.lastSyncedAt
        todayBottles = status.hydration.todayBottles
        activeFocusId = status.focus.active?.id
        activeFocusPausedAt = status.focus.active?.pausedAt
        activeFocusAccumulatedMs = status.focus.active?.accumulatedMs
        openMitCount = status.tasks.openMitCount
        habitsRemaining = status.habits.remaining
        todayMacDeepWorkMin = status.todayMac?.deepWorkMin
        trackingPaused = status.desktop.trackingPaused
    }
}

public typealias DesktopHabitItem = DesktopStatus.HabitItem
public typealias DesktopWhoopSummary = DesktopStatus.WhoopInfo

public struct TelemetryBlock: Codable, Equatable, Sendable {
    public let started_at: String
    public let ended_at: String
    public let duration_sec: Int
    public let category: DesktopActivityCategory
    public let app_name: String
    public let domain: String?
    public let context_switches: Int
    public let is_late_night: Bool
    public let is_lock_in: Bool?
    public let engagement_mode: EngagementMode?
    public let micro_glances: Int?
    public let focus_quality: Int?
    public let input_cadence_score: Int?
    public let project_label: String?

    public init(
        started_at: String,
        ended_at: String,
        duration_sec: Int,
        category: DesktopActivityCategory,
        app_name: String,
        domain: String?,
        context_switches: Int,
        is_late_night: Bool,
        is_lock_in: Bool? = nil,
        engagement_mode: EngagementMode? = nil,
        micro_glances: Int? = nil,
        focus_quality: Int? = nil,
        input_cadence_score: Int? = nil,
        project_label: String? = nil
    ) {
        self.started_at = started_at
        self.ended_at = ended_at
        self.duration_sec = duration_sec
        self.category = category
        self.app_name = app_name
        self.domain = domain
        self.context_switches = context_switches
        self.is_late_night = is_late_night
        self.is_lock_in = is_lock_in
        self.engagement_mode = engagement_mode
        self.micro_glances = micro_glances
        self.focus_quality = focus_quality
        self.input_cadence_score = input_cadence_score
        self.project_label = project_label
    }

    public var hasPrecisionFields: Bool {
        engagement_mode != nil || micro_glances != nil || focus_quality != nil || input_cadence_score != nil || project_label != nil
    }

    /// Strips optional v3.1 precision fields for seamless fallback against pre-v3.1 strict schemas.
    public func legacyCompatible() -> TelemetryBlock {
        TelemetryBlock(
            started_at: started_at,
            ended_at: ended_at,
            duration_sec: duration_sec,
            category: category,
            app_name: app_name,
            domain: domain,
            context_switches: context_switches,
            is_late_night: is_late_night,
            is_lock_in: is_lock_in
        )
    }
}

public struct TelemetryRequest: Codable, Equatable, Sendable {
    public let deviceId: String?
    public let sentAt: String
    public let blocks: [TelemetryBlock]
    public let isLockIn: Bool?

    public init(deviceId: String?, sentAt: String, blocks: [TelemetryBlock], isLockIn: Bool? = nil) {
        self.deviceId = deviceId
        self.sentAt = sentAt
        self.blocks = blocks
        self.isLockIn = isLockIn
    }
}

public struct TelemetryResponse: Codable, Equatable, Sendable {
    public let ok: Bool
    public let upserted: Int
    public let todayDate: String

    public init(ok: Bool, upserted: Int, todayDate: String) {
        self.ok = ok
        self.upserted = upserted
        self.todayDate = todayDate
    }
}

public struct QuickActionRequest: Codable, Equatable, Sendable {
    public let action: String
    public var id: String?
    public var amount_ml: Int?
    public var kind: String?
    public var mode: String?
    public var subject: String?
    public var plannedMin: Int?
    public var focusRating: Int?
    public var text: String?
    public var title: String?
    public var notes: String?
    public var url: String?
    public var source_app: String?
    public var day_date: String?
    public var habitId: String?
    public var completed: Bool?
    public var paused: Bool?
    public var taskId: String?
    public var done: Bool?
    public var phase: String?
    public var eveningWins: String?
    public var eveningOpenLoops: String?
    public var tomorrowMitDrafts: [String]?
    public var promoteYesterdayDrafts: Bool?
    public var dayRating: Int?
    public var energyLevel: Int?
    public var mood: String?
    public var durationMin: Int?
    public var isPriority: Bool?
    public var minutes: Int?
    public var isLockIn: Bool?
    public var presetKey: String?
    public var verifiedSec: Int?
    public var trimmedIdleSec: Int?
    public var idlePauses: Int?
    public var appBreakdown: [LockInAppSlice]?
    public var idempotencyKey: String?

    public init(
        action: String,
        id: String? = nil,
        amount_ml: Int? = nil,
        kind: String? = nil,
        mode: String? = nil,
        subject: String? = nil,
        plannedMin: Int? = nil,
        focusRating: Int? = nil,
        text: String? = nil,
        title: String? = nil,
        notes: String? = nil,
        url: String? = nil,
        source_app: String? = nil,
        day_date: String? = nil,
        habitId: String? = nil,
        completed: Bool? = nil,
        paused: Bool? = nil,
        taskId: String? = nil,
        done: Bool? = nil,
        phase: String? = nil,
        eveningWins: String? = nil,
        eveningOpenLoops: String? = nil,
        tomorrowMitDrafts: [String]? = nil,
        promoteYesterdayDrafts: Bool? = nil,
        dayRating: Int? = nil,
        energyLevel: Int? = nil,
        mood: String? = nil,
        durationMin: Int? = nil,
        isPriority: Bool? = nil,
        minutes: Int? = nil,
        isLockIn: Bool? = nil,
        presetKey: String? = nil,
        verifiedSec: Int? = nil,
        trimmedIdleSec: Int? = nil,
        idlePauses: Int? = nil,
        appBreakdown: [LockInAppSlice]? = nil,
        idempotencyKey: String? = nil
    ) {
        self.action = action
        self.id = id
        self.amount_ml = amount_ml
        self.kind = kind
        self.mode = mode
        self.subject = subject
        self.plannedMin = plannedMin
        self.focusRating = focusRating
        self.text = text
        self.title = title
        self.notes = notes
        self.url = url
        self.source_app = source_app
        self.day_date = day_date
        self.habitId = habitId
        self.completed = completed
        self.paused = paused
        self.taskId = taskId
        self.done = done
        self.phase = phase
        self.eveningWins = eveningWins
        self.eveningOpenLoops = eveningOpenLoops
        self.tomorrowMitDrafts = tomorrowMitDrafts
        self.promoteYesterdayDrafts = promoteYesterdayDrafts
        self.dayRating = dayRating
        self.energyLevel = energyLevel
        self.mood = mood
        self.durationMin = durationMin
        self.isPriority = isPriority
        self.minutes = minutes
        self.isLockIn = isLockIn
        self.presetKey = presetKey
        self.verifiedSec = verifiedSec
        self.trimmedIdleSec = trimmedIdleSec
        self.idlePauses = idlePauses
        self.appBreakdown = appBreakdown
        self.idempotencyKey = idempotencyKey
    }
}

public struct QuickActionResponse: Codable, Equatable, Sendable {
    public let ok: Bool
    public let action: String
    public let status: DesktopStatus?
    public let error: String?
    public let code: String?

    public init(ok: Bool, action: String, status: DesktopStatus?, error: String? = nil, code: String? = nil) {
        self.ok = ok
        self.action = action
        self.status = status
        self.error = error
        self.code = code
    }
}

public struct DayMarkdownResponse: Codable, Equatable, Sendable {
    public let ok: Bool
    public let dayDate: String
    public let markdown: String

    public init(ok: Bool, dayDate: String, markdown: String) {
        self.ok = ok
        self.dayDate = dayDate
        self.markdown = markdown
    }
}

public struct DesktopSearchResult: Codable, Equatable, Sendable, Identifiable {
    public let id: String
    public let kind: String
    public let title: String
    public let subtitle: String?
    public let href: String
    public let badge: String?
    public let date: String?

    public init(
        id: String,
        kind: String,
        title: String,
        subtitle: String? = nil,
        href: String,
        badge: String? = nil,
        date: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.subtitle = subtitle
        self.href = href
        self.badge = badge
        self.date = date
    }

    public var kindBadge: String {
        let raw = (badge?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? badge!
            : kind
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "Result" }
        return trimmed.prefix(1).uppercased() + trimmed.dropFirst()
    }
}

public struct DesktopSearchResponse: Codable, Equatable, Sendable {
    public let ok: Bool
    public let query: String
    public let results: [DesktopSearchResult]

    public init(ok: Bool, query: String, results: [DesktopSearchResult]) {
        self.ok = ok
        self.query = query
        self.results = results
    }
}

public struct DesktopSessionCredentials: Codable, Equatable, Sendable {
    public let deviceId: String
    public let label: String
    public let accessToken: String
    public let refreshToken: String?
    public let expiresAt: TimeInterval?

    public init(deviceId: String, label: String, accessToken: String, refreshToken: String? = nil, expiresAt: TimeInterval?) {
        self.deviceId = deviceId
        self.label = label
        self.accessToken = accessToken
        self.refreshToken = refreshToken
        self.expiresAt = expiresAt
    }
}

public enum ScreenRecordingPermissionState: String, Equatable, Sendable {
    case granted
    case needsRelaunchAfterGrant
    case missing
}

public enum CodeSigningStatus: Equatable, Sendable {
    case signed(authority: String)
    case adHoc
    case unknown
}

public struct PermissionSnapshot: Equatable, Sendable {
    public let notificationsGranted: Bool
    public let screenRecordingGranted: Bool
    public let accessibilityGranted: Bool
    public let launchAtLoginEnabled: Bool
    public let screenRecordingState: ScreenRecordingPermissionState
    public let signingStatus: CodeSigningStatus

    public var screenRecordingNeedsRelaunch: Bool {
        screenRecordingState == .needsRelaunchAfterGrant
    }

    public init(
        notificationsGranted: Bool,
        screenRecordingGranted: Bool,
        accessibilityGranted: Bool,
        launchAtLoginEnabled: Bool,
        screenRecordingState: ScreenRecordingPermissionState? = nil,
        signingStatus: CodeSigningStatus = .unknown
    ) {
        self.notificationsGranted = notificationsGranted
        self.screenRecordingGranted = screenRecordingGranted
        self.accessibilityGranted = accessibilityGranted
        self.launchAtLoginEnabled = launchAtLoginEnabled
        self.screenRecordingState = screenRecordingState ?? (screenRecordingGranted ? .granted : .missing)
        self.signingStatus = signingStatus
    }
}

public struct LiveSampleSnapshot: Equatable, Sendable {
    public let category: DesktopActivityCategory
    public let appName: String
    public let domain: String?
    public let isCall: Bool
    public let isIdle: Bool
    public let continuousActiveSec: Int
    public let continuousDistractionSec: Int
    public let engagementMode: EngagementMode?
    public let focusQuality: Int?
    public let projectLabel: String?
    public let microGlances: Int?

    public init(
        category: DesktopActivityCategory,
        appName: String,
        domain: String?,
        isCall: Bool,
        isIdle: Bool,
        continuousActiveSec: Int,
        continuousDistractionSec: Int,
        engagementMode: EngagementMode? = nil,
        focusQuality: Int? = nil,
        projectLabel: String? = nil,
        microGlances: Int? = nil
    ) {
        self.category = category
        self.appName = appName
        self.domain = domain
        self.isCall = isCall
        self.isIdle = isIdle
        self.continuousActiveSec = continuousActiveSec
        self.continuousDistractionSec = continuousDistractionSec
        self.engagementMode = engagementMode
        self.focusQuality = focusQuality
        self.projectLabel = projectLabel
        self.microGlances = microGlances
    }
}

public struct CustomCategoryRule: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public var pattern: String
    public var category: DesktopActivityCategory

    public init(id: String = UUID().uuidString, pattern: String, category: DesktopActivityCategory) {
        self.id = id
        self.pattern = pattern
        self.category = category
    }
}

public struct DesktopResourceDiagnostics: Sendable, Equatable {
    public let hostMemoryMB: Double
    public let webkitMemoryMB: Double
    public let webkitProcessCount: Int
    public let webLifecycleState: String
    public let lastHibernatedAt: Date?
    public let lastAuthWakeAt: Date?
    public let lastTokenRenewAt: Date?
    public let lastTokenRenewSource: String?
    public let appNapAllowed: Bool
    public let lowPowerMode: Bool
    public let thermalState: String
    public let pollIntervalSec: Int
    public let sensorModeLabel: String

    public init(
        hostMemoryMB: Double,
        webkitMemoryMB: Double,
        webkitProcessCount: Int,
        webLifecycleState: String,
        lastHibernatedAt: Date?,
        lastAuthWakeAt: Date?,
        lastTokenRenewAt: Date?,
        lastTokenRenewSource: String?,
        appNapAllowed: Bool,
        lowPowerMode: Bool,
        thermalState: String,
        pollIntervalSec: Int,
        sensorModeLabel: String
    ) {
        self.hostMemoryMB = hostMemoryMB
        self.webkitMemoryMB = webkitMemoryMB
        self.webkitProcessCount = webkitProcessCount
        self.webLifecycleState = webLifecycleState
        self.lastHibernatedAt = lastHibernatedAt
        self.lastAuthWakeAt = lastAuthWakeAt
        self.lastTokenRenewAt = lastTokenRenewAt
        self.lastTokenRenewSource = lastTokenRenewSource
        self.appNapAllowed = appNapAllowed
        self.lowPowerMode = lowPowerMode
        self.thermalState = thermalState
        self.pollIntervalSec = pollIntervalSec
        self.sensorModeLabel = sensorModeLabel
    }
}

public struct DesktopDiagnosticsSnapshot: Equatable, Sendable {
    public let paired: Bool
    public let deviceId: String
    public let deviceLabel: String
    public let trackingPaused: Bool
    public let pendingQueueCount: Int
    public let lastUploadedAt: Date?
    public let lastUploadError: String?
    public let lastPolledAt: Date?
    public let currentSample: LiveSampleSnapshot?
    public let resources: DesktopResourceDiagnostics?
    public let statusIsStale: Bool
    public let lastStatusCachedAt: Date?

    public init(
        paired: Bool,
        deviceId: String,
        deviceLabel: String,
        trackingPaused: Bool,
        pendingQueueCount: Int,
        lastUploadedAt: Date?,
        lastUploadError: String?,
        lastPolledAt: Date?,
        currentSample: LiveSampleSnapshot?,
        resources: DesktopResourceDiagnostics? = nil,
        statusIsStale: Bool = false,
        lastStatusCachedAt: Date? = nil
    ) {
        self.paired = paired
        self.deviceId = deviceId
        self.deviceLabel = deviceLabel
        self.trackingPaused = trackingPaused
        self.pendingQueueCount = pendingQueueCount
        self.lastUploadedAt = lastUploadedAt
        self.lastUploadError = lastUploadError
        self.lastPolledAt = lastPolledAt
        self.currentSample = currentSample
        self.resources = resources
        self.statusIsStale = statusIsStale
        self.lastStatusCachedAt = lastStatusCachedAt
    }
}

public struct RecentRecovery: Codable, Equatable, Sendable {
    public let dayDate: String
    public let score: Double?
    public let zone: RecoveryZone

    public init(dayDate: String, score: Double?, zone: RecoveryZone) {
        self.dayDate = dayDate
        self.score = score
        self.zone = zone
    }
}

public enum MenuBarStyle: String, Codable, CaseIterable, Sendable {
    case full
    case compact
    case minimal
}

public enum HotKeySlot: String, Codable, CaseIterable, Sendable {
    case spotlight
    case ocr
    case bottle
    case focus
    case regionOCR
}

public struct HotKeyEnablement: Equatable, Sendable {
    public var masterEnabled: Bool
    public var spotlight: Bool
    public var ocr: Bool
    public var bottle: Bool
    public var focus: Bool
    public var regionOCR: Bool

    public static let allEnabled = HotKeyEnablement(
        masterEnabled: true,
        spotlight: true,
        ocr: true,
        bottle: true,
        focus: true,
        regionOCR: true
    )

    public init(
        masterEnabled: Bool,
        spotlight: Bool,
        ocr: Bool,
        bottle: Bool,
        focus: Bool,
        regionOCR: Bool = true
    ) {
        self.masterEnabled = masterEnabled
        self.spotlight = spotlight
        self.ocr = ocr
        self.bottle = bottle
        self.focus = focus
        self.regionOCR = regionOCR
    }

    public func isEnabled(_ slot: HotKeySlot) -> Bool {
        guard masterEnabled else { return false }
        switch slot {
        case .spotlight: return spotlight
        case .ocr: return ocr
        case .bottle: return bottle
        case .focus: return focus
        case .regionOCR: return regionOCR
        }
    }
}

public enum OCRDestinationChoice: String, Codable, CaseIterable, Sendable {
    case ask
    case vault
    case journal
    case task

    public var title: String {
        switch self {
        case .ask: return "Ask every time"
        case .vault: return "Vault"
        case .journal: return "Journal"
        case .task: return "Task"
        }
    }

    public var resolvedDestination: OCRDestination? {
        switch self {
        case .ask: return nil
        case .vault: return .vault
        case .journal: return .journal
        case .task: return .task
        }
    }
}

extension HUDTitleFormatter {
    /// Mac deep-work minutes not yet logged as a Focus session. Never invents a negative harvest.
    public static func unloggedDeepWorkMinutes(status: DesktopStatus) -> Int {
        let macDeep = Int((status.todayMac?.deepWorkMin ?? 0).rounded())
        let logged = status.focus.loggedMinToday ?? 0
        return max(0, macDeep - logged)
    }

    public static func recoveryBlockBudgetCopy(zone: RecoveryZone) -> String? {
        switch zone {
        case .green: return "Green · 2–3 deep blocks"
        case .amber: return "Amber · 1–2 steady blocks"
        case .red: return "Red · light blocks only"
        case .unknown: return nil
        }
    }

    public static func macEveningSummary(todayMac: DesktopStatus.TodayMacRollup) -> String {
        let deep = formatMacDuration(minutes: todayMac.deepWorkMin)
        let late = Int(todayMac.lateNightScreenMin.rounded())
        return "Mac saw \(deep) deep work · \(late)m late-night"
    }
}

public struct PresentationSnapshot: Equatable, Sendable {
    public let isFullscreen: Bool
    public let isScreenSharing: Bool
    public let isCall: Bool
    public let isScreenLocked: Bool

    public var shouldSuppressInterruptions: Bool {
        isFullscreen || isScreenSharing || isCall || isScreenLocked
    }

    public init(isFullscreen: Bool, isScreenSharing: Bool, isCall: Bool, isScreenLocked: Bool) {
        self.isFullscreen = isFullscreen
        self.isScreenSharing = isScreenSharing
        self.isCall = isCall
        self.isScreenLocked = isScreenLocked
    }

    public static let clear = PresentationSnapshot(
        isFullscreen: false,
        isScreenSharing: false,
        isCall: false,
        isScreenLocked: false
    )
}

public struct DesktopSnapUploadRequest: Encodable, Equatable, Sendable {
    public let id: String?
    public let dayDate: String
    public let capturedAt: String
    public let sourceApp: String
    public let domain: String?
    public let note: String
    public let ocrExcerpt: String?
    public let destination: String
    public let width: Int
    public let height: Int
    public let mimeType: String
    public let imageBase64: String
    public let ocrBoxes: [NormalizedOCRBox]?
    public let dhash: String?
    public let clusterId: String?

    public init(
        id: String? = nil,
        dayDate: String,
        capturedAt: String,
        sourceApp: String,
        domain: String? = nil,
        note: String = "",
        ocrExcerpt: String? = nil,
        destination: String = "journal",
        width: Int = 0,
        height: Int = 0,
        mimeType: String = "image/jpeg",
        imageBase64: String,
        ocrBoxes: [NormalizedOCRBox]? = nil,
        dhash: String? = nil,
        clusterId: String? = nil
    ) {
        self.id = id
        self.dayDate = dayDate
        self.capturedAt = capturedAt
        self.sourceApp = sourceApp
        self.domain = domain
        self.note = note
        self.ocrExcerpt = ocrExcerpt
        self.destination = destination
        self.width = width
        self.height = height
        self.mimeType = mimeType
        self.imageBase64 = imageBase64
        self.ocrBoxes = ocrBoxes
        self.dhash = dhash
        self.clusterId = clusterId
    }
}

public struct DesktopSnapRemoteItem: Decodable, Equatable, Sendable, Identifiable {
    public let id: String
    public let dayDate: String
    public let capturedAt: String
    public let sourceApp: String
    public let domain: String?
    public let note: String
    public let ocrExcerpt: String?
    public let destination: String
    public let mimeType: String
    public let width: Int
    public let height: Int
    public let byteSize: Int
    public let imageUrl: String
}

public struct DesktopSnapUploadResponse: Decodable, Equatable, Sendable {
    public let ok: Bool
    public let snap: DesktopSnapRemoteItem?
    public let error: String?

    public init(ok: Bool, snap: DesktopSnapRemoteItem? = nil, error: String? = nil) {
        self.ok = ok
        self.snap = snap
        self.error = error
    }
}
