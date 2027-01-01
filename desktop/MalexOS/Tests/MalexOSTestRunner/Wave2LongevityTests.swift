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
    }
}
