import AppKit
import Foundation
import MalexOSCore
import UserNotifications

enum Wave20CaptureRitualTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("DesktopStatus decodes Wave 20 rituals and yesterdayMac, and stays compatible when omitted") {
            let wave20 = try JSONDecoder().decode(DesktopStatus.self, from: wave20JSON.data(using: .utf8)!)
            try t.expectEqual(wave20.rituals?.morningDoneAt, "2026-12-31T12:10:00.000Z")
            try t.expectEqual(wave20.rituals?.eveningDoneAt, nil)
            try t.expectEqual(wave20.rituals?.eveningWins, "Shipped Wave 20")
            try t.expectEqual(wave20.rituals?.eveningOpenLoops, "Reply to lab")
            try t.expectEqual(wave20.rituals?.tomorrowMitDrafts, ["Write notes", "Walk"])
            try t.expectEqual(wave20.rituals?.dayRating, 4)
            try t.expectEqual(wave20.rituals?.energyLevel, 3)
            try t.expectEqual(wave20.rituals?.yesterdayTomorrowMitDrafts, ["Promote MIT"])
            try t.expectEqual(wave20.yesterdayMac?.dayDate, "2026-12-30")
            try t.expectEqual(wave20.yesterdayMac?.deepWorkMin, 96)
            try t.expectEqual(wave20.yesterdayMac?.lateNightScreenMin, 18)
            try t.expectEqual(wave20.yesterdayMac?.activeMin, 210)

            let wave19 = try JSONDecoder().decode(DesktopStatus.self, from: wave19JSON.data(using: .utf8)!)
            try t.expect(wave19.rituals == nil, "Wave 19 payloads must decode without rituals")
            try t.expect(wave19.yesterdayMac == nil, "Wave 19 payloads must decode without yesterdayMac")
            try t.expectEqual(wave19.vitals.recoveryScore, 84)
            try t.expectEqual(wave19.tasks.openMitCount, 2)
        }

        t.test("DesktopSearchResponse decodes GET /api/desktop/search results") {
            let json = """
            {
              "ok": true,
              "query": "whoop",
              "results": [
                {
                  "id": "vault:uuid",
                  "kind": "vault",
                  "title": "WHOOP recovery notes",
                  "subtitle": "Saved from Safari",
                  "href": "/today?view=vault",
                  "badge": "Article",
                  "date": "2026-12-31"
                }
              ]
            }
            """.data(using: .utf8)!
            let response = try JSONDecoder().decode(DesktopSearchResponse.self, from: json)
            try t.expectEqual(response.ok, true)
            try t.expectEqual(response.query, "whoop")
            try t.expectEqual(response.results.count, 1)
            try t.expectEqual(response.results.first?.id, "vault:uuid")
            try t.expectEqual(response.results.first?.kind, "vault")
            try t.expectEqual(response.results.first?.title, "WHOOP recovery notes")
            try t.expectEqual(response.results.first?.href, "/today?view=vault")
            try t.expectEqual(response.results.first?.badge, "Article")
            try t.expectEqual(response.results.first?.kindBadge, "Article")
        }

        t.test("QuickActionRequest encodes save_ritual, save_day_checkin, append_scratchpad, log_untracked_focus, and trim_mits_to_slot_1") {
            let morning = try encodeObject(QuickActionRequest(
                action: "save_ritual",
                phase: "morning",
                promoteYesterdayDrafts: true
            ))
            try t.expect(morning["action"] as? String == "save_ritual")
            try t.expect(morning["phase"] as? String == "morning")
            try t.expect(morning["promoteYesterdayDrafts"] as? Bool == true)

            let evening = try encodeObject(QuickActionRequest(
                action: "save_ritual",
                phase: "evening",
                eveningWins: "Shipped Wave 20",
                eveningOpenLoops: "Reply to lab",
                tomorrowMitDrafts: ["Write notes", "Walk"]
            ))
            try t.expect(evening["action"] as? String == "save_ritual")
            try t.expect(evening["phase"] as? String == "evening")
            try t.expect(evening["eveningWins"] as? String == "Shipped Wave 20")
            try t.expect(evening["eveningOpenLoops"] as? String == "Reply to lab")
            try t.expectEqual(evening["tomorrowMitDrafts"] as? [String], ["Write notes", "Walk"])

            let checkin = try encodeObject(QuickActionRequest(
                action: "save_day_checkin",
                dayRating: 4,
                energyLevel: 3,
                mood: "steady"
            ))
            try t.expect(checkin["action"] as? String == "save_day_checkin")
            try t.expect((checkin["dayRating"] as? NSNumber)?.intValue == 4 || checkin["dayRating"] as? Int == 4)
            try t.expect((checkin["energyLevel"] as? NSNumber)?.intValue == 3 || checkin["energyLevel"] as? Int == 3)
            try t.expect(checkin["mood"] as? String == "steady")

            let scratch = try encodeObject(QuickActionRequest(
                action: "append_scratchpad",
                text: "Call the lab after lunch"
            ))
            try t.expect(scratch["action"] as? String == "append_scratchpad")
            try t.expect(scratch["text"] as? String == "Call the lab after lunch")

            let harvest = try encodeObject(QuickActionRequest(
                action: "log_untracked_focus",
                subject: "Mac deep work",
                notes: "Harvested from menu bar",
                durationMin: 42
            ))
            try t.expect(harvest["action"] as? String == "log_untracked_focus")
            try t.expect((harvest["durationMin"] as? NSNumber)?.intValue == 42 || harvest["durationMin"] as? Int == 42)
            try t.expect(harvest["subject"] as? String == "Mac deep work")

            let trim = try encodeObject(QuickActionRequest(action: "trim_mits_to_slot_1"))
            try t.expect(trim["action"] as? String == "trim_mits_to_slot_1")
        }

        t.test("CircadianGuard.morningBriefingCopy includes strain, sleep need, and yesterday Mac, and omits nil fields") {
            let rich = makeStatus(
                recoveryScore: 84,
                recoveryZone: .green,
                sleepMin: 431,
                sleepNeedMin: 480,
                strainTarget: 11.5,
                strainTargetState: "ready",
                openMitCount: 2,
                yesterdayMac: DesktopStatus.YesterdayMacRollup(
                    dayDate: "2026-12-30",
                    deepWorkMin: 96,
                    lateNightScreenMin: 18,
                    activeMin: 210
                )
            )
            let copy = CircadianGuard.morningBriefingCopy(rich)
            try t.expect(copy.contains("WHOOP 84% Green"), "briefing should include recovery")
            try t.expect(copy.contains("7h 11m sleep"), "briefing should include sleep duration")
            try t.expect(copy.contains("target 11.5"), "briefing should include unlocked strain target")
            try t.expect(copy.contains("Need 8h 0m"), "briefing should include 4-term sleep need")
            try t.expect(copy.contains("2 MITs ready"), "briefing should include open MIT count")
            try t.expect(copy.contains("yesterday 1h 36m deep work"), "briefing should include yesterday Mac deep work")
            try t.expect(copy.contains("yesterday 18m late-night"), "briefing should include yesterday late-night screen")

            let sparse = makeStatus(
                recoveryScore: nil,
                recoveryZone: .unknown,
                sleepMin: nil,
                sleepNeedMin: nil,
                strainTarget: 11.5,
                strainTargetState: "locked",
                openMitCount: 1,
                yesterdayMac: nil
            )
            let omitted = CircadianGuard.morningBriefingCopy(sparse)
            try t.expectEqual(omitted, "1 MITs ready")
            try t.expect(!omitted.contains("WHOOP"), "nil recovery must be omitted")
            try t.expect(!omitted.contains("sleep"), "nil sleep duration must be omitted")
            try t.expect(!omitted.contains("target"), "locked strain target must be omitted")
            try t.expect(!omitted.contains("Need"), "nil sleep need must be omitted")
            try t.expect(!omitted.contains("yesterday"), "nil yesterdayMac must be omitted")
            try t.expect(!omitted.contains("0m"), "briefing must not invent zero minutes")
        }

        t.test("HUDTitleFormatter computes unlogged deep work and recovery block budget copy") {
            let harvestable = makeStatus(
                recoveryScore: 41,
                recoveryZone: .red,
                todayMacDeepWorkMin: 84,
                loggedMinToday: 40
            )
            try t.expectEqual(HUDTitleFormatter.unloggedDeepWorkMinutes(status: harvestable), 44)

            let caughtUp = makeStatus(
                recoveryScore: 78,
                recoveryZone: .green,
                todayMacDeepWorkMin: 30,
                loggedMinToday: 40
            )
            try t.expectEqual(HUDTitleFormatter.unloggedDeepWorkMinutes(status: caughtUp), 0)

            let missingMac = makeStatus(
                recoveryScore: 78,
                recoveryZone: .green,
                todayMacDeepWorkMin: nil,
                loggedMinToday: 12
            )
            try t.expectEqual(HUDTitleFormatter.unloggedDeepWorkMinutes(status: missingMac), 0)

            try t.expectEqual(HUDTitleFormatter.recoveryBlockBudgetCopy(zone: .green), "Green · 2–3 deep blocks")
            try t.expectEqual(HUDTitleFormatter.recoveryBlockBudgetCopy(zone: .amber), "Amber · 1–2 steady blocks")
            try t.expectEqual(HUDTitleFormatter.recoveryBlockBudgetCopy(zone: .red), "Red · light blocks only")
            try t.expect(HUDTitleFormatter.recoveryBlockBudgetCopy(zone: .unknown) == nil)
        }

        t.test("AppConfig persists ocrDefaultDestination and hotKeyRegionOCR in isolated UserDefaults") {
            try MainActor.assumeIsolated {
                let suiteName = "malexos.wave20.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suiteName) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suiteName)

                let config = AppConfig(defaults: defaults)
                try t.expectEqual(config.ocrDefaultDestination, .ask)
                try t.expectEqual(config.hotKeyRegionOCR, true)
                try t.expect(config.hotKeyEnablement.isEnabled(.regionOCR))

                config.ocrDefaultDestination = .journal
                config.hotKeyRegionOCR = false

                let reloaded = AppConfig(defaults: defaults)
                try t.expectEqual(reloaded.ocrDefaultDestination, .journal)
                try t.expectEqual(reloaded.hotKeyRegionOCR, false)
                try t.expect(!reloaded.hotKeyEnablement.isEnabled(.regionOCR))

                defaults.set("vault", forKey: AppConfig.Keys.ocrDefaultDestination)
                let vault = AppConfig(defaults: defaults)
                try t.expectEqual(vault.ocrDefaultDestination, .vault)

                defaults.removePersistentDomain(forName: suiteName)
            }
        }

        t.test("NotificationCenterClient registers morning briefing, red-day briefing, and wind-down categories") {
            NotificationCenterClient.shared.registerActionCategories()

            let specs = NotificationCenterClient.categorySpecs
            let morning = specs.first { $0.identifier == NotificationCategoryID.morningBriefing }
            let red = specs.first { $0.identifier == NotificationCategoryID.morningBriefingRed }
            let windDown = specs.first { $0.identifier == NotificationCategoryID.windDown }

            try t.expect(morning != nil, "morning briefing category must be registered")
            try t.expectEqual(morning?.actionIdentifiers, [
                NotificationActionID.openToday,
                NotificationActionID.lockMorningPlan
            ])
            try t.expectEqual(morning?.actionTitles, ["Open Today", "Lock Morning Plan"])

            try t.expect(red != nil, "red-day briefing category must be registered")
            try t.expectEqual(NotificationCategoryID.morningBriefingRed, "malexos.morning.briefing.red")
            try t.expectEqual(red?.actionIdentifiers, [
                NotificationActionID.openToday,
                NotificationActionID.lockMorningPlan,
                NotificationActionID.keepMit1
            ])
            try t.expectEqual(red?.actionTitles, ["Open Today", "Lock Morning Plan", "Keep MIT 1"])

            try t.expect(windDown != nil, "wind-down category must be registered")
            try t.expectEqual(NotificationCategoryID.windDown, "malexos.winddown")
            try t.expectEqual(windDown?.actionIdentifiers, [NotificationActionID.closeDay])
            try t.expectEqual(windDown?.actionTitles, ["Close the Day"])

            try t.expectEqual(
                NotificationCenterClient.resolvedActionIdentifier(
                    actionIdentifier: UNNotificationDefaultActionIdentifier,
                    categoryIdentifier: NotificationCategoryID.morningBriefing
                ),
                NotificationActionID.openToday
            )
            try t.expectEqual(
                NotificationCenterClient.resolvedActionIdentifier(
                    actionIdentifier: UNNotificationDefaultActionIdentifier,
                    categoryIdentifier: NotificationCategoryID.windDown
                ),
                NotificationActionID.closeDay
            )
        }

        t.test("ScreenRegionSelection converts an AppKit rect into a top-left ScreenCaptureKit sourceRect") {
            let selection = ScreenRegionSelection(
                rectInScreen: CGRect(x: 120, y: 200, width: 80, height: 40),
                screenFrame: CGRect(x: 0, y: 0, width: 1000, height: 800),
                displayID: 1
            )
            try t.expectEqual(selection.sourceRect.origin.x, 120)
            try t.expectEqual(selection.sourceRect.origin.y, 560)
            try t.expectEqual(selection.sourceRect.size.width, 80)
            try t.expectEqual(selection.sourceRect.size.height, 40)
        }

        t.test("ScreenRegionSelector hits the mouse screen and converts a secondary display with non-zero origin") {
            let primary = CGRect(x: 0, y: 0, width: 1728, height: 1117)
            let secondary = CGRect(x: 1728, y: 0, width: 1920, height: 1080)
            try t.expectEqual(
                ScreenRegionSelector.screenFrameContaining(
                    point: CGPoint(x: 1800, y: 40),
                    frames: [primary, secondary]
                ),
                secondary
            )
            try t.expectEqual(
                ScreenRegionSelector.screenFrameContaining(
                    point: CGPoint(x: 120, y: 40),
                    frames: [primary, secondary]
                ),
                primary
            )
            try t.expect(
                ScreenRegionSelector.screenFrameContaining(
                    point: CGPoint(x: -20, y: 40),
                    frames: [primary, secondary]
                ) == nil
            )

            let selection = ScreenRegionSelection(
                rectInScreen: CGRect(x: 1848, y: 200, width: 80, height: 40),
                screenFrame: secondary,
                displayID: 2
            )
            try t.expectEqual(selection.sourceRect.origin.x, 120)
            try t.expectEqual(selection.sourceRect.origin.y, 840)
            try t.expectEqual(selection.sourceRect.size.width, 80)
            try t.expectEqual(selection.sourceRect.size.height, 40)
            try t.expectEqual(selection.displayID, 2)
            try t.expectEqual(selection.screenFrame, secondary)

            try MainActor.assumeIsolated {
                let screens = NSScreen.screens
                guard let first = screens.first else { return }
                let point = NSPoint(x: first.frame.midX, y: first.frame.midY)
                let match = ScreenRegionSelector.screenContaining(point: point, screens: screens)
                try t.expect(match != nil, "mouse point inside a live screen frame must resolve")
                try t.expectEqual(match?.frame, first.frame)
                let resolved = ScreenRegionSelector.resolvedOverlayScreen(
                    mouseLocation: point,
                    screens: screens,
                    main: NSScreen.main
                )
                try t.expectEqual(resolved?.frame, match?.frame)
            }
        }

        t.test("ScreenOCRService rounds capture pixels, caps sourceApp, and keeps CGImage helpers pure") {
            try t.expectEqual(ScreenOCRService.roundedPixelDimension(points: 10.4, scale: 2), 21)
            try t.expectEqual(ScreenOCRService.roundedPixelDimension(points: 10.6, scale: 2), 21)
            try t.expectEqual(ScreenOCRService.roundedPixelDimension(points: 0.2, scale: 1), 1)
            try t.expectEqual(ScreenOCRService.roundedPixelDimension(points: 80, scale: 2), 160)

            let longName = String(repeating: "A", count: 80)
            try t.expectEqual(ScreenOCRService.cappedSourceApp(longName).count, 64)
            try t.expectEqual(ScreenOCRService.cappedSourceApp("Safari"), "Safari")
        }

        t.test("QuickActionDispatcher clamps untracked focus minutes to 5...720 and sends an idempotency id") {
            try t.expectEqual(QuickActionDispatcher.clampedUntrackedFocusMinutes(1), 5)
            try t.expectEqual(QuickActionDispatcher.clampedUntrackedFocusMinutes(42), 42)
            try t.expectEqual(QuickActionDispatcher.clampedUntrackedFocusMinutes(900), 720)

            try MainActor.assumeIsolated {
                let api = Wave20RecordingAPI()
                let dispatcher = QuickActionDispatcher(api: api)
                let box = RequestBox()
                Task { @MainActor in
                    _ = await dispatcher.logUntrackedFocus(durationMin: 2, id: "11111111-1111-4111-8111-111111111111")
                    box.request = api.lastRequest
                }
                try t.expect(waitUntil(timeout: 1) { box.request != nil })
                try t.expectEqual(box.request?.action, "log_untracked_focus")
                try t.expectEqual(box.request?.durationMin, 5)
                try t.expectEqual(box.request?.id, "11111111-1111-4111-8111-111111111111")

                box.request = nil
                api.lastRequest = nil
                Task { @MainActor in
                    _ = await dispatcher.logUntrackedFocus(durationMin: 900)
                    box.request = api.lastRequest
                }
                try t.expect(waitUntil(timeout: 1) { box.request != nil })
                try t.expectEqual(box.request?.durationMin, 720)
                try t.expect(UUID(uuidString: box.request?.id ?? "") != nil, "harvest retries need a UUID id")
            }
        }

        t.test("Evening shutdown stays open when the day check-in fails after the ritual save") {
            try t.expect(EveningShutdownSheetController.shouldDismissAfterCloseDay(
                ritualSucceeded: true,
                checkinAttempted: false,
                checkinSucceeded: false
            ))
            try t.expect(EveningShutdownSheetController.shouldDismissAfterCloseDay(
                ritualSucceeded: true,
                checkinAttempted: true,
                checkinSucceeded: true
            ))
            try t.expect(!EveningShutdownSheetController.shouldDismissAfterCloseDay(
                ritualSucceeded: true,
                checkinAttempted: true,
                checkinSucceeded: false
            ))
            try t.expect(!EveningShutdownSheetController.shouldDismissAfterCloseDay(
                ritualSucceeded: false,
                checkinAttempted: false,
                checkinSucceeded: false
            ))
        }

        t.test("OCR destination picker height stays between 280 and 360") {
            try t.expectEqual(OCRDestinationPickerController.panelHeight(fittingHeight: 120), 280)
            try t.expectEqual(OCRDestinationPickerController.panelHeight(fittingHeight: 168), 280)
            try t.expectEqual(OCRDestinationPickerController.panelHeight(fittingHeight: 214), 280)
            try t.expectEqual(OCRDestinationPickerController.panelHeight(fittingHeight: 320), 320)
            try t.expectEqual(OCRDestinationPickerController.panelHeight(fittingHeight: 400), 360)
        }

        t.test("DesktopAPIClienting default search stub returns an empty Wave 20 payload") {
            try MainActor.assumeIsolated {
                let api = Wave20SearchStub()
                let box = SearchResultBox()
                let group = DispatchGroup()
                group.enter()
                Task {
                    box.response = try? await api.search(query: "whoop", limit: 8)
                    group.leave()
                }
                try t.expect(waitUntil(timeout: 1) { box.response != nil })
                try t.expectEqual(box.response?.query, "whoop")
                try t.expectEqual(box.response?.results.count, 0)
            }
        }
    }

    private static func encodeObject(_ request: QuickActionRequest) throws -> [String: Any] {
        let data = try JSONEncoder().encode(request)
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw TestFailure(message: "QuickActionRequest should encode as a JSON object")
        }
        return object
    }

    private static func waitUntil(timeout: TimeInterval, _ predicate: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if predicate() { return true }
            RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
        return predicate()
    }

    private static func makeStatus(
        recoveryScore: Double?,
        recoveryZone: RecoveryZone,
        sleepMin: Double? = 431,
        sleepNeedMin: Double? = 480,
        strainTarget: Double? = nil,
        strainTargetState: String? = nil,
        openMitCount: Int = 0,
        yesterdayMac: DesktopStatus.YesterdayMacRollup? = nil,
        todayMacDeepWorkMin: Double? = nil,
        loggedMinToday: Int? = nil
    ) -> DesktopStatus {
        let todayMac: DesktopStatus.TodayMacRollup?
        if let todayMacDeepWorkMin {
            todayMac = DesktopStatus.TodayMacRollup(
                dayDate: "2026-12-31",
                deepWorkMin: todayMacDeepWorkMin,
                shallowMin: 10,
                commsMin: 4,
                callMin: 0,
                distractionMin: 2,
                activeMin: todayMacDeepWorkMin + 16,
                contextSwitches: 3,
                lateNightScreenMin: 0
            )
        } else {
            todayMac = nil
        }

        return DesktopStatus(
            ok: true,
            serverTime: "2026-12-31T18:00:00Z",
            todayDate: "2026-12-31",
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
                isStale: false,
                lastSyncedAt: "2026-12-31T12:00:00Z",
                lastSyncErrorCode: nil
            ),
            vitals: DesktopStatus.VitalsInfo(
                dayDate: "2026-12-31",
                recoveryScore: recoveryScore,
                recoveryZone: recoveryZone,
                hrvMs: 62,
                rhrBpm: 54,
                sleepMin: sleepMin,
                sleepNeedMin: sleepNeedMin,
                sleepDebtMin: 18,
                deepMin: 90,
                sleepStart: nil,
                sleepEnd: nil,
                strain: 8.4,
                illnessActive: false,
                isHistorical: false,
                strainTarget: strainTarget,
                strainTargetState: strainTargetState
            ),
            hydration: DesktopStatus.HydrationInfo(
                todayMl: 750,
                goalMl: 3000,
                bottleSizeMl: 750,
                todayBottles: 1,
                goalBottles: 4
            ),
            focus: DesktopStatus.FocusInfo(
                active: nil,
                elapsedSec: 0,
                displayClock: nil,
                loggedMinToday: loggedMinToday
            ),
            tasks: DesktopStatus.TasksInfo(
                openMitCount: openMitCount,
                openMitTitles: [],
                mitPlanned: openMitCount,
                mitCompleted: 0
            ),
            habits: DesktopStatus.HabitsInfo(remaining: 0, items: []),
            todayMac: todayMac,
            circadian: DesktopStatus.CircadianInfo(
                localHour: 9,
                isLateNight: false,
                sleepNeedMin: sleepNeedMin,
                suggestedWindDownAt: nil,
                lateNightScreenMin: 0,
                guardState: "idle"
            ),
            wakeBriefing: DesktopStatus.WakeBriefingInfo(
                ready: true,
                firstMorningSyncNeeded: false
            ),
            yesterdayMac: yesterdayMac
        )
    }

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
          { "id": "habit-1", "name": "Walk", "completed": true }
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

    private static let wave20JSON = """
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
        "strainTarget": 11.5,
        "strainTargetState": "ready"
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
        "displayClock": null,
        "loggedMinToday": 40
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
          { "id": "habit-1", "name": "Walk", "completed": true }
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
        "lateNightScreenMin": 0
      },
      "circadian": {
        "localHour": 19,
        "isLateNight": false,
        "sleepNeedMin": 472,
        "suggestedWindDownAt": "2026-12-31T03:00:00.000Z",
        "lateNightScreenMin": 0,
        "guard": "idle"
      },
      "wakeBriefing": {
        "ready": true,
        "firstMorningSyncNeeded": false
      },
      "rituals": {
        "morningDoneAt": "2026-12-31T12:10:00.000Z",
        "eveningDoneAt": null,
        "eveningWins": "Shipped Wave 20",
        "eveningOpenLoops": "Reply to lab",
        "tomorrowMitDrafts": ["Write notes", "Walk"],
        "dayRating": 4,
        "energyLevel": 3,
        "yesterdayTomorrowMitDrafts": ["Promote MIT"]
      },
      "yesterdayMac": {
        "dayDate": "2026-12-30",
        "deepWorkMin": 96,
        "lateNightScreenMin": 18,
        "activeMin": 210
      }
    }
    """
}

private final class Wave20SearchStub: DesktopAPIClienting, @unchecked Sendable {
    func hasCredentials() -> Bool { true }

    func fetchStatus() async throws -> DesktopStatus {
        throw DesktopAPIError.network("stub")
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

private final class SearchResultBox: @unchecked Sendable {
    var response: DesktopSearchResponse?
}

private final class RequestBox: @unchecked Sendable {
    var request: QuickActionRequest?
}

private final class Wave20RecordingAPI: DesktopAPIClienting, @unchecked Sendable {
    var lastRequest: QuickActionRequest?

    func hasCredentials() -> Bool { true }

    func fetchStatus() async throws -> DesktopStatus {
        throw DesktopAPIError.network("stub")
    }

    func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse {
        TelemetryResponse(ok: true, upserted: 0, todayDate: "2026-12-31")
    }

    func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse {
        lastRequest = body
        return QuickActionResponse(ok: true, action: body.action, status: nil)
    }

    func postWhoopSync() async throws -> Bool { true }

    func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse {
        DayMarkdownResponse(ok: true, dayDate: dayDate, markdown: "")
    }
}
