import AppKit
import Foundation
import MalexOSCore

enum Wave23MenuBarOSTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("MenuBarTab maps ⌘1 ⌘2 ⌘3 and ignores bare digits") {
            try t.expectEqual(MenuBarTab.fromCommandDigit("1", commandHeld: true), .now)
            try t.expectEqual(MenuBarTab.fromCommandDigit("2", commandHeld: true), .capture)
            try t.expectEqual(MenuBarTab.fromCommandDigit("3", commandHeld: true), .body)
            try t.expect(MenuBarTab.fromCommandDigit("1", commandHeld: false) == nil)
            try t.expect(MenuBarTab.fromCommandDigit("4", commandHeld: true) == nil)
            try t.expectEqual(MenuBarTab.now.title, "Now")
            try t.expectEqual(MenuBarTab.capture.title, "Capture")
            try t.expectEqual(MenuBarTab.body.title, "Body")
        }

        t.test("StatusItemController clamps popover size to 384 × min(620, visibleFrame.height - 16)") {
            let tall = StatusItemController.popoverContentSize(visibleFrameHeight: 900)
            try t.expectEqual(tall.width, 384)
            try t.expectEqual(tall.height, 620)

            let short = StatusItemController.popoverContentSize(visibleFrameHeight: 600)
            try t.expectEqual(short.width, 384)
            try t.expectEqual(short.height, 584)

            let exact = StatusItemController.popoverContentSize(visibleFrameHeight: 636)
            try t.expectEqual(exact.height, 620)
        }

        t.test("copyingTrackingPaused preserves recentNotes and scratchpadPreview") {
            let notes = [
                DesktopStatus.RecentNote(id: "n1", text: "Ship Wave 23", createdAt: "2026-12-31T14:02:00Z"),
                DesktopStatus.RecentNote(id: "n2", text: "Review snaps", createdAt: "2026-12-31T15:10:00Z")
            ]
            let status = makeStatus(
                recentNotes: notes,
                scratchpadPreview: "…scratch tail",
                trackingPaused: false
            )
            let paused = StatusItemController.copyingTrackingPaused(true, onto: status)
            try t.expect(paused.desktop.trackingPaused)
            try t.expectEqual(paused.recentNotes, notes)
            try t.expectEqual(paused.scratchpadPreview, "…scratch tail")

            let resumed = StatusItemController.copyingTrackingPaused(false, onto: paused)
            try t.expect(!resumed.desktop.trackingPaused)
            try t.expectEqual(resumed.recentNotes, notes)
            try t.expectEqual(resumed.scratchpadPreview, "…scratch tail")
        }

        t.test("applyTrackingPaused keeps Capture-tab notes and scratchpad on the live controller") {
            try MainActor.assumeIsolated {
                let notes = [
                    DesktopStatus.RecentNote(id: "n1", text: "Keep me", createdAt: "2026-12-31T14:02:00Z")
                ]
                let controller = StatusItemController()
                controller.apply(status: makeStatus(
                    recentNotes: notes,
                    scratchpadPreview: "Today scratch",
                    trackingPaused: false
                ))
                controller.applyTrackingPaused(true)
                try t.expectEqual(controller.presentedStatus?.recentNotes, notes)
                try t.expectEqual(controller.presentedStatus?.scratchpadPreview, "Today scratch")
                try t.expect(controller.presentedStatus?.desktop.trackingPaused == true)
            }
        }

        t.test("right-click focus menu titles follow nextFocusHotKeyAction") {
            try t.expectEqual(StatusItemController.focusMenuTitle(for: nil), "Start 25m Focus")

            let running = DesktopStatus.ActiveFocus(
                id: "focus-1",
                kind: "deep_work",
                subject: "Deep work",
                mode: "pomodoro",
                plannedMin: 25,
                startedAt: "2026-12-31T14:00:00Z",
                pausedAt: nil,
                accumulatedMs: 0
            )
            try t.expectEqual(StatusItemController.focusMenuTitle(for: running), "Pause Focus")

            let paused = DesktopStatus.ActiveFocus(
                id: "focus-1",
                kind: "deep_work",
                subject: "Deep work",
                mode: "pomodoro",
                plannedMin: 25,
                startedAt: "2026-12-31T14:00:00Z",
                pausedAt: "2026-12-31T14:10:00Z",
                accumulatedMs: 60_000
            )
            try t.expectEqual(StatusItemController.focusMenuTitle(for: paused), "Resume Focus")
            try t.expectEqual(HUDTitleFormatter.nextFocusHotKeyAction(for: nil), .start)
            try t.expectEqual(HUDTitleFormatter.nextFocusHotKeyAction(for: running), .pause)
            try t.expectEqual(HUDTitleFormatter.nextFocusHotKeyAction(for: paused), .resume)
        }
    }

    private static func makeStatus(
        recentNotes: [DesktopStatus.RecentNote]?,
        scratchpadPreview: String?,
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
                todayMl: 2500,
                goalMl: 3500,
                bottleSizeMl: 500,
                todayBottles: 5,
                goalBottles: 7
            ),
            focus: DesktopStatus.FocusInfo(
                active: nil,
                elapsedSec: 0,
                displayClock: nil
            ),
            tasks: DesktopStatus.TasksInfo(
                openMitCount: 1,
                openMitTitles: ["Ship Wave 23"],
                mitPlanned: 1,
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
            ),
            recentNotes: recentNotes,
            scratchpadPreview: scratchpadPreview
        )
    }
}
