import Foundation
import MalexOSCore

enum MenuBarCompanionTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("sparklineDots pads to 7 entries and zone hex colors match WHOOP") {
            let paddedNil = HUDTitleFormatter.sparklineDots(from: nil)
            try t.expectEqual(paddedNil.count, 7)
            try t.expect(paddedNil.allSatisfy { $0.score == nil && $0.zone == .unknown })

            let partial = [
                RecentRecovery(dayDate: "2026-12-29", score: 71, zone: .green),
                RecentRecovery(dayDate: "2026-12-30", score: nil, zone: .unknown),
                RecentRecovery(dayDate: "2026-12-31", score: 84, zone: .green)
            ]
            let padded = HUDTitleFormatter.sparklineDots(from: partial)
            try t.expectEqual(padded.count, 7)
            try t.expect(padded[0].score == nil && padded[0].zone == .unknown)
            try t.expect(padded[3].score == nil && padded[3].zone == .unknown)
            try t.expectEqual(padded[4].dayDate, "2026-12-29")
            try t.expectEqual(padded[4].score, 71)
            try t.expectEqual(padded[5].dayDate, "2026-12-30")
            try t.expect(padded[5].score == nil)
            try t.expectEqual(padded[6].dayDate, "2026-12-31")
            try t.expectEqual(padded[6].score, 84)

            try t.expectEqual(HUDTitleFormatter.dotHex(zone: .green, score: 84), "#1FD66C")
            try t.expectEqual(HUDTitleFormatter.dotHex(zone: .amber, score: 52), "#F59E0B")
            try t.expectEqual(HUDTitleFormatter.dotHex(zone: .red, score: 28), "#EF4444")
            try t.expectEqual(HUDTitleFormatter.dotHex(zone: .unknown, score: nil), "#919095")
            try t.expectEqual(HUDTitleFormatter.dotHex(zone: .green, score: nil), "#919095")
        }

        t.test("HotKeyEnablement.isEnabled respects master and slot toggles") {
            try t.expect(HotKeyEnablement.allEnabled.isEnabled(.spotlight))
            try t.expect(HotKeyEnablement.allEnabled.isEnabled(.ocr))
            try t.expect(HotKeyEnablement.allEnabled.isEnabled(.bottle))
            try t.expect(HotKeyEnablement.allEnabled.isEnabled(.focus))

            let masterOff = HotKeyEnablement(
                masterEnabled: false,
                spotlight: true,
                ocr: true,
                bottle: true,
                focus: true
            )
            try t.expect(!masterOff.isEnabled(.spotlight))
            try t.expect(!masterOff.isEnabled(.ocr))
            try t.expect(!masterOff.isEnabled(.bottle))
            try t.expect(!masterOff.isEnabled(.focus))

            let bottleOff = HotKeyEnablement(
                masterEnabled: true,
                spotlight: true,
                ocr: true,
                bottle: false,
                focus: true
            )
            try t.expect(bottleOff.isEnabled(.spotlight))
            try t.expect(bottleOff.isEnabled(.ocr))
            try t.expect(!bottleOff.isEnabled(.bottle))
            try t.expect(bottleOff.isEnabled(.focus))
        }

        t.test("nextFocusHotKeyAction cycles start pause resume and never stops") {
            try t.expectEqual(HUDTitleFormatter.nextFocusHotKeyAction(for: nil), .start)

            let running = DesktopStatus.ActiveFocus(
                id: "focus-1",
                kind: "deep_work",
                subject: "Deep work",
                mode: "stopwatch",
                plannedMin: nil,
                startedAt: "2026-12-31T18:00:00Z",
                pausedAt: nil,
                accumulatedMs: 0
            )
            try t.expectEqual(HUDTitleFormatter.nextFocusHotKeyAction(for: running), .pause)

            let paused = DesktopStatus.ActiveFocus(
                id: "focus-1",
                kind: "deep_work",
                subject: "Deep work",
                mode: "stopwatch",
                plannedMin: nil,
                startedAt: "2026-12-31T18:00:00Z",
                pausedAt: "2026-12-31T18:10:00Z",
                accumulatedMs: 600_000
            )
            try t.expectEqual(HUDTitleFormatter.nextFocusHotKeyAction(for: paused), .resume)
        }
    }
}
