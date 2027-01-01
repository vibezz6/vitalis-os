import AppKit
import Foundation
import MalexOSCore
import WebKit

enum Wave2LongevityTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("BoundedFocusIdHistory enforces FIFO cap and deduplicates over hundreds of sessions") {
            var history = BoundedFocusIdHistory(maxEntries: 8)
            for i in 1...200 {
                let inserted = history.insert("focus-\(i)")
                try t.expect(inserted)
            }
            try t.expectEqual(history.count, 8)
            try t.expect(!history.contains("focus-1"))
            try t.expect(!history.contains("focus-192"))
            try t.expect(history.contains("focus-193"))
            try t.expect(history.contains("focus-200"))

            // Duplicate insert does not shift count or re-insert
            try t.expect(!history.insert("focus-200"))
            try t.expectEqual(history.count, 8)

            // Prune keeps cap intact and removeAll clears cleanly
            history.prune(retaining: "focus-200")
            try t.expect(history.contains("focus-200"))
            try t.expectEqual(history.count, 8)
            history.removeAll()
            try t.expectEqual(history.count, 0)
        }

        t.test("StatusItemController dispatches typed MalexCommand bus and guards ritual re-entry") {
            try MainActor.assumeIsolated {
                var received: [String] = []
                let controller = StatusItemController(onCommand: { command in
                    switch command {
                    case .hydrateBottle: received.append("hydrateBottle")
                    case .syncWhoop: received.append("syncWhoop")
                    case .lockMorningPlan(let promote): received.append("lockMorning:\(promote)")
                    case .setSimpleMode(let enabled): received.append("simple:\(enabled)")
                    default: received.append("other")
                    }
                })

                controller.dispatchCommand(.hydrateBottle)
                controller.dispatchCommand(.syncWhoop)
                controller.dispatchCommand(.setSimpleMode(true))
                controller.dispatchCommand(.lockMorningPlan(promoteYesterdayDrafts: false))
                // Second rapid tap while ritual action is in-flight must be ignored
                controller.dispatchCommand(.lockMorningPlan(promoteYesterdayDrafts: true))
                controller.setRitualActionInFlight(false)
                controller.dispatchCommand(.lockMorningPlan(promoteYesterdayDrafts: true))

                try t.expectEqual(received, [
                    "hydrateBottle",
                    "syncWhoop",
                    "simple:true",
                    "lockMorning:false",
                    "lockMorning:true"
                ])
            }
        }

        t.test("MalexWebViewController builds dynamic bundle version user-agent with safe fallback") {
            let ua = MalexWebViewController.desktopUserAgentApplicationName()
            try t.expect(ua.hasPrefix("MalexOSDesktop/"))
            let suffix = String(ua.dropFirst("MalexOSDesktop/".count))
            try t.expect(!suffix.isEmpty)
        }

        t.test("MalexWebViewController hibernation cache hygiene only sweeps transient caches and honors interval") {
            let types = MalexWebViewController.hibernationTransientCacheTypes
            try t.expect(types.contains(WKWebsiteDataTypeMemoryCache))
            try t.expect(types.contains(WKWebsiteDataTypeFetchCache))
            try t.expect(!types.contains(WKWebsiteDataTypeCookies))
            try t.expect(!types.contains(WKWebsiteDataTypeLocalStorage))
            try t.expect(!types.contains(WKWebsiteDataTypeSessionStorage))
            try t.expect(!types.contains(WKWebsiteDataTypeIndexedDBDatabases))

            let t0 = Date(timeIntervalSince1970: 1_800_000_000)
            try t.expect(MalexWebViewController.shouldRunHibernationCacheHygiene(lastCleanedAt: nil, now: t0))
            try t.expect(!MalexWebViewController.shouldRunHibernationCacheHygiene(
                lastCleanedAt: t0,
                now: t0.addingTimeInterval(3600),
                minimumInterval: 6 * 3600
            ))
            try t.expect(MalexWebViewController.shouldRunHibernationCacheHygiene(
                lastCleanedAt: t0,
                now: t0.addingTimeInterval(6 * 3600 + 1),
                minimumInterval: 6 * 3600
            ))
        }

        t.test("QuickActionRequest encodes full Lock-In stop telemetry including appBreakdown") {
            let req = QuickActionRequest(
                action: "focus_stop",
                focusRating: 5,
                isLockIn: true,
                presetKey: "malex-math",
                verifiedSec: 2700,
                trimmedIdleSec: 180,
                idlePauses: 1,
                appBreakdown: [
                    LockInAppSlice(app: "Safari", domain: "malex-app.vercel.app", sec: 2100),
                    LockInAppSlice(app: "Cursor", domain: nil, sec: 600)
                ]
            )
            let data = try JSONEncoder().encode(req)
            let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            try t.expectEqual(json?["action"] as? String, "focus_stop")
            try t.expectEqual(json?["isLockIn"] as? Bool, true)
            try t.expectEqual(json?["presetKey"] as? String, "malex-math")
            try t.expectEqual(json?["verifiedSec"] as? Int, 2700)
            try t.expectEqual(json?["trimmedIdleSec"] as? Int, 180)
            try t.expectEqual(json?["idlePauses"] as? Int, 1)
            let slices = json?["appBreakdown"] as? [[String: Any]]
            try t.expectEqual(slices?.count, 2)
            try t.expectEqual(slices?.first?["app"] as? String, "Safari")
            try t.expectEqual(slices?.first?["domain"] as? String, "malex-app.vercel.app")
        }

        t.test("LockInSessionEngine tracks distraction drift and computes progressFraction cleanly") {
            try MainActor.assumeIsolated {
                final class TestClock: @unchecked Sendable {
                    var now = Date(timeIntervalSince1970: 1_800_000_000)
                }
                let clock = TestClock()
                let engine = LockInSessionEngine(idleThresholdProvider: { 180 }, nowProvider: { clock.now })
                _ = engine.start(customSubject: "GED Prep", kind: "study", mode: "countdown", plannedMin: 40)
                try t.expectEqual(engine.progressFraction(at: clock.now), 0.0)

                clock.now = clock.now.addingTimeInterval(20 * 60)
                engine.recordVerificationSample(
                    idleSeconds: 2,
                    appName: "Safari",
                    domain: "youtube.com",
                    isPrivate: false,
                    isCall: false,
                    isDistraction: true,
                    sampleIntervalSec: 5
                )
                try t.expect(engine.isCurrentAppDistraction)
                try t.expectEqual(engine.currentAppName, "Safari")
                try t.expect(abs(engine.progressFraction(at: clock.now) - 0.5) < 0.001)

                // Returning to deep work clears drift immediately
                engine.recordVerificationSample(
                    idleSeconds: 1,
                    appName: "Cursor",
                    domain: nil,
                    isPrivate: false,
                    isCall: false,
                    isDistraction: false,
                    sampleIntervalSec: 5
                )
                try t.expect(!engine.isCurrentAppDistraction)
                try t.expectEqual(engine.currentAppName, "Cursor")

                // Private window redacts app name and never flags drift
                engine.recordVerificationSample(
                    idleSeconds: 1,
                    appName: "1Password",
                    domain: nil,
                    isPrivate: true,
                    isCall: false,
                    isDistraction: true,
                    sampleIntervalSec: 5
                )
                try t.expect(!engine.isCurrentAppDistraction)
                try t.expect(engine.currentAppName == nil)

                let payload = engine.finish(focusRating: 5, notes: nil)
                try t.expect(payload != nil)
                try t.expect(!engine.isCurrentAppDistraction)
                try t.expect(engine.currentAppName == nil)
            }
        }

        t.test("ActivityClassifier recognizes Alex study, math, GED, reading, and coding domains/apps as deepWork") {
            let studyHosts = ["malex-app.vercel.app", "www.khanacademy.org", "ged.com", "desmos.com", "developer.apple.com", "claude.ai"]
            for host in studyHosts {
                let normalized = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
                let cat = ActivityClassifier.classify(
                    appName: "Safari",
                    bundleId: "com.apple.Safari",
                    domain: normalized,
                    isCall: false,
                    isIdle: false,
                    isPrivate: false
                )
                try t.expectEqual(cat, .deepWork)
            }

            let ankiCat = ActivityClassifier.classify(
                appName: "Anki",
                bundleId: "net.ankiweb.dtop",
                domain: nil,
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(ankiCat, .deepWork)

            let booksCat = ActivityClassifier.classify(
                appName: "Books",
                bundleId: "com.apple.iBooksX",
                domain: nil,
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(booksCat, .deepWork)

            let ytCat = ActivityClassifier.classify(
                appName: "Safari",
                bundleId: "com.apple.Safari",
                domain: "youtube.com",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(ytCat, .distraction)
        }

        t.test("SpotlightLockInSelection maps LockInPreset defaults cleanly for global launch") {
            guard let mathPreset = LockInPreset.defaults.first(where: { $0.key == "malex-math" }) else {
                throw TestFailure(message: "Missing malex-math preset")
            }
            let selection = SpotlightLockInSelection.from(preset: mathPreset)
            try t.expectEqual(selection.subject, "Malex Math")
            try t.expectEqual(selection.presetKey, "malex-math")
            try t.expectEqual(selection.kind, "study")
            try t.expectEqual(selection.mode, "stopwatch")
            try t.expectEqual(selection.launchUrl, "https://malex-app.vercel.app")
        }
    }
}
