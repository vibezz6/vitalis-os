import AppKit
import Foundation
import MalexOSCore
import os

enum Wave22SyncDebugTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("WebNavigationPolicy.trustedAppHosts includes both production sibling hosts") {
            let policy = WebNavigationPolicy(appHost: "malex-os.vercel.app")
            let hosts = policy.trustedAppHosts()
            try t.expect(hosts.contains("malex-os.vercel.app"))
            try t.expect(hosts.contains("vitalis-hud.vercel.app"))
            try t.expect(policy.isTrustedAppURL(URL(string: "https://vitalis-hud.vercel.app/today")))
            try t.expect(policy.isConfiguredAppURL(URL(string: "https://malex-os.vercel.app/today")))
            try t.expect(!policy.isConfiguredAppURL(URL(string: "https://vitalis-hud.vercel.app/today")))

            let reverse = WebNavigationPolicy(appHost: "vitalis-hud.vercel.app")
            try t.expect(reverse.trustedAppHosts().contains("malex-os.vercel.app"))
            try t.expect(reverse.trustedAppHosts().contains("vitalis-hud.vercel.app"))

            let local = WebNavigationPolicy(appHost: "127.0.0.1")
            try t.expectEqual(local.trustedAppHosts(), Set(["127.0.0.1"]))
        }

        t.test("DesktopJSBridge.injectionSource(trustedHosts:) injects on both production siblings") {
            let source = DesktopJSBridge.injectionSource(
                trustedHosts: ["malex-os.vercel.app", "vitalis-hud.vercel.app"]
            )
            try t.expect(source.contains("malex-os.vercel.app"))
            try t.expect(source.contains("vitalis-hud.vercel.app"))
            try t.expect(source.contains("trusted.indexOf(host)"))
            try t.expect(source.contains("window.malexDesktop"))

            let delegated = DesktopJSBridge.injectionSource(appHost: "malex-os.vercel.app")
            try t.expect(delegated.contains("malex-os.vercel.app"))
            try t.expect(delegated.contains("window.malexDesktop"))
        }

        t.test("MalexWebViewController ignores /login and /privacy for lastTrustedPath") {
            try MainActor.assumeIsolated {
                _ = NSApplication.shared
                let suite = "malexos.wave22.web.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suite) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suite)
                defer { defaults.removePersistentDomain(forName: suite) }

                let config = AppConfig(defaults: defaults)
                config.baseURLString = "https://malex-os.vercel.app"
                let controller = MalexWebViewController(config: config, keychain: MemoryCredentialStore())

                controller.rememberTrustedPath(from: URL(string: "https://malex-os.vercel.app/today"))
                try t.expectEqual(controller.lastTrustedPath, "/today")

                controller.rememberTrustedPath(from: URL(string: "https://vitalis-hud.vercel.app/journal"))
                try t.expectEqual(controller.lastTrustedPath, "/journal")

                controller.rememberTrustedPath(from: URL(string: "https://malex-os.vercel.app/login"))
                try t.expectEqual(controller.lastTrustedPath, "/journal", "/login must not overwrite lastTrustedPath")

                controller.rememberTrustedPath(from: URL(string: "https://vitalis-hud.vercel.app/privacy"))
                try t.expectEqual(controller.lastTrustedPath, "/journal", "/privacy must not overwrite lastTrustedPath")
            }
        }

        t.test("StatusPoller queues a trailing poll and pollIfStale skips a fresh cache") {
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("malexos-wave22-poll-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }

            let store = StatusCacheStore(fileURL: folder.appendingPathComponent("last-status.json"))
            let api = DelayingStatusAPI(status: try decodeStatusFixture(), delayNanoseconds: 250_000_000)

            try MainActor.assumeIsolated {
                let poller = StatusPoller(api: api, cache: store)
                poller.start()
                try t.expect(waitUntil(timeout: 2) { api.fetchCount >= 1 }, "first poll should start")
                poller.pollNow()
                try t.expect(waitUntil(timeout: 3) { api.fetchCount >= 2 }, "queued pollNow must run after the in-flight poll")
                let trailingStartedAt = Date()
                try t.expect(
                    waitUntil(timeout: 3) {
                        guard let cachedAt = poller.cachedAt else { return false }
                        return cachedAt >= trailingStartedAt
                    },
                    "trailing pollNow must finish before pollIfStale stale-cache checks"
                )

                let afterQueue = api.fetchCount
                poller.pollIfStale(maxAge: 5)
                RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.15))
                try t.expectEqual(api.fetchCount, afterQueue, "pollIfStale must skip a cache younger than 5s")

                poller.pollIfStale(maxAge: 0)
                try t.expect(waitUntil(timeout: 3) { api.fetchCount >= afterQueue + 1 }, "pollIfStale must poll a stale cache")
                poller.stop()
            }
        }

        t.test("StatusPoller pollIfStale does not queue a trailing poll while a poll is in flight") {
            let folder = FileManager.default.temporaryDirectory
                .appendingPathComponent("malexos-wave22-stale-inflight-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }

            let store = StatusCacheStore(fileURL: folder.appendingPathComponent("last-status.json"))
            let api = DelayingStatusAPI(status: try decodeStatusFixture(), delayNanoseconds: 350_000_000)

            try MainActor.assumeIsolated {
                let poller = StatusPoller(api: api, cache: store)
                poller.start()
                try t.expect(waitUntil(timeout: 2) { api.fetchCount >= 1 }, "first poll should start")
                try t.expectEqual(api.fetchCount, 1)

                poller.pollIfStale(maxAge: 0)
                poller.pollIfStale(maxAge: 5)
                poller.setWindowVisible(true)
                RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.08))
                try t.expectEqual(api.fetchCount, 1, "in-flight pollIfStale must not start a second fetch")

                try t.expect(waitUntil(timeout: 3) { poller.cachedAt != nil }, "in-flight poll should finish")
                RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.45))
                try t.expectEqual(
                    api.fetchCount,
                    1,
                    "pollIfStale must not queue a duplicate trailing poll while a poll is already in flight"
                )

                poller.pollNow()
                try t.expect(waitUntil(timeout: 2) { api.fetchCount >= 2 }, "explicit pollNow must still start a fetch")
                poller.pollNow()
                try t.expect(
                    waitUntil(timeout: 3) { api.fetchCount >= 3 },
                    "pollNow must still queue a trailing poll for mutations and unlocks"
                )
                poller.stop()
            }
        }

        t.test("MalexWebViewController coalesces resume status wakes within 1.5s") {
            try MainActor.assumeIsolated {
                _ = NSApplication.shared
                let suite = "malexos.wave22.resume.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suite) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suite)
                defer { defaults.removePersistentDomain(forName: suite) }

                let config = AppConfig(defaults: defaults)
                config.baseURLString = "https://malex-os.vercel.app"
                let controller = MalexWebViewController(config: config, keychain: MemoryCredentialStore())
                _ = controller.view

                var becameActiveCount = 0
                controller.onWindowBecameActive = { becameActiveCount += 1 }

                controller.markPendingWebRefresh()
                controller.handleWindowVisibilityChanged(visible: false)
                controller.handleWindowVisibilityChanged(visible: true)
                try t.expect(controller.lastResumedEventAt != nil, "showShell must stamp lastResumedEventAt when it emits resumed status")
                try t.expect(!controller.pendingWebRefresh)

                let stamped = controller.lastResumedEventAt
                controller.handleWindowBecameActive()
                controller.handleWindowBecameActive()
                try t.expectEqual(becameActiveCount, 0, "didBecomeActive/didBecomeKey within 1.5s must not re-fire resume work")
                try t.expectEqual(controller.lastResumedEventAt, stamped)

                controller.markResumedEvent()
                try t.expect(controller.shouldCoalesceResumedEvent())
            }
        }

        t.test("ActivityClassifier treats Chrome on MalexOS production hosts as deep work") {
            let hud = ActivityClassifier.classify(
                appName: "Google Chrome",
                bundleId: "com.google.Chrome",
                domain: "vitalis-hud.vercel.app",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(hud, .deepWork)

            let primary = ActivityClassifier.classify(
                appName: "Google Chrome",
                bundleId: "com.google.Chrome",
                domain: "malex-os.vercel.app",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(primary, .deepWork)

            let hn = ActivityClassifier.classify(
                appName: "Google Chrome",
                bundleId: "com.google.Chrome",
                domain: "news.ycombinator.com",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(hn, .shallow)
        }

        t.test("DesktopStatus decodes optional habit exempt and WHOOP lastSyncError") {
            let withFields = try JSONDecoder().decode(DesktopStatus.self, from: statusJSON(
                habitExempt: true,
                lastSyncError: "partial window"
            ).data(using: .utf8)!)
            try t.expectEqual(withFields.habits.items.first?.exempt, true)
            try t.expectEqual(withFields.whoop.lastSyncError, "partial window")
            try t.expect(withFields.habits.items.first?.isSettled == true)

            let omitted = try JSONDecoder().decode(DesktopStatus.self, from: statusJSON(
                habitExempt: nil,
                lastSyncError: nil
            ).data(using: .utf8)!)
            try t.expect(omitted.habits.items.first?.exempt == nil)
            try t.expect(omitted.whoop.lastSyncError == nil)
            try t.expectEqual(omitted.habits.items.first?.completed, false)
        }
    }

    private static func waitUntil(timeout: TimeInterval, _ predicate: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if predicate() { return true }
            RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
        return predicate()
    }

    private static func decodeStatusFixture() throws -> DesktopStatus {
        try JSONDecoder().decode(DesktopStatus.self, from: statusJSON(habitExempt: nil, lastSyncError: nil).data(using: .utf8)!)
    }

    private static func statusJSON(habitExempt: Bool?, lastSyncError: String?) -> String {
        let exemptField: String
        if let habitExempt {
            exemptField = ", \"exempt\": \(habitExempt ? "true" : "false")"
        } else {
            exemptField = ""
        }
        let errorField: String
        if let lastSyncError {
            errorField = "\"\(lastSyncError)\""
        } else {
            errorField = "null"
        }
        let includeError = lastSyncError != nil
        return """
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
            "lastSyncErrorCode": null\(includeError ? ",\n            \"lastSyncError\": \(errorField)" : "")
          },
          "vitals": {
            "dayDate": "2026-12-31",
            "recoveryScore": 78,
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
              { "id": "habit-2", "name": "Read", "completed": false\(exemptField) }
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
    }
}

private final class MemoryCredentialStore: DesktopCredentialStoring, @unchecked Sendable {
    var credentials: DesktopSessionCredentials?

    func save(_ credentials: DesktopSessionCredentials) throws {
        self.credentials = credentials
    }

    func load() -> DesktopSessionCredentials? {
        credentials
    }

    func clear() {
        credentials = nil
    }

    func hasCredentials() -> Bool {
        credentials != nil
    }
}

private final class DelayingStatusAPI: DesktopAPIClienting, @unchecked Sendable {
    private let fetchCountLock = OSAllocatedUnfairLock(initialState: 0)
    private let status: DesktopStatus
    private let delayNanoseconds: UInt64

    var fetchCount: Int {
        fetchCountLock.withLock { $0 }
    }

    init(status: DesktopStatus, delayNanoseconds: UInt64) {
        self.status = status
        self.delayNanoseconds = delayNanoseconds
    }

    func hasCredentials() -> Bool { true }

    func fetchStatus() async throws -> DesktopStatus {
        fetchCountLock.withLock { $0 += 1 }
        try await Task.sleep(nanoseconds: delayNanoseconds)
        return status
    }

    func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse {
        TelemetryResponse(ok: true, upserted: 0, todayDate: "2026-12-31")
    }

    func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse {
        QuickActionResponse(ok: true, action: body.action, status: nil)
    }

    func postWhoopSync() async throws -> Bool { true }

    func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse {
        DayMarkdownResponse(ok: true, dayDate: dayDate, markdown: "# Today")
    }
}
