import Foundation
import MalexOSCore

enum CraftPolishTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("HUDToastCopy bottle formats full and half counts") {
            try t.expectEqual(
                HUDToastCopy.bottle(todayBottles: 4, goalBottles: 7, half: false),
                "+1 Bottle · 4/7"
            )
            try t.expectEqual(
                HUDToastCopy.bottle(todayBottles: 3.5, goalBottles: 7, half: true),
                "+½ Bottle · 3.5/7"
            )
        }

        t.test("HUDToastCopy focus started includes subject") {
            try t.expectEqual(
                HUDToastCopy.focusStarted(subject: "Deep work"),
                "Focus started · Deep work"
            )
        }

        t.test("AppConfig Wave 17 defaults and invalid MenuBarStyle fallback") {
            try MainActor.assumeIsolated {
                let suiteName = "malexos.craftpolish.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suiteName) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suiteName)

                let config = AppConfig(defaults: defaults)
                try t.expectEqual(config.autoPauseFocusOnLock, true)
                try t.expectEqual(config.autoResumeFocusOnUnlock, false)
                try t.expectEqual(config.autoFocusNudgeEnabled, true)
                try t.expectEqual(config.menuBarStyle, .full)
                try t.expectEqual(config.hotkeysEnabled, true)
                try t.expectEqual(config.hotkeySpotlightEnabled, true)
                try t.expectEqual(config.hotkeyOCREnabled, true)
                try t.expectEqual(config.hotkeyBottleEnabled, true)
                try t.expectEqual(config.hotkeyFocusEnabled, true)
                try t.expectEqual(config.hotKeyEnablement, .allEnabled)

                defaults.set("neon", forKey: AppConfig.Keys.menuBarStyle)
                let fallback = AppConfig(defaults: defaults)
                try t.expectEqual(fallback.menuBarStyle, .full)

                defaults.removePersistentDomain(forName: suiteName)
            }
        }
    }
}
