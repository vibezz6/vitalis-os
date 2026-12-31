import AppKit
import Foundation
import MalexOSCore

enum PerfEngineTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("StatusPoller adaptive intervals are 30/90/120 with positive tolerance") {
            let visible = StatusPoller.adaptiveCadence(windowVisible: true, screenLocked: false, lowPowerMode: false)
            try t.expectEqual(visible.interval, 30)
            try t.expectEqual(visible.tolerance, 5)
            try t.expect(visible.tolerance > 0)

            let hidden = StatusPoller.adaptiveCadence(windowVisible: false, screenLocked: false, lowPowerMode: false)
            try t.expectEqual(hidden.interval, 90)
            try t.expectEqual(hidden.tolerance, 15)
            try t.expect(hidden.tolerance > 0)

            let locked = StatusPoller.adaptiveCadence(windowVisible: true, screenLocked: true, lowPowerMode: false)
            try t.expectEqual(locked.interval, 120)
            try t.expectEqual(locked.tolerance, 20)

            let lowPower = StatusPoller.adaptiveCadence(windowVisible: false, screenLocked: false, lowPowerMode: true)
            try t.expectEqual(lowPower.interval, 120)
            try t.expectEqual(lowPower.tolerance, 20)
        }

        t.test("StatusPoller setWindowVisible and setScreenLocked update currentInterval") {
            try MainActor.assumeIsolated {
                let poller = StatusPoller(api: StubDesktopAPI())
                poller.setWindowVisible(true)
                try t.expectEqual(poller.currentInterval, ProcessInfo.processInfo.isLowPowerModeEnabled ? 120 : 30)
                try t.expect(poller.currentTolerance > 0)

                poller.setWindowVisible(false)
                if !ProcessInfo.processInfo.isLowPowerModeEnabled {
                    try t.expectEqual(poller.currentInterval, 90)
                    try t.expectEqual(poller.currentTolerance, 15)
                }

                poller.setScreenLocked(true)
                try t.expectEqual(poller.currentInterval, 120)
                try t.expectEqual(poller.currentTolerance, 20)
            }
        }

        t.test("WebShellLifecycleState raw values cover the hibernation machine") {
            try t.expectEqual(WebShellLifecycleState.liveVisible.rawValue, "liveVisible")
            try t.expectEqual(WebShellLifecycleState.liveHidden.rawValue, "liveHidden")
            try t.expectEqual(WebShellLifecycleState.hibernated.rawValue, "hibernated")
            try t.expectEqual(WebShellLifecycleState.authWake.rawValue, "authWake")
            try t.expectEqual(WebShellLifecycleState.tearingDown.rawValue, "tearingDown")
        }

        t.test("DesktopJSBridge visibilityScript sets data-malex-bg and dispatches malex-desktop") {
            let hidden = DesktopJSBridge.visibilityScript(hidden: true, hibernating: false)
            try t.expect(hidden.contains("document.documentElement.dataset.malexBg = '1'"))
            try t.expect(hidden.contains("CustomEvent('malex-desktop'"))
            try t.expect(hidden.contains("name: 'visibility'"))
            try t.expect(hidden.contains("hidden: true"))
            try t.expect(hidden.contains("hibernating: false"))

            let hibernating = DesktopJSBridge.visibilityScript(hidden: true, hibernating: true)
            try t.expect(hibernating.contains("hibernating: true"))

            let visible = DesktopJSBridge.visibilityScript(hidden: false, hibernating: false)
            try t.expect(visible.contains("document.documentElement.dataset.malexBg = '0'"))
            try t.expect(visible.contains("hidden: false"))
        }

        t.test("DesktopJSBridge pairScript reports HTTP status on pairFailed") {
            let script = DesktopJSBridge.pairScript(label: "MacBook", deviceId: "11111111-1111-4111-8111-111111111111")
            try t.expect(script.contains("pairFailed"))
            try t.expect(script.contains("status: status || 0") || script.contains("status:"))
            try t.expect(script.contains("result.status") || script.contains("response.status"))
            try t.expect(script.contains("/api/desktop/pair"))
        }

        t.test("MalexWebViewController refuses hibernation while pair, token wait, load, or visible") {
            try t.expect(!MalexWebViewController.canHibernate(
                pairInFlight: true,
                waitingForToken: false,
                isLoading: false,
                isWindowVisible: false,
                state: .liveHidden
            ))
            try t.expect(!MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: true,
                isLoading: false,
                isWindowVisible: false,
                state: .liveHidden
            ))
            try t.expect(!MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: false,
                isLoading: true,
                isWindowVisible: false,
                state: .liveHidden
            ))
            try t.expect(!MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: false,
                isLoading: false,
                isWindowVisible: true,
                state: .liveHidden
            ))
            try t.expect(MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: false,
                isLoading: false,
                isWindowVisible: false,
                state: .liveHidden
            ))
            try t.expect(!MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: false,
                isLoading: false,
                isWindowVisible: false,
                state: .hibernated
            ))
        }

        t.test("MalexWebViewController canHibernate refuses authWake so token renewal cannot tear down WKWebView") {
            try t.expect(!MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: false,
                isLoading: false,
                isWindowVisible: false,
                state: .authWake
            ))
            try t.expect(MalexWebViewController.canHibernate(
                pairInFlight: false,
                waitingForToken: false,
                isLoading: false,
                isWindowVisible: false,
                state: .liveHidden
            ))
        }

        t.test("MalexWebViewController hide and hibernateNowIfHidden reach hibernated") {
            try MainActor.assumeIsolated {
                _ = NSApplication.shared
                let suite = "malexos.perf.web.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suite) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suite)
                let config = AppConfig(defaults: defaults)
                config.baseURLString = "http://127.0.0.1:1"
                config.webHibernateDelaySec = 0
                let controller = MalexWebViewController(config: config, keychain: MemoryCredentialStore())
                _ = controller.view
                controller.handleWindowVisibilityChanged(visible: false)
                try t.expectEqual(controller.lifecycleState, .liveHidden)
                try t.expect(!controller.isWindowVisible)

                _ = waitUntil(timeout: 5.0) { !controller.isWebViewLoading }
                controller.hibernateNowIfHidden()
                let hibernated = waitUntil(timeout: 4.0) {
                    controller.lifecycleState == .hibernated || controller.lifecycleState == .tearingDown
                }
                try t.expect(hibernated, "Expected hibernation to start while hidden")
                let finished = waitUntil(timeout: 4.0) {
                    controller.lifecycleState == .hibernated
                }
                try t.expect(finished)
                try t.expectEqual(controller.lifecycleState, .hibernated)
                try t.expect(controller.lastHibernatedAt != nil)

                controller.handleWindowVisibilityChanged(visible: true)
                try t.expectEqual(controller.lifecycleState, .liveVisible)
                defaults.removePersistentDomain(forName: suite)
            }
        }

        t.test("DesktopAPIClient keeps keychain on transient renewal failure") {
            try runAPIClientTest { store, client, outcome in
                outcome.value = .transientFailure("offline")
                StubURLProtocol.statusCode = 401
                store.credentials = DesktopSessionCredentials(
                    deviceId: "11111111-1111-4111-8111-111111111111",
                    label: "MacBook",
                    accessToken: "old-token",
                    refreshToken: nil,
                    expiresAt: Date().timeIntervalSince1970 + 3_600
                )
                do {
                    _ = try await client.fetchStatus()
                    throw TestFailure(message: "Expected fetchStatus to fail")
                } catch {
                    try t.expect(store.credentials != nil, "Transient renewal must not clear credentials")
                    try t.expectEqual(store.clearCount, 0)
                }
            }
        }

        t.test("DesktopAPIClient clears keychain on confirmed signed-out pair") {
            try runAPIClientTest { store, client, outcome in
                outcome.value = .signedOut
                StubURLProtocol.statusCode = 401
                store.credentials = DesktopSessionCredentials(
                    deviceId: "11111111-1111-4111-8111-111111111111",
                    label: "MacBook",
                    accessToken: "old-token",
                    refreshToken: nil,
                    expiresAt: Date().timeIntervalSince1970 + 3_600
                )
                do {
                    _ = try await client.fetchStatus()
                    throw TestFailure(message: "Expected fetchStatus to fail")
                } catch {
                    try t.expect(store.credentials == nil, "Confirmed signed-out must clear credentials")
                    try t.expect(store.clearCount >= 1)
                }
            }
        }

        t.test("DesktopAPIClient clears keychain after a freshly minted token still returns 401") {
            try runAPIClientTest { store, client, outcome in
                outcome.value = .renewed(
                    DesktopSessionCredentials(
                        deviceId: "11111111-1111-4111-8111-111111111111",
                        label: "MacBook",
                        accessToken: "fresh-token",
                        refreshToken: nil,
                        expiresAt: Date().timeIntervalSince1970 + 3_600
                    )
                )
                StubURLProtocol.statusCode = 401
                store.credentials = DesktopSessionCredentials(
                    deviceId: "11111111-1111-4111-8111-111111111111",
                    label: "MacBook",
                    accessToken: "old-token",
                    refreshToken: nil,
                    expiresAt: Date().timeIntervalSince1970 + 3_600
                )
                do {
                    _ = try await client.fetchStatus()
                    throw TestFailure(message: "Expected fetchStatus to fail")
                } catch {
                    try t.expect(store.credentials == nil, "Double 401 must clear credentials")
                    try t.expect(store.clearCount >= 1)
                }
            }
        }

        t.test("ObsidianMirror skips redundant writes and respects the 5 minute throttle") {
            try MainActor.assumeIsolated {
                let suite = "malexos.perf.obsidian.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suite) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suite)
                let folder = FileManager.default.temporaryDirectory.appendingPathComponent(suite, isDirectory: true)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let store = ObsidianBookmarkStore(defaults: defaults)
                store.save(url: folder)

                let api = StubDesktopAPI()
                api.markdown = "# Today\nSame body"
                let mirror = ObsidianMirror(api: api, store: store)

                try waitForMainActor(timeout: 3) {
                    await mirror.syncTodayAndWait(dayDate: "2026-12-31", force: true)
                }
                try t.expectEqual(mirror.diskWriteCount, 1)
                try t.expectEqual(api.dayMarkdownCalls, 1)

                try waitForMainActor(timeout: 3) {
                    await mirror.syncTodayAndWait(dayDate: "2026-12-31", force: true)
                }
                try t.expectEqual(mirror.diskWriteCount, 1)
                try t.expect(mirror.skippedUnchangedWriteCount >= 1)

                mirror.syncToday(dayDate: "2026-12-31")
                try t.expect(mirror.skippedThrottleCount >= 1)
                try t.expect(mirror.shouldThrottle(dayDate: "2026-12-31", now: Date()))
                try t.expect(!mirror.shouldThrottle(dayDate: "2026-12-30", now: Date()))

                defaults.removePersistentDomain(forName: suite)
                try? FileManager.default.removeItem(at: folder)
            }
        }

        t.test("CircadianGuard starts with nil API and schedules zero timers when disabled") {
            try MainActor.assumeIsolated {
                let disabled = CircadianGuard(enabledProvider: { false })
                try t.expect(!disabled.hasAttachedAPI)
                try t.expect(!disabled.isWindDownTimerScheduled)

                let enabled = CircadianGuard(enabledProvider: { true })
                try t.expect(!enabled.hasAttachedAPI)
                try t.expect(enabled.isWindDownTimerScheduled)
                try t.expect(enabled.nextScheduledWindDownAt != nil)
            }
        }

        t.test("ProcessResourceSampler returns positive host memory without spawning subprocesses") {
            let sample = ProcessResourceSampler.sample()
            try t.expect(sample.hostMemoryMB > 0, "Host memory should be positive")
            try t.expect(sample.webkitMemoryMB >= 0)
            try t.expect(sample.webkitProcessCount >= 0)
            try t.expect(!sample.thermalState.isEmpty)
        }

        t.test("PresentationGuard shared snapshot path uses windowCoversScreen") {
            let screen = CGRect(x: 0, y: 0, width: 1512, height: 982)
            try t.expect(PresentationGuard.windowCoversScreen(windowBounds: screen, screenBounds: screen))
            try MainActor.assumeIsolated {
                let guarder = PresentationGuard(isLockedProvider: { false })
                let snapshot = guarder.snapshot(
                    isCall: false,
                    frontmostCoversScreen: true,
                    frontmostBundleID: "com.apple.Safari"
                )
                try t.expect(snapshot.isFullscreen)
                try t.expect(!snapshot.isCall)
            }
        }

        t.test("ActivityMonitorService cadence labels cover active, idle, low-power, and lock") {
            let active = ActivityMonitorService.cadence(
                isPaused: false,
                isScreenLocked: false,
                isIdle: false,
                isCall: false,
                lowPowerMode: false
            )
            try t.expectEqual(active.interval, 5)
            try t.expectEqual(active.label, "5s active")
            try t.expect(active.tolerance > 0)

            let idle = ActivityMonitorService.cadence(
                isPaused: false,
                isScreenLocked: false,
                isIdle: true,
                isCall: false,
                lowPowerMode: false
            )
            try t.expectEqual(idle.interval, 15)
            try t.expectEqual(idle.label, "15s idle")

            let lowPower = ActivityMonitorService.cadence(
                isPaused: false,
                isScreenLocked: false,
                isIdle: false,
                isCall: false,
                lowPowerMode: true
            )
            try t.expectEqual(lowPower.label, "15s low-power")

            let locked = ActivityMonitorService.cadence(
                isPaused: false,
                isScreenLocked: true,
                isIdle: false,
                isCall: false,
                lowPowerMode: false
            )
            try t.expectEqual(locked.label, "paused (locked)")
        }

        t.test("AppConfig persists webHibernateDelaySec choices") {
            try MainActor.assumeIsolated {
                let suite = "malexos.perf.config.\(UUID().uuidString)"
                guard let defaults = UserDefaults(suiteName: suite) else {
                    throw TestFailure(message: "Could not create isolated UserDefaults suite")
                }
                defaults.removePersistentDomain(forName: suite)
                let config = AppConfig(defaults: defaults)
                try t.expectEqual(config.webHibernateDelaySec, 300)
                config.webHibernateDelaySec = 120
                try t.expectEqual(defaults.integer(forKey: AppConfig.Keys.webHibernateDelaySec), 120)
                config.webHibernateDelaySec = 0
                try t.expectEqual(config.webHibernateDelaySec, 0)
                defaults.removePersistentDomain(forName: suite)
            }
        }

        t.test("DesktopDiagnosticsSnapshot keeps resources optional for existing call sites") {
            let snapshot = DesktopDiagnosticsSnapshot(
                paired: false,
                deviceId: "",
                deviceLabel: "",
                trackingPaused: false,
                pendingQueueCount: 0,
                lastUploadedAt: nil,
                lastUploadError: nil,
                lastPolledAt: nil,
                currentSample: nil
            )
            try t.expect(snapshot.resources == nil)
        }
    }

    private static func runAPIClientTest(
        _ body: @escaping (MemoryCredentialStore, DesktopAPIClient, OutcomeBox) async throws -> Void
    ) throws {
        let store = MemoryCredentialStore()
        let outcome = OutcomeBox()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubURLProtocol.self]
        let session = URLSession(configuration: configuration)
        let client = DesktopAPIClient(
            baseURLProvider: { URL(string: "https://malex-os.example")! },
            credentialStore: store,
            session: session,
            rePairOutcomeProvider: { outcome.value }
        )
        try waitForMainActor(timeout: 8) {
            try await body(store, client, outcome)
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

    private static func waitForMainActor(timeout: TimeInterval, _ work: @escaping () async throws -> Void) throws {
        var finished = false
        var caught: Error?
        Task {
            do {
                try await work()
            } catch {
                caught = error
            }
            finished = true
        }
        let ok = waitUntil(timeout: timeout) { finished }
        if let caught { throw caught }
        if !ok {
            throw TestFailure(message: "Timed out waiting for async test work")
        }
    }
}

private final class OutcomeBox: @unchecked Sendable {
    var value: TokenRenewalOutcome = .transientFailure("unset")
}

private final class MemoryCredentialStore: DesktopCredentialStoring, @unchecked Sendable {
    var credentials: DesktopSessionCredentials?
    var clearCount = 0

    func save(_ credentials: DesktopSessionCredentials) throws {
        self.credentials = credentials
    }

    func load() -> DesktopSessionCredentials? {
        credentials
    }

    func clear() {
        clearCount += 1
        credentials = nil
    }

    func hasCredentials() -> Bool {
        credentials != nil
    }
}

private final class StubDesktopAPI: DesktopAPIClienting, @unchecked Sendable {
    var markdown = "# Today"
    var dayMarkdownCalls = 0

    func hasCredentials() -> Bool { true }

    func fetchStatus() async throws -> DesktopStatus {
        throw DesktopAPIError.network("stub")
    }

    func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse {
        TelemetryResponse(ok: true, upserted: 0, todayDate: "2026-12-31")
    }

    func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse {
        QuickActionResponse(ok: true, action: body.action, status: nil)
    }

    func postWhoopSync() async throws -> Bool { true }

    func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse {
        dayMarkdownCalls += 1
        return DayMarkdownResponse(ok: true, dayDate: dayDate, markdown: markdown)
    }
}

private final class StubURLProtocol: URLProtocol {
    static var statusCode = 401

    override class func canInit(with request: URLRequest) -> Bool { true }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url ?? URL(string: "https://malex-os.example")!
        let response = HTTPURLResponse(
            url: url,
            statusCode: Self.statusCode,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("{\"error\":\"unauthorized\"}".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
