import CoreGraphics
import Foundation
import MalexOSCore

enum OCRAndGuardTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("OCRTextSanitizer drops empty output") {
            try t.expect(OCRTextSanitizer.sanitize("   \n\n  ") == nil)
            try t.expect(OCRTextSanitizer.vaultNotes(from: "") == nil)
            try t.expect(OCRTextSanitizer.journalBullet(from: "\n\t") == nil)
        }

        t.test("OCRTextSanitizer caps Vault notes at 4000") {
            let raw = String(repeating: "a", count: 4500)
            let notes = OCRTextSanitizer.vaultNotes(from: raw)
            try t.expect(notes != nil)
            try t.expectEqual(notes?.count, 4000)
        }

        t.test("OCRTextSanitizer caps Journal bullets at 600") {
            let raw = String(repeating: "b", count: 900)
            let bullet = OCRTextSanitizer.journalBullet(from: raw)
            try t.expect(bullet != nil)
            try t.expectEqual(bullet?.count, 600)
        }

        t.test("OCRTextSanitizer trims and collapses blank lines") {
            let sanitized = OCRTextSanitizer.sanitize("  Hello  \n\n\n\nWorld  ")
            try t.expectEqual(sanitized, "Hello\n\nWorld")
        }

        t.test("OCRTextSanitizer derives a 120-char title") {
            let first = String(repeating: "T", count: 140)
            let title = OCRTextSanitizer.title(from: first + "\nSecond", sourceApp: "Safari")
            try t.expect(title.count <= 120)
            try t.expect(title.hasPrefix("T"))
        }

        t.test("CircadianGuard friction triggers only on gated distraction >= 90s") {
            let distraction = sample(category: .distraction, distractionSec: 90)
            try t.expect(CircadianGuard.evaluateFriction(
                focusActive: true,
                recoveryZone: .green,
                illnessActive: false,
                sample: distraction
            ))
            try t.expect(CircadianGuard.evaluateFriction(
                focusActive: false,
                recoveryZone: .red,
                illnessActive: false,
                sample: distraction
            ))
            try t.expect(CircadianGuard.evaluateFriction(
                focusActive: false,
                recoveryZone: .green,
                illnessActive: true,
                sample: distraction
            ))
            try t.expect(!CircadianGuard.evaluateFriction(
                focusActive: false,
                recoveryZone: .green,
                illnessActive: false,
                sample: distraction
            ))
            try t.expect(!CircadianGuard.evaluateFriction(
                focusActive: true,
                recoveryZone: .green,
                illnessActive: false,
                sample: sample(category: .distraction, distractionSec: 89)
            ))
            try t.expect(!CircadianGuard.evaluateFriction(
                focusActive: true,
                recoveryZone: .green,
                illnessActive: false,
                sample: sample(category: .deepWork, distractionSec: 120)
            ))
        }

        t.test("CircadianGuard friction is suppressed on call or idle") {
            try t.expect(!CircadianGuard.evaluateFriction(
                focusActive: true,
                recoveryZone: .red,
                illnessActive: true,
                sample: sample(category: .distraction, distractionSec: 120, isCall: true)
            ))
            try t.expect(!CircadianGuard.evaluateFriction(
                focusActive: true,
                recoveryZone: .red,
                illnessActive: true,
                sample: sample(category: .distraction, distractionSec: 120, isIdle: true)
            ))
        }

        t.test("CircadianGuard hydration nudge is suppressed during call or idle") {
            let active = sample(category: .deepWork, activeSec: 3000)
            try t.expect(CircadianGuard.evaluateHydrationNudge(
                sample: active,
                todayBottles: 1,
                expectedBottles: 3
            ))
            try t.expect(!CircadianGuard.evaluateHydrationNudge(
                sample: sample(category: .call, activeSec: 3000, isCall: true),
                todayBottles: 1,
                expectedBottles: 3
            ))
            try t.expect(!CircadianGuard.evaluateHydrationNudge(
                sample: sample(category: .idle, activeSec: 3000, isIdle: true),
                todayBottles: 1,
                expectedBottles: 3
            ))
            try t.expect(!CircadianGuard.evaluateHydrationNudge(
                sample: sample(category: .deepWork, activeSec: 2999),
                todayBottles: 1,
                expectedBottles: 3
            ))
        }

        t.test("CircadianGuard hydration nudge accepts half-bottle todayBottles 3.5") {
            let active = sample(category: .deepWork, activeSec: 3000)
            try t.expect(CircadianGuard.evaluateHydrationNudge(
                sample: active,
                todayBottles: 3.5,
                expectedBottles: 4
            ))
            try t.expect(!CircadianGuard.evaluateHydrationNudge(
                sample: active,
                todayBottles: 3.5,
                expectedBottles: 3.5
            ))
            try t.expect(!CircadianGuard.evaluateHydrationNudge(
                sample: active,
                todayBottles: 3.5,
                expectedBottles: 3
            ))
        }

        t.test("CircadianGuard wind-down is skipped when sleepNeedMin is nil") {
            let now = Date()
            try t.expect(!CircadianGuard.evaluateWindDown(
                sleepNeedMin: nil,
                now: now,
                suggestedWindDownAt: now.addingTimeInterval(-60)
            ))
            try t.expect(CircadianGuard.evaluateWindDown(
                sleepNeedMin: 480,
                now: now,
                suggestedWindDownAt: now.addingTimeInterval(-60)
            ))
            try t.expect(!CircadianGuard.evaluateWindDown(
                sleepNeedMin: 480,
                now: now,
                suggestedWindDownAt: now.addingTimeInterval(3600)
            ))
        }

        t.test("CircadianGuard expectedBottlesForHour follows the daytime pace") {
            try t.expectEqual(CircadianGuard.expectedBottlesForHour(8, goalBottles: 7), 0)
            try t.expectEqual(CircadianGuard.expectedBottlesForHour(22, goalBottles: 7), 7)
            try t.expect(CircadianGuard.expectedBottlesForHour(15, goalBottles: 7) > 0)
        }

        t.test("ObsidianMirror filename validator accepts YYYY-MM-DD only") {
            try t.expect(ObsidianMirror.isValidDayDate("2026-12-31"))
            try t.expect(!ObsidianMirror.isValidDayDate("../evil"))
            try t.expect(!ObsidianMirror.isValidDayDate("2026/12/31"))
            try t.expect(!ObsidianMirror.isValidDayDate("2026-12-31.md"))
            try t.expect(!ObsidianMirror.isValidDayDate("2026-12-31/../etc"))
        }

        t.test("NotificationCenterClient stays safe when unbundled") {
            try t.expect(!NotificationCenterClient.shared.isAvailable || Bundle.main.bundleIdentifier != nil)
            NotificationCenterClient.shared.registerActionCategories()
            NotificationCenterClient.shared.post(title: "MalexOS", body: "noop")
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "noop",
                identifier: "malexos.test.lockResume",
                categoryIdentifier: NotificationActionID.categoryLockResume
            )
        }

        t.test("PresentationGuard windowCoversScreen honors 2pt tolerance") {
            let screen = CGRect(x: 0, y: 0, width: 1512, height: 982)
            try t.expect(PresentationGuard.windowCoversScreen(windowBounds: screen, screenBounds: screen))
            try t.expect(PresentationGuard.windowCoversScreen(
                windowBounds: CGRect(x: 2, y: 2, width: 1508, height: 978),
                screenBounds: screen
            ))
            try t.expect(!PresentationGuard.windowCoversScreen(
                windowBounds: CGRect(x: 0, y: 3, width: 1512, height: 979),
                screenBounds: screen
            ))
        }

        t.test("CircadianGuard zone nudge requires 15m of unsuppressed deep work") {
            let now = Date()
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
            try t.expect(!CircadianGuard.evaluateZoneNudge(
                deepWorkStreakSec: 900,
                hasActiveFocus: false,
                autoFocusNudgeEnabled: true,
                presentation: PresentationSnapshot(
                    isFullscreen: false,
                    isScreenSharing: false,
                    isCall: true,
                    isScreenLocked: false
                ),
                lastNudgeAt: nil,
                now: now
            ))
        }
    }

    private static func sample(
        category: DesktopActivityCategory,
        distractionSec: Int = 0,
        activeSec: Int = 0,
        isCall: Bool = false,
        isIdle: Bool = false
    ) -> LiveSampleSnapshot {
        LiveSampleSnapshot(
            category: category,
            appName: "Safari",
            domain: "example.com",
            isCall: isCall,
            isIdle: isIdle,
            continuousActiveSec: activeSec,
            continuousDistractionSec: distractionSec
        )
    }
}
