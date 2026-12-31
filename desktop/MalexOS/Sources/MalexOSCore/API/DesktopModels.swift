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

public enum RecoveryZone: String, Codable, Sendable {
    case green
    case amber
    case red
    case unknown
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
    }

    public struct WhoopInfo: Codable, Equatable, Sendable {
        public let connected: Bool
        public let isStale: Bool
        public let lastSyncedAt: String?
        public let lastSyncErrorCode: String?

        public init(connected: Bool, isStale: Bool, lastSyncedAt: String?, lastSyncErrorCode: String?) {
            self.connected = connected
            self.isStale = isStale
            self.lastSyncedAt = lastSyncedAt
            self.lastSyncErrorCode = lastSyncErrorCode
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
    }

    public struct TasksInfo: Codable, Equatable, Sendable {
        public let openMitCount: Int
        public let openMitTitles: [String]
        public let mitPlanned: Int
        public let mitCompleted: Int
        public let openMits: [OpenMitItem]?

        public init(
            openMitCount: Int,
            openMitTitles: [String],
            mitPlanned: Int,
            mitCompleted: Int,
            openMits: [OpenMitItem]? = nil
        ) {
            self.openMitCount = openMitCount
            self.openMitTitles = openMitTitles
            self.mitPlanned = mitPlanned
            self.mitCompleted = mitCompleted
            self.openMits = openMits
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

        public init(id: String, name: String, completed: Bool, timeOfDay: String? = nil) {
            self.id = id
            self.name = name
            self.completed = completed
            self.timeOfDay = timeOfDay
        }
    }

    public struct HabitsInfo: Codable, Equatable, Sendable {
        public let remaining: Int
        public let items: [HabitItem]

        public init(remaining: Int, items: [HabitItem]) {
            self.remaining = remaining
            self.items = items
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
    }

    public struct TopAppEntry: Codable, Equatable, Sendable {
        public let appName: String
        public let minutes: Int

        public init(appName: String, minutes: Int) {
            self.appName = appName
            self.minutes = minutes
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
            topApps: [TopAppEntry]? = nil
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

    public init(ok: Bool, serverTime: String, todayDate: String, timezone: String, displayName: String, desktop: DesktopInfo, whoop: WhoopInfo, vitals: VitalsInfo, hydration: HydrationInfo, focus: FocusInfo, tasks: TasksInfo, habits: HabitsInfo, todayMac: TodayMacRollup? = nil, circadian: CircadianInfo, wakeBriefing: WakeBriefingInfo, recentRecoveries: [RecentRecovery]? = nil) {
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
    }
}

public struct TelemetryBlock: Codable, Equatable, Sendable {
    public let started_at: String
    public let ended_at: String
    public let duration_sec: Int
    public let category: DesktopActivityCategory
    public let app_name: String
    public let domain: String?
    public let context_switches: Int
    public let is_late_night: Bool

    public init(started_at: String, ended_at: String, duration_sec: Int, category: DesktopActivityCategory, app_name: String, domain: String?, context_switches: Int, is_late_night: Bool) {
        self.started_at = started_at
        self.ended_at = ended_at
        self.duration_sec = duration_sec
        self.category = category
        self.app_name = app_name
        self.domain = domain
        self.context_switches = context_switches
        self.is_late_night = is_late_night
    }
}

public struct TelemetryRequest: Codable, Equatable, Sendable {
    public let deviceId: String?
    public let sentAt: String
    public let blocks: [TelemetryBlock]

    public init(deviceId: String?, sentAt: String, blocks: [TelemetryBlock]) {
        self.deviceId = deviceId
        self.sentAt = sentAt
        self.blocks = blocks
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
        done: Bool? = nil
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

public struct PermissionSnapshot: Equatable, Sendable {
    public let notificationsGranted: Bool
    public let screenRecordingGranted: Bool
    public let accessibilityGranted: Bool
    public let launchAtLoginEnabled: Bool

    public init(notificationsGranted: Bool, screenRecordingGranted: Bool, accessibilityGranted: Bool, launchAtLoginEnabled: Bool) {
        self.notificationsGranted = notificationsGranted
        self.screenRecordingGranted = screenRecordingGranted
        self.accessibilityGranted = accessibilityGranted
        self.launchAtLoginEnabled = launchAtLoginEnabled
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

    public init(category: DesktopActivityCategory, appName: String, domain: String?, isCall: Bool, isIdle: Bool, continuousActiveSec: Int, continuousDistractionSec: Int) {
        self.category = category
        self.appName = appName
        self.domain = domain
        self.isCall = isCall
        self.isIdle = isIdle
        self.continuousActiveSec = continuousActiveSec
        self.continuousDistractionSec = continuousDistractionSec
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
}

public struct HotKeyEnablement: Equatable, Sendable {
    public var masterEnabled: Bool
    public var spotlight: Bool
    public var ocr: Bool
    public var bottle: Bool
    public var focus: Bool

    public static let allEnabled = HotKeyEnablement(
        masterEnabled: true,
        spotlight: true,
        ocr: true,
        bottle: true,
        focus: true
    )

    public init(masterEnabled: Bool, spotlight: Bool, ocr: Bool, bottle: Bool, focus: Bool) {
        self.masterEnabled = masterEnabled
        self.spotlight = spotlight
        self.ocr = ocr
        self.bottle = bottle
        self.focus = focus
    }

    public func isEnabled(_ slot: HotKeySlot) -> Bool {
        guard masterEnabled else { return false }
        switch slot {
        case .spotlight: return spotlight
        case .ocr: return ocr
        case .bottle: return bottle
        case .focus: return focus
        }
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
