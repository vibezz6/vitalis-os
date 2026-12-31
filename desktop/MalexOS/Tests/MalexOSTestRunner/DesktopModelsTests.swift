import Foundation
import MalexOSCore

enum DesktopModelsTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("DesktopStatus decodes full payload and keeps null recoveryScore nil") {
            let json = """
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
                "recoveryScore": null,
                "recoveryZone": "unknown",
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
            """.data(using: .utf8)!

            let status = try JSONDecoder().decode(DesktopStatus.self, from: json)
            try t.expectEqual(status.ok, true)
            try t.expectEqual(status.todayDate, "2026-12-31")
            try t.expectEqual(status.displayName, "Alex")
            try t.expectEqual(status.desktop.connected, true)
            try t.expectEqual(status.desktop.label, "MacBook")
            try t.expectEqual(status.whoop.connected, true)
            try t.expect(status.vitals.recoveryScore == nil, "null recoveryScore should stay nil")
            try t.expectEqual(status.vitals.recoveryZone, .unknown)
            try t.expectEqual(status.hydration.todayMl, 750)
            try t.expect(status.focus.active == nil)
            try t.expectEqual(status.tasks.openMitCount, 2)
            try t.expectEqual(status.habits.items.count, 2)
            try t.expectEqual(status.circadian.guardState, "unknown")
            try t.expectEqual(status.wakeBriefing.ready, true)
            try t.expect(status.todayMac == nil, "null todayMac should stay nil")
            try t.expectEqual(status.hydration.todayBottles, 1)
        }

        t.test("DesktopStatus decodes half-bottle todayBottles and todayMac rollup") {
            let json = """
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
                "todayMl": 1750,
                "goalMl": 3500,
                "bottleSizeMl": 500,
                "todayBottles": 3.5,
                "goalBottles": 7
              },
              "focus": {
                "active": null,
                "elapsedSec": 0,
                "displayClock": null
              },
              "tasks": {
                "openMitCount": 0,
                "openMitTitles": [],
                "mitPlanned": 0,
                "mitCompleted": 0
              },
              "habits": {
                "remaining": 0,
                "items": []
              },
              "todayMac": {
                "dayDate": "2026-12-31",
                "deepWorkMin": 135,
                "shallowMin": 40,
                "commsMin": 12,
                "callMin": 0,
                "distractionMin": 18,
                "activeMin": 205,
                "contextSwitches": 22,
                "lateNightScreenMin": 0
              },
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
            """.data(using: .utf8)!

            let status = try JSONDecoder().decode(DesktopStatus.self, from: json)
            try t.expectEqual(status.hydration.todayBottles, 3.5)
            try t.expectEqual(status.hydration.goalBottles, 7)
            try t.expect(status.todayMac != nil, "todayMac should decode when present")
            try t.expectEqual(status.todayMac?.dayDate, "2026-12-31")
            try t.expectEqual(status.todayMac?.deepWorkMin, 135)
            try t.expectEqual(status.todayMac?.activeMin, 205)
            try t.expectEqual(status.todayMac?.contextSwitches, 22)
        }

        t.test("DesktopStatus decodes recentRecoveries with mixed scores and null") {
            let json = """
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
                "todayMl": 1750,
                "goalMl": 3500,
                "bottleSizeMl": 500,
                "todayBottles": 3.5,
                "goalBottles": 7
              },
              "focus": {
                "active": null,
                "elapsedSec": 0,
                "displayClock": null
              },
              "tasks": {
                "openMitCount": 0,
                "openMitTitles": [],
                "mitPlanned": 0,
                "mitCompleted": 0
              },
              "habits": {
                "remaining": 0,
                "items": []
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
              },
              "recentRecoveries": [
                { "dayDate": "2026-12-25", "score": 71, "zone": "green" },
                { "dayDate": "2026-12-26", "score": 52, "zone": "amber" },
                { "dayDate": "2026-12-27", "score": 28, "zone": "red" },
                { "dayDate": "2026-12-28", "score": null, "zone": "unknown" },
                { "dayDate": "2026-12-29", "score": 66, "zone": "amber" },
                { "dayDate": "2026-12-30", "score": 80, "zone": "green" },
                { "dayDate": "2026-12-31", "score": 84, "zone": "green" }
              ]
            }
            """.data(using: .utf8)!

            let status = try JSONDecoder().decode(DesktopStatus.self, from: json)
            try t.expect(status.recentRecoveries != nil, "recentRecoveries should decode when present")
            try t.expectEqual(status.recentRecoveries?.count, 7)
            try t.expectEqual(status.recentRecoveries?[0].dayDate, "2026-12-25")
            try t.expectEqual(status.recentRecoveries?[0].score, 71)
            try t.expectEqual(status.recentRecoveries?[0].zone, .green)
            try t.expectEqual(status.recentRecoveries?[1].zone, .amber)
            try t.expectEqual(status.recentRecoveries?[2].zone, .red)
            try t.expect(status.recentRecoveries?[3].score == nil, "null score should stay nil")
            try t.expectEqual(status.recentRecoveries?[3].zone, .unknown)
            try t.expectEqual(status.recentRecoveries?[6].score, 84)
        }

        t.test("DesktopStatus decoding payload omitting recentRecoveries yields nil") {
            let json = """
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
                "sleepStart": null,
                "sleepEnd": null,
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
                "openMitCount": 0,
                "openMitTitles": [],
                "mitPlanned": 0,
                "mitCompleted": 0
              },
              "habits": {
                "remaining": 0,
                "items": []
              },
              "todayMac": null,
              "circadian": {
                "localHour": 13,
                "isLateNight": false,
                "sleepNeedMin": 480,
                "suggestedWindDownAt": null,
                "lateNightScreenMin": 0,
                "guard": "unknown"
              },
              "wakeBriefing": {
                "ready": true,
                "firstMorningSyncNeeded": false
              }
            }
            """.data(using: .utf8)!

            let status = try JSONDecoder().decode(DesktopStatus.self, from: json)
            try t.expect(status.recentRecoveries == nil, "omitted recentRecoveries should stay nil")
        }

        t.test("QuickActionRequest encodes habitId and focusRating") {
            let habit = QuickActionRequest(
                action: "toggle_habit",
                habitId: "11111111-1111-4111-8111-111111111111",
                completed: true
            )
            let habitData = try JSONEncoder().encode(habit)
            let habitObject = try JSONSerialization.jsonObject(with: habitData) as? [String: Any]
            try t.expect(habitObject?["habitId"] as? String == "11111111-1111-4111-8111-111111111111")
            try t.expect(habitObject?["habit_id"] == nil, "habitId must stay camelCase")
            try t.expect((habitObject?["completed"] as? NSNumber)?.boolValue == true || habitObject?["completed"] as? Bool == true)

            let stop = QuickActionRequest(action: "focus_stop", focusRating: 4)
            let stopData = try JSONEncoder().encode(stop)
            let stopObject = try JSONSerialization.jsonObject(with: stopData) as? [String: Any]
            try t.expect((stopObject?["focusRating"] as? NSNumber)?.intValue == 4 || stopObject?["focusRating"] as? Int == 4)
            try t.expect(stopObject?["focus_rating"] == nil, "focusRating must stay camelCase")
        }

        t.test("TelemetryRequest encodes snake_case block keys") {
            let request = TelemetryRequest(
                deviceId: "11111111-1111-4111-8111-111111111111",
                sentAt: "2026-12-31T18:00:00.000Z",
                blocks: [
                    TelemetryBlock(
                        started_at: "2026-12-31T17:55:00.000Z",
                        ended_at: "2026-12-31T18:00:00.000Z",
                        duration_sec: 300,
                        category: .deepWork,
                        app_name: "Xcode",
                        domain: nil,
                        context_switches: 2,
                        is_late_night: false
                    )
                ]
            )

            let data = try JSONEncoder().encode(request)
            let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            try t.expect(object != nil, "TelemetryRequest should encode as a JSON object")
            let blocks = object?["blocks"] as? [[String: Any]]
            try t.expect(blocks?.count == 1, "Expected one telemetry block")
            let block = blocks?[0] ?? [:]
            try t.expect(block["started_at"] as? String == "2026-12-31T17:55:00.000Z")
            try t.expect(block["ended_at"] as? String == "2026-12-31T18:00:00.000Z")
            try t.expect((block["duration_sec"] as? NSNumber)?.intValue == 300 || block["duration_sec"] as? Int == 300)
            try t.expect(block["app_name"] as? String == "Xcode")
            try t.expect((block["context_switches"] as? NSNumber)?.intValue == 2 || block["context_switches"] as? Int == 2)
            try t.expect((block["is_late_night"] as? NSNumber)?.boolValue == false || block["is_late_night"] as? Bool == false)
            try t.expect(block["category"] as? String == "deep_work")
            try t.expect(block["startedAt"] == nil, "started_at must stay snake_case")
            try t.expect(block["appName"] == nil, "app_name must stay snake_case")
        }

        t.test("WebNavigationPolicy allows app host and WHOOP, opens others externally") {
            let policy = WebNavigationPolicy(appHost: "malex-os.vercel.app")

            let appURL = URL(string: "https://malex-os.vercel.app/today")!
            let whoopURL = URL(string: "https://api.prod.whoop.com/oauth/oauth2/auth")!
            let exampleURL = URL(string: "https://example.com/docs")!
            let mailURL = URL(string: "mailto:alex@example.com")!

            try t.expectEqual(policy.disposition(for: appURL), .allowInApp)
            try t.expectEqual(policy.disposition(for: whoopURL), .allowInApp)
            try t.expectEqual(policy.disposition(for: exampleURL), .openExternally)
            try t.expectEqual(policy.disposition(for: mailURL), .openExternally)
        }

        t.test("WebNavigationPolicy keeps sibling production WHOOP callback in-app") {
            let policy = WebNavigationPolicy(appHost: "malex-os.vercel.app")
            let siblingCallback = URL(string: "https://vitalis-hud.vercel.app/api/whoop/callback")!
            let exampleURL = URL(string: "https://example.com")!

            try t.expectEqual(policy.disposition(for: siblingCallback), .allowInApp)
            try t.expectEqual(policy.disposition(for: exampleURL), .openExternally)

            let reverse = WebNavigationPolicy(appHost: "vitalis-hud.vercel.app")
            let primaryCallback = URL(string: "https://malex-os.vercel.app/api/whoop/callback")!
            try t.expectEqual(reverse.disposition(for: primaryCallback), .allowInApp)
            try t.expectEqual(reverse.disposition(for: exampleURL), .openExternally)
        }

        t.test("CustomCategoryRule round-trips JSON encode and decode") {
            let rule = CustomCategoryRule(
                id: "rule-youtube",
                pattern: "youtube.com",
                category: .distraction
            )
            let data = try JSONEncoder().encode(rule)
            let decoded = try JSONDecoder().decode(CustomCategoryRule.self, from: data)
            try t.expectEqual(decoded, rule)
            try t.expectEqual(decoded.id, "rule-youtube")
            try t.expectEqual(decoded.pattern, "youtube.com")
            try t.expectEqual(decoded.category, .distraction)

            let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            try t.expect(object?["id"] as? String == "rule-youtube")
            try t.expect(object?["pattern"] as? String == "youtube.com")
            try t.expect(object?["category"] as? String == "distraction")
        }

        t.test("DesktopJSBridge desktopEventScript dispatches malex-desktop with detail.name") {
            let script = DesktopJSBridge.desktopEventScript(name: "actionCompleted", payloadJSON: "{\"ok\":true}")
            try t.expect(script.contains("new CustomEvent('malex-desktop'"))
            try t.expect(script.contains("name: \"actionCompleted\""))
        }
    }
}
