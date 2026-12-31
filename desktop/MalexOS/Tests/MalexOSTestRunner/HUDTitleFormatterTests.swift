import Foundation
import MalexOSCore

enum HUDTitleFormatterTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("full HUD string is ● 84% · 24:10 · 4/7") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            let status = makeStatus(
                recoveryScore: 84,
                recoveryZone: .green,
                todayBottles: 4,
                goalBottles: 7,
                focus: makeFocus(
                    startedAt: iso(now.addingTimeInterval(-1450)),
                    accumulatedMs: 0,
                    pausedAt: nil
                ),
                trackingPaused: false
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: status, now: now),
                "● 84% · 24:10 · 4/7"
            )
        }

        t.test("missing recovery renders em dash and never 0%") {
            let status = makeStatus(
                recoveryScore: nil,
                recoveryZone: .unknown,
                todayBottles: 4,
                goalBottles: 7,
                focus: nil,
                trackingPaused: false
            )
            let title = HUDTitleFormatter.plainTitle(status: status)
            try t.expect(title.contains("—"), "expected em dash for missing recovery")
            try t.expect(!title.contains("0%"), "must never invent 0% for missing recovery")
            try t.expectEqual(title, "● — · 4/7")
            try t.expectEqual(HUDTitleFormatter.recoveryText(nil), "—")
        }

        t.test("idle focus omits timer") {
            let status = makeStatus(
                recoveryScore: 84,
                recoveryZone: .green,
                todayBottles: 4,
                goalBottles: 7,
                focus: nil,
                trackingPaused: false
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: status),
                "● 84% · 4/7"
            )
        }

        t.test("paused tracking appends · paused") {
            let status = makeStatus(
                recoveryScore: 84,
                recoveryZone: .green,
                todayBottles: 4,
                goalBottles: 7,
                focus: nil,
                trackingPaused: true
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: status),
                "● 84% · 4/7 · paused"
            )
        }

        t.test("live elapsed clock uses mm:ss under 1h and h:mm:ss at or above 1h") {
            try t.expectEqual(HUDTitleFormatter.formatFocusClock(elapsedSec: 0), "00:00")
            try t.expectEqual(HUDTitleFormatter.formatFocusClock(elapsedSec: 70), "01:10")
            try t.expectEqual(HUDTitleFormatter.formatFocusClock(elapsedSec: 1450), "24:10")
            try t.expectEqual(HUDTitleFormatter.formatFocusClock(elapsedSec: 3599), "59:59")
            try t.expectEqual(HUDTitleFormatter.formatFocusClock(elapsedSec: 3600), "1:00:00")
            try t.expectEqual(HUDTitleFormatter.formatFocusClock(elapsedSec: 3661), "1:01:01")
            try t.expectEqual(
                HUDTitleFormatter.formatFocusClock(elapsedSec: 1450, paused: true),
                "24:10 (paused)"
            )
        }

        t.test("paused focus freezes elapsed at accumulatedMs") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            let running = makeFocus(
                startedAt: iso(now.addingTimeInterval(-90)),
                accumulatedMs: 0,
                pausedAt: nil
            )
            try t.expectEqual(HUDTitleFormatter.elapsedSeconds(focus: running, now: now), 90)
            try t.expectEqual(HUDTitleFormatter.focusClockSegment(running, now: now), "01:30")

            let paused = makeFocus(
                startedAt: iso(now.addingTimeInterval(-9_999)),
                accumulatedMs: 145_000,
                pausedAt: iso(now.addingTimeInterval(-10))
            )
            try t.expectEqual(HUDTitleFormatter.elapsedSeconds(focus: paused, now: now), 145)
            try t.expectEqual(
                HUDTitleFormatter.focusClockSegment(paused, now: now),
                "02:25 (paused)"
            )

            let later = now.addingTimeInterval(120)
            try t.expectEqual(
                HUDTitleFormatter.elapsedSeconds(focus: paused, now: later),
                145,
                "paused focus must freeze even as wall clock advances"
            )
        }

        t.test("offline title is muted MalexOS placeholder") {
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: nil, offline: true),
                "● — · MalexOS"
            )
        }

        t.test("recovery score rounds to nearest integer percent") {
            try t.expectEqual(HUDTitleFormatter.recoveryText(83.6), "84%")
            try t.expectEqual(HUDTitleFormatter.recoveryText(84.4), "84%")
        }

        t.test("whole bottles format as 4/7 and halves as 3.5/7") {
            try t.expectEqual(HUDTitleFormatter.formatBottles(4.0), "4")
            try t.expectEqual(HUDTitleFormatter.formatBottles(3.5), "3.5")

            let whole = makeStatus(
                recoveryScore: 84,
                recoveryZone: .green,
                todayBottles: 4.0,
                goalBottles: 7,
                focus: nil,
                trackingPaused: false
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: whole),
                "● 84% · 4/7"
            )

            let half = makeStatus(
                recoveryScore: 84,
                recoveryZone: .green,
                todayBottles: 3.5,
                goalBottles: 7,
                focus: nil,
                trackingPaused: false
            )
            try t.expectEqual(
                HUDTitleFormatter.plainTitle(status: half),
                "● 84% · 3.5/7"
            )
        }
    }

    private static func iso(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: date)
    }

    private static func makeFocus(
        startedAt: String,
        accumulatedMs: Int,
        pausedAt: String?
    ) -> DesktopStatus.ActiveFocus {
        DesktopStatus.ActiveFocus(
            id: "focus-1",
            kind: "deep_work",
            subject: "Deep work",
            mode: "stopwatch",
            plannedMin: nil,
            startedAt: startedAt,
            pausedAt: pausedAt,
            accumulatedMs: accumulatedMs
        )
    }

    private static func makeStatus(
        recoveryScore: Double?,
        recoveryZone: RecoveryZone,
        todayBottles: Double,
        goalBottles: Int,
        focus: DesktopStatus.ActiveFocus?,
        trackingPaused: Bool
    ) -> DesktopStatus {
        DesktopStatus(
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
                trackingPaused: trackingPaused,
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
                sleepMin: 432,
                sleepNeedMin: 450,
                sleepDebtMin: 18,
                deepMin: 90,
                sleepStart: nil,
                sleepEnd: nil,
                strain: 8.4,
                illnessActive: false,
                isHistorical: false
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
                openMitCount: 0,
                openMitTitles: [],
                mitPlanned: 0,
                mitCompleted: 0
            ),
            habits: DesktopStatus.HabitsInfo(remaining: 0, items: []),
            circadian: DesktopStatus.CircadianInfo(
                localHour: 13,
                isLateNight: false,
                sleepNeedMin: 450,
                suggestedWindDownAt: nil,
                lateNightScreenMin: 0,
                guardState: "idle"
            ),
            wakeBriefing: DesktopStatus.WakeBriefingInfo(
                ready: true,
                firstMorningSyncNeeded: false
            )
        )
    }
}
