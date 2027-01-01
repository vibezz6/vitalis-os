import AppKit
import Foundation
import MalexOSCore

enum Wave19HUDTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("DesktopStatus decodes Wave 19 fields and keeps Wave 17.5 payloads compatible") {
            let wave19 = try JSONDecoder().decode(DesktopStatus.self, from: wave19JSON.data(using: .utf8)!)
            try t.expectEqual(wave19.vitals.sleepNeedNapMin, 22)
            try t.expectEqual(wave19.vitals.strainLive, 8.1)
            try t.expectEqual(wave19.vitals.strainTarget, 11.5)
            try t.expectEqual(wave19.vitals.strainRemaining, 3.4)
            try t.expectEqual(wave19.vitals.strainTargetState, "ready")
            try t.expectEqual(wave19.vitals.strainTargetN, 14)
            try t.expectEqual(wave19.vitals.maxHrBpm, 188)
            try t.expectEqual(wave19.vitals.dayPeakHrPct, 81)
            try t.expectEqual(wave19.tasks.openMits?.count, 2)
            try t.expectEqual(wave19.tasks.openMits?.first?.title, "Write sprint notes")
            try t.expectEqual(wave19.tasks.openMits?.first?.slot, 1)
            try t.expectEqual(wave19.habits.items.first?.timeOfDay, "morning")
            try t.expectEqual(wave19.focus.remainingSec, -75)
            try t.expectEqual(wave19.focus.loggedMinToday, 40)
            try t.expectEqual(wave19.circadian.targetBedtimeAt, "2026-12-31T03:45:00.000Z")
            try t.expectEqual(wave19.circadian.targetBedtimeState, "ready")
            try t.expectEqual(wave19.circadian.sleepDebtPayoff?.debtMin, 36)
            try t.expectEqual(wave19.circadian.sleepDebtPayoff?.extraPerNight, 12)
            try t.expectEqual(wave19.circadian.sleepDebtPayoff?.nights, 3)
            try t.expectEqual(wave19.todayMac?.topApps?.first?.appName, "Xcode")
            try t.expectEqual(wave19.todayMac?.topApps?.first?.minutes, 84)

            let legacy = try JSONDecoder().decode(DesktopStatus.self, from: wave175JSON.data(using: .utf8)!)
            try t.expect(legacy.vitals.sleepNeedNapMin == nil)
            try t.expect(legacy.vitals.strainLive == nil)
            try t.expect(legacy.vitals.strainTarget == nil)
            try t.expect(legacy.vitals.strainRemaining == nil)
            try t.expect(legacy.vitals.strainTargetState == nil)
            try t.expect(legacy.tasks.openMits == nil)
            try t.expect(legacy.habits.items.first?.timeOfDay == nil)
            try t.expect(legacy.focus.remainingSec == nil)
            try t.expect(legacy.focus.loggedMinToday == nil)
            try t.expect(legacy.circadian.targetBedtimeAt == nil)
            try t.expect(legacy.circadian.targetBedtimeState == nil)
            try t.expect(legacy.circadian.sleepDebtPayoff == nil)
            try t.expect(legacy.todayMac == nil)
            try t.expectEqual(legacy.tasks.openMitTitles, ["Write sprint notes", "Review recovery"])
        }

        t.test("QuickActionRequest encodes complete_task, hydrate_undo, focus_start taskId, and rated focus_stop") {
            let complete = try encodeObject(QuickActionRequest(
                action: "complete_task",
                taskId: "11111111-1111-4111-8111-111111111111",
                done: true
            ))
            try t.expect(complete["action"] as? String == "complete_task")
            try t.expect(complete["taskId"] as? String == "11111111-1111-4111-8111-111111111111")
            try t.expect(complete["done"] as? Bool == true)

            let undo = try encodeObject(QuickActionRequest(action: "hydrate_undo"))
            try t.expect(undo["action"] as? String == "hydrate_undo")

            let start = try encodeObject(QuickActionRequest(
                action: "focus_start",
                kind: "deep_work",
                mode: "pomodoro",
                subject: "Write sprint notes",
                plannedMin: 25,
                taskId: "22222222-2222-4222-8222-222222222222"
            ))
            try t.expect(start["action"] as? String == "focus_start")
            try t.expect(start["taskId"] as? String == "22222222-2222-4222-8222-222222222222")
            try t.expect(
                (start["plannedMin"] as? NSNumber)?.intValue == 25 || start["plannedMin"] as? Int == 25
            )

            let stop = try encodeObject(QuickActionRequest(action: "focus_stop", focusRating: 4))
            try t.expect(stop["action"] as? String == "focus_stop")
            try t.expect(
                (stop["focusRating"] as? NSNumber)?.intValue == 4 || stop["focusRating"] as? Int == 4
            )
        }

        t.test("formatFocusDisplayClock keeps stopwatch elapsed and counts pomodoro remaining then overtime") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            let stopwatch = DesktopStatus.ActiveFocus(
                id: "focus-stopwatch",
                kind: "deep_work",
                subject: "Deep work",
                mode: "stopwatch",
                plannedMin: nil,
                startedAt: iso(now.addingTimeInterval(-1450)),
                pausedAt: nil,
                accumulatedMs: 0
            )
            let stopwatchClock = HUDTitleFormatter.formatFocusDisplayClock(focus: stopwatch, now: now)
            try t.expectEqual(stopwatchClock.clock, "24:10")
            try t.expect(!stopwatchClock.isOvertime)

            let pomodoro = DesktopStatus.ActiveFocus(
                id: "focus-pomo",
                kind: "deep_work",
                subject: "Deep work",
                mode: "pomodoro",
                plannedMin: 25,
                startedAt: iso(now.addingTimeInterval(-90)),
                pausedAt: nil,
                accumulatedMs: 0
            )
            let remaining = HUDTitleFormatter.formatFocusDisplayClock(focus: pomodoro, now: now)
            try t.expectEqual(remaining.clock, "23:30")
            try t.expect(!remaining.isOvertime)

            let overtime = DesktopStatus.ActiveFocus(
                id: "focus-over",
                kind: "deep_work",
                subject: "Deep work",
                mode: "countdown",
                plannedMin: 25,
                startedAt: iso(now.addingTimeInterval(-(25 * 60 + 75))),
                pausedAt: nil,
                accumulatedMs: 0
            )
            let overtimeClock = HUDTitleFormatter.formatFocusDisplayClock(focus: overtime, now: now)
            try t.expectEqual(overtimeClock.clock, "+01:15")
            try t.expect(overtimeClock.isOvertime)
        }

        t.test("Full attributedTitle shows strain remaining, evening bedtime, MIT counts, and stale badge") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            let bedtime = iso(now.addingTimeInterval(75 * 60))
            var status = makeStatus(
                recoveryScore: 78,
                todayBottles: 4,
                goalBottles: 7,
                focus: nil,
                localHour: 19,
                strainRemaining: 3.4,
                strainTargetState: "ready",
                strainLive: 8.1,
                strainTarget: 11.5,
                openMitCount: 2,
                habitsRemaining: 3,
                isStale: true,
                targetBedtimeAt: bedtime,
                targetBedtimeState: "ready"
            )

            let title = HUDTitleFormatter.attributedTitle(status: status, now: now, style: .full, showExtras: true)
            try t.expect(title.string.contains("3.4 left"), "provisional/ready strain remaining should appear")
            try t.expect(title.string.contains("bed 1h 15m"), "evening bedtime countdown should appear")
            try t.expect(title.string.contains("2 MIT"), "MIT count should appear when idle")
            try t.expect(title.string.contains("3 left"), "habit remaining count should appear when idle")
            try t.expect(title.string.contains("stale"), "stale WHOOP badge should appear")

            let bedtimeRange = (title.string as NSString).range(of: "bed 1h 15m")
            try t.expect(bedtimeRange.location != NSNotFound)
            let color = title.attribute(.foregroundColor, at: bedtimeRange.location, effectiveRange: nil) as? NSColor
            try t.expect(color != nil)
            let expected = HUDTitleFormatter.color(hex: HUDTitleFormatter.sleepIndigoHex)
            try t.expect(colorsMatch(color, expected), "bedtime token must use sleep indigo #818CF8")

            status = makeStatus(
                recoveryScore: 78,
                todayBottles: 4,
                goalBottles: 7,
                focus: nil,
                localHour: 19,
                strainRemaining: nil,
                strainTargetState: "locked",
                strainLive: 8.1,
                strainTarget: nil,
                openMitCount: 0,
                habitsRemaining: 0,
                isStale: false,
                targetBedtimeAt: nil,
                targetBedtimeState: "locked"
            )
            let locked = HUDTitleFormatter.plainTitle(status: status, now: now, style: .full, showExtras: true)
            try t.expect(!locked.contains("left"), "locked strain target must hide remaining")
            try t.expectEqual(locked, "● 78% · 4/7")

            let compact = HUDTitleFormatter.plainTitle(status: status, now: now, style: .compact, showExtras: true)
            try t.expectEqual(compact, "● 78%")
        }

        t.test("FocusIdleController auto-pauses idle focus, ignores manual pause and calls, and notifies on return") {
            try MainActor.assumeIsolated {
                let box = IdleTestBox()
                let now = Date(timeIntervalSince1970: 1_767_200_000)
                let controller = FocusIdleController(
                    autoPauseProvider: { true },
                    hasCredentialsProvider: { true },
                    onPauseFocus: {
                        box.pauseCount += 1
                        return true
                    },
                    onNotifyResume: {
                        box.notifyCount += 1
                    },
                    nowProvider: { box.now }
                )
                box.now = now

                let running = makeStatus(
                    recoveryScore: 78,
                    todayBottles: 4,
                    goalBottles: 7,
                    focus: makeFocus(pausedAt: nil)
                )
                controller.handleStatus(running)
                controller.handleSample(idleSample(isCall: false), status: running)
                try t.expect(waitUntil(timeout: 1) { box.pauseCount == 1 }, "idle should auto-pause running focus")
                try t.expect(controller.isPausedByIdle)

                let paused = makeStatus(
                    recoveryScore: 78,
                    todayBottles: 4,
                    goalBottles: 7,
                    focus: makeFocus(pausedAt: iso(now))
                )
                controller.handleStatus(paused)
                controller.handleSample(activeSample(), status: paused)
                try t.expectEqual(box.notifyCount, 1, "return within 60m should notify resume")

                let manual = FocusIdleController(
                    autoPauseProvider: { true },
                    hasCredentialsProvider: { true },
                    onPauseFocus: {
                        box.manualPauseCount += 1
                        return true
                    },
                    onNotifyResume: {},
                    nowProvider: { now }
                )
                let manuallyPaused = makeStatus(
                    recoveryScore: 78,
                    todayBottles: 4,
                    goalBottles: 7,
                    focus: makeFocus(pausedAt: iso(now))
                )
                manual.handleSample(idleSample(isCall: false), status: manuallyPaused)
                try t.expectEqual(box.manualPauseCount, 0, "must never hijack a manually paused session")
                try t.expect(!manual.isPausedByIdle)

                let callController = FocusIdleController(
                    autoPauseProvider: { true },
                    hasCredentialsProvider: { true },
                    onPauseFocus: {
                        box.callPauseCount += 1
                        return true
                    },
                    onNotifyResume: {},
                    nowProvider: { now }
                )
                callController.handleSample(idleSample(isCall: true), status: running)
                try t.expectEqual(box.callPauseCount, 0, "calls must not auto-pause focus")
            }
        }

        t.test("StatusCacheStore round-trips DesktopStatus and StatusPoller keeps last-known status offline") {
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("malexos-wave19-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }

            let fileURL = folder.appendingPathComponent("last-status.json")
            let store = StatusCacheStore(fileURL: fileURL)
            var fixedCalendar = Calendar(identifier: .gregorian)
            fixedCalendar.timeZone = TimeZone(identifier: "America/New_York")!
            let fixedNow = fixedCalendar.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: 12))!
            let cachedAt = fixedNow.addingTimeInterval(-120)
            let status = makeStatus(recoveryScore: 78, todayBottles: 4, goalBottles: 7, todayDate: "2026-12-31")
            store.save(status, cachedAt: cachedAt)
            let loaded = store.load()
            try t.expect(loaded != nil)
            try t.expectEqual(loaded?.status.vitals.recoveryScore, 78)
            try t.expectEqual(loaded?.status.hydration.todayBottles, 4)
            try t.expectEqual(loaded?.cachedAt.timeIntervalSince1970 ?? 0, cachedAt.timeIntervalSince1970, accuracy: 1)

            try MainActor.assumeIsolated {
                let api = OfflineStubAPI()
                let poller = StatusPoller(api: api, cache: store, nowProvider: { fixedNow })
                poller.start()
                try t.expect(poller.latestStatus != nil, "start() must load cached status immediately")
                try t.expectEqual(poller.latestStatus?.vitals.recoveryScore, 78)
                try t.expect(waitUntil(timeout: 2) { poller.isStale && poller.latestStatus != nil })
                try t.expectEqual(poller.latestStatus?.hydration.goalBottles, 7)
                poller.stop()
            }
        }

        t.test("StatusCacheStore rejects yesterday cache so next-day offline HUD never paints stale bottles or MITs") {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(identifier: "America/New_York")!
            let now = calendar.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: 9))!

            let yesterday = makeStatus(
                recoveryScore: 61,
                todayBottles: 9,
                goalBottles: 7,
                openMitCount: 3,
                todayDate: "2026-12-30"
            )
            try t.expect(
                !StatusCacheStore.isFreshForCurrentDay(status: yesterday, now: now),
                "yesterday 2026-12-30 must be rejected when now is 2026-12-31"
            )

            let today = makeStatus(
                recoveryScore: 78,
                todayBottles: 4,
                goalBottles: 7,
                openMitCount: 2,
                todayDate: "2026-12-31"
            )
            try t.expect(StatusCacheStore.isFreshForCurrentDay(status: today, now: now))

            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("malexos-wave19-day-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }

            let store = StatusCacheStore(fileURL: folder.appendingPathComponent("last-status.json"))
            store.save(yesterday, cachedAt: now.addingTimeInterval(-12 * 3600))
            try t.expect(store.load() != nil, "raw load still round-trips the persisted payload")
            try t.expect(store.loadIfCurrentDay(now: now) == nil, "stale-day cache must be discarded")

            var paintedStatus: DesktopStatus?
            try MainActor.assumeIsolated {
                let poller = StatusPoller(api: OfflineStubAPI(), cache: store)
                poller.start()
                paintedStatus = poller.latestStatus
                try t.expect(poller.latestStatus == nil, "offline next-day wake must not keep yesterday's status")
                try t.expect(poller.latestStatus?.hydration.todayBottles != 9)
                try t.expect(poller.latestStatus?.tasks.openMitCount != 3)
                poller.stop()
            }

            let painted = HUDTitleFormatter.plainTitle(
                status: paintedStatus,
                offline: paintedStatus == nil,
                style: .full,
                showExtras: true
            )
            try t.expectEqual(painted, HUDTitleFormatter.offlinePlainTitle)
            try t.expect(!painted.contains("9/7"), "yesterday bottles must never paint")
            try t.expect(!painted.contains("3 MIT"), "yesterday MITs must never paint")
        }

        t.test("Full HUD keeps recovery and bottles while cachedOffline appends a muted offline token") {
            let status = makeStatus(recoveryScore: 84, todayBottles: 4, goalBottles: 7)
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: status, style: .full, showExtras: false),
                "● 84% · 4/7"
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: status, style: .full, showExtras: false, cachedOffline: true),
                "● 84% · 4/7 · offline"
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: status, style: .compact, cachedOffline: true),
                "● 84%"
            )
        }

        t.test("habit time-of-day grouping prioritizes the current local window") {
            let items = [
                DesktopStatus.HabitItem(id: "n", name: "Journal", completed: false, timeOfDay: "night"),
                DesktopStatus.HabitItem(id: "m", name: "Walk", completed: false, timeOfDay: "morning"),
                DesktopStatus.HabitItem(id: "e", name: "Read", completed: false, timeOfDay: "evening"),
                DesktopStatus.HabitItem(id: "a", name: "Water plants", completed: false, timeOfDay: "anytime"),
                DesktopStatus.HabitItem(id: "p", name: "Stretch", completed: true, timeOfDay: "afternoon")
            ]
            let morning = HUDTitleFormatter.groupedHabits(items, localHour: 8)
            try t.expectEqual(morning.first?.window, .morning)
            try t.expectEqual(morning.first?.items.map(\.name), ["Walk"])

            let evening = HUDTitleFormatter.groupedHabits(items, localHour: 19)
            try t.expectEqual(evening.first?.window, .evening)
            try t.expectEqual(evening.first?.items.map(\.name), ["Read"])

            let chips = HUDTitleFormatter.spotlightHabitChips(items, localHour: 8, limit: 3)
            try t.expectEqual(chips.first?.name, "Walk")
            try t.expect(!chips.contains(where: { $0.completed }))
        }
    }

    private static func encodeObject(_ request: QuickActionRequest) throws -> [String: Any] {
        let data = try JSONEncoder().encode(request)
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw TestFailure(message: "QuickActionRequest should encode as a JSON object")
        }
        return object
    }

    private static func iso(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: date)
    }

    private static func colorsMatch(_ lhs: NSColor?, _ rhs: NSColor) -> Bool {
        guard let lhs else { return false }
        let left = lhs.usingColorSpace(.sRGB) ?? lhs
        let right = rhs.usingColorSpace(.sRGB) ?? rhs
        return abs(left.redComponent - right.redComponent) < 0.02
            && abs(left.greenComponent - right.greenComponent) < 0.02
            && abs(left.blueComponent - right.blueComponent) < 0.02
    }

    private static func waitUntil(timeout: TimeInterval, _ predicate: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if predicate() { return true }
            RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
        return predicate()
    }

    private static func idleSample(isCall: Bool) -> LiveSampleSnapshot {
        LiveSampleSnapshot(
            category: isCall ? .call : .idle,
            appName: isCall ? "Zoom" : "Idle",
            domain: nil,
            isCall: isCall,
            isIdle: true,
            continuousActiveSec: 0,
            continuousDistractionSec: 0
        )
    }

    private static func activeSample() -> LiveSampleSnapshot {
        LiveSampleSnapshot(
            category: .deepWork,
            appName: "Xcode",
            domain: nil,
            isCall: false,
            isIdle: false,
            continuousActiveSec: 30,
            continuousDistractionSec: 0
        )
    }

    private static func makeFocus(pausedAt: String?) -> DesktopStatus.ActiveFocus {
        DesktopStatus.ActiveFocus(
            id: "focus-1",
            kind: "deep_work",
            subject: "Deep work",
            mode: "stopwatch",
            plannedMin: nil,
            startedAt: "2026-12-31T17:00:00Z",
            pausedAt: pausedAt,
            accumulatedMs: pausedAt == nil ? 0 : 60_000
        )
    }

    private static func makeStatus(
        recoveryScore: Double?,
        todayBottles: Double,
        goalBottles: Int,
        focus: DesktopStatus.ActiveFocus? = nil,
        localHour: Int = 13,
        strainRemaining: Double? = nil,
        strainTargetState: String? = nil,
        strainLive: Double? = nil,
        strainTarget: Double? = nil,
        openMitCount: Int = 0,
        habitsRemaining: Int = 0,
        isStale: Bool = false,
        targetBedtimeAt: String? = nil,
        targetBedtimeState: String? = nil,
        todayDate: String = "2026-12-31"
    ) -> DesktopStatus {
        DesktopStatus(
            ok: true,
            serverTime: "2026-12-31T18:00:00Z",
            todayDate: todayDate,
            timezone: "America/New_York",
            displayName: "Alex",
            desktop: DesktopStatus.DesktopInfo(
                connected: true,
                deviceId: "device-1",
                label: "Mac",
                lastSeenAt: "2026-12-31T18:00:00Z",
                activeDeviceCount: 1,
                trackingPaused: false,
                presence: "active"
            ),
            whoop: DesktopStatus.WhoopInfo(
                connected: true,
                isStale: isStale,
                lastSyncedAt: "2026-12-31T12:00:00Z",
                lastSyncErrorCode: nil
            ),
            vitals: DesktopStatus.VitalsInfo(
                dayDate: "2026-12-31",
                recoveryScore: recoveryScore,
                recoveryZone: .green,
                hrvMs: 62,
                rhrBpm: 54,
                sleepMin: 432,
                sleepNeedMin: 450,
                sleepDebtMin: 18,
                deepMin: 90,
                sleepStart: nil,
                sleepEnd: nil,
                strain: 8.4,
                illnessActive: false,
                isHistorical: false,
                strainLive: strainLive,
                strainTarget: strainTarget,
                strainRemaining: strainRemaining,
                strainTargetState: strainTargetState
            ),
            hydration: DesktopStatus.HydrationInfo(
                todayMl: Int((todayBottles * 500).rounded()),
                goalMl: goalBottles * 500,
                bottleSizeMl: 500,
                todayBottles: todayBottles,
                goalBottles: goalBottles
            ),
            focus: DesktopStatus.FocusInfo(
                active: focus,
                elapsedSec: 0,
                displayClock: nil
            ),
            tasks: DesktopStatus.TasksInfo(
                openMitCount: openMitCount,
                openMitTitles: [],
                mitPlanned: openMitCount,
                mitCompleted: 0
            ),
            habits: DesktopStatus.HabitsInfo(remaining: habitsRemaining, items: []),
            circadian: DesktopStatus.CircadianInfo(
                localHour: localHour,
                isLateNight: false,
                sleepNeedMin: 450,
                suggestedWindDownAt: nil,
                lateNightScreenMin: 0,
                guardState: "idle",
                targetBedtimeAt: targetBedtimeAt,
                targetBedtimeState: targetBedtimeState
            ),
            wakeBriefing: DesktopStatus.WakeBriefingInfo(
                ready: true,
                firstMorningSyncNeeded: false
            )
        )
    }

    private static let wave175JSON = """
    {
      "ok": true,
      "serverTime": "2026-12-31T18:00:00.000Z",
      "todayDate": "2026-12-31",
      "timezone": "America/New_York",
      "displayName": "Alex",
      "desktop": {
        "connected": true,
        "deviceId": "11111111-1111-4111-8111-111111111111",
        "label": "MacBook",
        "lastSeenAt": "2026-12-31T17:59:00.000Z",
        "activeDeviceCount": 1,
        "trackingPaused": false,
        "presence": "active"
      },
      "whoop": {
        "connected": true,
        "isStale": false,
        "lastSyncedAt": "2026-12-31T12:00:00.000Z",
        "lastSyncErrorCode": null
      },
      "vitals": {
        "dayDate": "2026-12-31",
        "recoveryScore": 84,
        "recoveryZone": "green",
        "hrvMs": 62.5,
        "rhrBpm": 51,
        "sleepMin": 431,
        "sleepNeedMin": 480,
        "sleepDebtMin": 22,
        "deepMin": 88,
        "sleepStart": "2026-12-30T04:10:00.000Z",
        "sleepEnd": "2026-12-30T11:21:00.000Z",
        "strain": 8.4,
        "illnessActive": false,
        "isHistorical": false
      },
      "hydration": {
        "todayMl": 750,
        "goalMl": 3000,
        "bottleSizeMl": 750,
        "todayBottles": 1,
        "goalBottles": 4
      },
      "focus": {
        "active": null,
        "elapsedSec": 0,
        "displayClock": null
      },
      "tasks": {
        "openMitCount": 2,
        "openMitTitles": ["Write sprint notes", "Review recovery"],
        "mitPlanned": 3,
        "mitCompleted": 1
      },
      "habits": {
        "remaining": 1,
        "items": [
          { "id": "habit-1", "name": "Walk", "completed": true },
          { "id": "habit-2", "name": "Read", "completed": false }
        ]
      },
      "todayMac": null,
      "circadian": {
        "localHour": 13,
        "isLateNight": false,
        "sleepNeedMin": 480,
        "suggestedWindDownAt": "2026-12-31T02:30:00.000Z",
        "lateNightScreenMin": 0,
        "guard": "unknown"
      },
      "wakeBriefing": {
        "ready": true,
        "firstMorningSyncNeeded": false
      }
    }
    """

    private static let wave19JSON = """
    {
      "ok": true,
      "serverTime": "2026-12-31T18:00:00.000Z",
      "todayDate": "2026-12-31",
      "timezone": "America/New_York",
      "displayName": "Alex",
      "desktop": {
        "connected": true,
        "deviceId": "11111111-1111-4111-8111-111111111111",
        "label": "MacBook",
        "lastSeenAt": "2026-12-31T17:59:00.000Z",
        "activeDeviceCount": 1,
        "trackingPaused": false,
        "presence": "active"
      },
      "whoop": {
        "connected": true,
        "isStale": false,
        "lastSyncedAt": "2026-12-31T12:00:00.000Z",
        "lastSyncErrorCode": null
      },
      "vitals": {
        "dayDate": "2026-12-31",
        "recoveryScore": 84,
        "recoveryZone": "green",
        "hrvMs": 62.5,
        "rhrBpm": 51,
        "sleepMin": 431,
        "sleepNeedMin": 480,
        "sleepDebtMin": 22,
        "deepMin": 88,
        "sleepStart": "2026-12-30T04:10:00.000Z",
        "sleepEnd": "2026-12-30T11:21:00.000Z",
        "strain": 8.4,
        "illnessActive": false,
        "isHistorical": false,
        "sleepNeedNapMin": 22,
        "strainLive": 8.1,
        "strainTarget": 11.5,
        "strainRemaining": 3.4,
        "strainTargetState": "ready",
        "strainTargetN": 14,
        "maxHrBpm": 188,
        "dayPeakHrPct": 81
      },
      "hydration": {
        "todayMl": 750,
        "goalMl": 3000,
        "bottleSizeMl": 750,
        "todayBottles": 1,
        "goalBottles": 4
      },
      "focus": {
        "active": null,
        "elapsedSec": 1575,
        "displayClock": "+01:15",
        "remainingSec": -75,
        "loggedMinToday": 40
      },
      "tasks": {
        "openMitCount": 2,
        "openMitTitles": ["Write sprint notes", "Review recovery"],
        "mitPlanned": 3,
        "mitCompleted": 1,
        "openMits": [
          { "id": "mit-1", "title": "Write sprint notes", "slot": 1 },
          { "id": "mit-2", "title": "Review recovery", "slot": 2 }
        ]
      },
      "habits": {
        "remaining": 1,
        "items": [
          { "id": "habit-1", "name": "Walk", "completed": true, "timeOfDay": "morning" },
          { "id": "habit-2", "name": "Read", "completed": false, "timeOfDay": "evening" }
        ]
      },
      "todayMac": {
        "dayDate": "2026-12-31",
        "deepWorkMin": 84,
        "shallowMin": 20,
        "commsMin": 10,
        "callMin": 0,
        "distractionMin": 5,
        "activeMin": 119,
        "contextSwitches": 12,
        "lateNightScreenMin": 0,
        "topApps": [
          { "appName": "Xcode", "minutes": 84 }
        ]
      },
      "circadian": {
        "localHour": 19,
        "isLateNight": false,
        "sleepNeedMin": 472,
        "suggestedWindDownAt": "2026-12-31T03:00:00.000Z",
        "lateNightScreenMin": 0,
        "guard": "idle",
        "targetBedtimeAt": "2026-12-31T03:45:00.000Z",
        "targetBedtimeState": "ready",
        "sleepDebtPayoff": {
          "debtMin": 36,
          "extraPerNight": 12,
          "nights": 3,
          "payoffBedtimeAt": "2026-12-31T03:33:00.000Z"
        }
      },
      "wakeBriefing": {
        "ready": true,
        "firstMorningSyncNeeded": false
      }
    }
    """
}

private final class IdleTestBox: @unchecked Sendable {
    var pauseCount = 0
    var notifyCount = 0
    var manualPauseCount = 0
    var callPauseCount = 0
    var now = Date()
}

private final class OfflineStubAPI: DesktopAPIClienting, @unchecked Sendable {
    func hasCredentials() -> Bool { true }

    func fetchStatus() async throws -> DesktopStatus {
        throw DesktopAPIError.network("offline")
    }

    func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse {
        TelemetryResponse(ok: true, upserted: 0, todayDate: "2026-12-31")
    }

    func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse {
        QuickActionResponse(ok: true, action: body.action, status: nil)
    }

    func postWhoopSync() async throws -> Bool { true }

    func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse {
        DayMarkdownResponse(ok: true, dayDate: dayDate, markdown: "")
    }
}

private extension TestSuiteRunner {
    func expectEqual(_ lhs: Double, _ rhs: Double, accuracy: Double, _ message: String = "") throws {
        if abs(lhs - rhs) > accuracy {
            throw TestFailure(message: message.isEmpty ? "expected \(rhs) ± \(accuracy), got \(lhs)" : message)
        }
    }
}
