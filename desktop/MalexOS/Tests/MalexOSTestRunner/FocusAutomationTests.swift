import CoreGraphics
import Foundation
import MalexOSCore

enum FocusAutomationTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("FocusLockController pauses only an active unpaused session") {
            let running = makeStatus(focus: makeFocus(pausedAt: nil))
            try t.expect(FocusLockController.evaluateLock(
                status: running,
                autoPauseEnabled: true,
                hasCredentials: true
            ))
            try t.expect(!FocusLockController.evaluateLock(
                status: makeStatus(focus: nil),
                autoPauseEnabled: true,
                hasCredentials: true
            ))
        }

        t.test("FocusLockController never claims a manually paused session") {
            let paused = makeStatus(focus: makeFocus(pausedAt: "2026-12-31T18:00:00Z"))
            try t.expect(!FocusLockController.evaluateLock(
                status: paused,
                autoPauseEnabled: true,
                hasCredentials: true
            ))
        }

        t.test("FocusLockController lock pause stays off without preference or credentials") {
            let running = makeStatus(focus: makeFocus(pausedAt: nil))
            try t.expect(!FocusLockController.evaluateLock(
                status: running,
                autoPauseEnabled: false,
                hasCredentials: true
            ))
            try t.expect(!FocusLockController.evaluateLock(
                status: running,
                autoPauseEnabled: true,
                hasCredentials: false
            ))
            try t.expect(!FocusLockController.evaluateLock(
                status: nil,
                autoPauseEnabled: true,
                hasCredentials: true
            ))
        }

        t.test("FocusLockController unlock at 59m notifies or auto-resumes") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            let pausedAt = now.addingTimeInterval(-59 * 60)
            try t.expectEqual(
                FocusLockController.evaluateUnlock(
                    pausedByLockAt: pausedAt,
                    now: now,
                    autoResumeEnabled: false
                ),
                .notifyResume
            )
            try t.expectEqual(
                FocusLockController.evaluateUnlock(
                    pausedByLockAt: pausedAt,
                    now: now,
                    autoResumeEnabled: true
                ),
                .autoResume
            )
        }

        t.test("FocusLockController unlock at 61m does nothing") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            try t.expectEqual(
                FocusLockController.evaluateUnlock(
                    pausedByLockAt: now.addingTimeInterval(-61 * 60),
                    now: now,
                    autoResumeEnabled: true
                ),
                .none
            )
            try t.expectEqual(
                FocusLockController.evaluateUnlock(
                    pausedByLockAt: nil,
                    now: now,
                    autoResumeEnabled: true
                ),
                .none
            )
        }

        t.test("CircadianGuard zone nudge fires at 900s and not at 899s") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            try t.expect(!CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 899,
                hasActiveFocus: false,
                autoFocusNudgeEnabled: true,
                presentation: .clear,
                lastNudgeAt: nil,
                now: now
            ))
            try t.expect(CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 900,
                hasActiveFocus: false,
                autoFocusNudgeEnabled: true,
                presentation: .clear,
                lastNudgeAt: nil,
                now: now
            ))
        }

        t.test("CircadianGuard zone nudge cooldown is 7200s") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            try t.expect(!CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 900,
                hasActiveFocus: false,
                autoFocusNudgeEnabled: true,
                presentation: .clear,
                lastNudgeAt: now.addingTimeInterval(-7199),
                now: now
            ))
            try t.expect(CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 900,
                hasActiveFocus: false,
                autoFocusNudgeEnabled: true,
                presentation: .clear,
                lastNudgeAt: now.addingTimeInterval(-7200),
                now: now
            ))
        }

        t.test("CircadianGuard zone nudge is suppressed by call, presentation, lock, or active focus") {
            let now = Date(timeIntervalSince1970: 1_767_200_000)
            let suppressed: [PresentationSnapshot] = [
                PresentationSnapshot(isFullscreen: false, isScreenSharing: false, isCall: true, isScreenLocked: false),
                PresentationSnapshot(isFullscreen: true, isScreenSharing: false, isCall: false, isScreenLocked: false),
                PresentationSnapshot(isFullscreen: false, isScreenSharing: true, isCall: false, isScreenLocked: false),
                PresentationSnapshot(isFullscreen: false, isScreenSharing: false, isCall: false, isScreenLocked: true)
            ]
            for snapshot in suppressed {
                try t.expect(!CircadianGuard.evaluateZoneNudge(
                    deepWorkStreakSec: 900,
                    hasActiveFocus: false,
                    autoFocusNudgeEnabled: true,
                    presentation: snapshot,
                    lastNudgeAt: nil,
                    now: now
                ))
            }
            try t.expect(!CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 900,
                hasActiveFocus: true,
                autoFocusNudgeEnabled: true,
                presentation: .clear,
                lastNudgeAt: nil,
                now: now
            ))
            try t.expect(!CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 900,
                hasActiveFocus: false,
                autoFocusNudgeEnabled: false,
                presentation: .clear,
                lastNudgeAt: nil,
                now: now
            ))
        }

        t.test("PresentationGuard windowCoversScreen honors 2pt tolerance") {
            let screen = CGRect(x: 0, y: 0, width: 1440, height: 900)
            try t.expect(PresentationGuard.windowCoversScreen(
                windowBounds: screen,
                screenBounds: screen
            ))
            try t.expect(PresentationGuard.windowCoversScreen(
                windowBounds: CGRect(x: 2, y: 2, width: 1436, height: 896),
                screenBounds: screen
            ))
            try t.expect(!PresentationGuard.windowCoversScreen(
                windowBounds: CGRect(x: 3, y: 0, width: 1437, height: 900),
                screenBounds: screen
            ))
            try t.expect(!PresentationGuard.windowCoversScreen(
                windowBounds: CGRect(x: 0, y: 0, width: 800, height: 600),
                screenBounds: screen
            ))
        }

        t.test("NotificationCenterClient stays safe when unbundled") {
            try t.expect(!NotificationCenterClient.shared.isAvailable || Bundle.main.bundleIdentifier != nil)
            NotificationCenterClient.shared.registerActionCategories()
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "noop",
                identifier: "malexos.test.unbundled",
                categoryIdentifier: NotificationActionID.categoryZoneNudge
            )
        }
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
            accumulatedMs: 0
        )
    }

    private static func makeStatus(focus: DesktopStatus.ActiveFocus?) -> DesktopStatus {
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
                recoveryScore: 84,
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
                isHistorical: false
            ),
            hydration: DesktopStatus.HydrationInfo(
                todayMl: 2000,
                goalMl: 3500,
                bottleSizeMl: 500,
                todayBottles: 4,
                goalBottles: 7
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
