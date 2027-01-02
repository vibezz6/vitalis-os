import Foundation
import MalexOSCore

enum V31PrecisionSensorsTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("v3.1 HIDModalityDelta computes wrap-safe deltas and 0..100 cadence score") {
            let t0 = Date(timeIntervalSince1970: 1_798_850_000)
            let snap1 = HIDModalitySnapshot(
                timestamp: t0,
                counters: HIDModalityCounters(keyDown: 100, scrollWheel: 50, leftMouseDown: 20, rightMouseDown: 2, mouseMoved: 500),
                secondsSinceKey: 0.5,
                secondsSinceScroll: 10,
                secondsSinceClick: 3,
                secondsSinceMouseMove: 0.2,
                secondsSinceAnyInput: 0.2
            )
            let snap2 = HIDModalitySnapshot(
                timestamp: t0.addingTimeInterval(5),
                counters: HIDModalityCounters(keyDown: 112, scrollWheel: 53, leftMouseDown: 22, rightMouseDown: 2, mouseMoved: 525),
                secondsSinceKey: 0.1,
                secondsSinceScroll: 1.0,
                secondsSinceClick: 1.0,
                secondsSinceMouseMove: 0.1,
                secondsSinceAnyInput: 0.1
            )
            let delta = HIDModalityDelta.between(previous: snap1, current: snap2)
            try t.expectEqual(delta.keys, 12)
            try t.expectEqual(delta.scrolls, 3)
            try t.expectEqual(delta.clicks, 2)
            try t.expectEqual(delta.mouseMoves, 25)
            try t.expect(delta.inputCadenceScore > 40 && delta.inputCadenceScore <= 100)

            // Unsigned counter wrap-around stays non-negative and bounded
            let wrappedSnap = HIDModalitySnapshot(
                timestamp: t0.addingTimeInterval(10),
                counters: HIDModalityCounters(keyDown: 5, scrollWheel: 0, leftMouseDown: 0, rightMouseDown: 0, mouseMoved: 10),
                secondsSinceKey: 0.5,
                secondsSinceScroll: 10,
                secondsSinceClick: 10,
                secondsSinceMouseMove: 0.5,
                secondsSinceAnyInput: 0.5
            )
            let wrapped = HIDModalityDelta.between(previous: snap2, current: wrappedSnap)
            try t.expectEqual(wrapped.keys, 5)
            try t.expect(wrapped.inputCadenceScore >= 0 && wrapped.inputCadenceScore <= 100)
        }

        t.test("v3.1 EngagementClassifier separates creation, reading (360s cutoff), passive media, call, and AFK") {
            let now = Date(timeIntervalSince1970: 1_798_850_000)

            // 1. Reading Preview PDF with 240s since input stays active_reading (cutoff extends to 360s)
            let readingSnap = HIDModalitySnapshot(
                timestamp: now,
                counters: .zero,
                secondsSinceKey: 400,
                secondsSinceScroll: 240,
                secondsSinceClick: 300,
                secondsSinceMouseMove: 240,
                secondsSinceAnyInput: 240
            )
            let readingDecision = EngagementClassifier.classify(
                now: now,
                snapshot: readingSnap,
                delta: .zero,
                appName: "Preview",
                domain: nil,
                baseIdleThresholdSec: 180,
                isScreenLocked: false,
                isCallActive: false,
                isPassiveMediaActive: false
            )
            try t.expectEqual(readingDecision.mode, .activeReading)
            try t.expectEqual(readingDecision.isIdle, false)
            try t.expectEqual(readingDecision.effectiveIdleThresholdSec, 360)

            // 2. Same 240s idle in Cursor triggers true_afk with backdated lastRealActivityAt
            let codingDecision = EngagementClassifier.classify(
                now: now,
                snapshot: readingSnap,
                delta: .zero,
                appName: "Cursor",
                domain: nil,
                baseIdleThresholdSec: 180,
                isScreenLocked: false,
                isCallActive: false,
                isPassiveMediaActive: false
            )
            try t.expectEqual(codingDecision.mode, .trueAFK)
            try t.expectEqual(codingDecision.isIdle, true)
            try t.expectEqual(codingDecision.lastRealActivityAt, now.addingTimeInterval(-240))

            // 3. Passive media overrides idle up to 45m cap, then falls through to true_afk
            let mediaActive = EngagementClassifier.classify(
                now: now,
                snapshot: readingSnap,
                delta: .zero,
                appName: "Safari",
                domain: "youtube.com",
                baseIdleThresholdSec: 180,
                isScreenLocked: false,
                isCallActive: false,
                isPassiveMediaActive: true,
                passiveMediaContinuousSec: 600
            )
            try t.expectEqual(mediaActive.mode, .passiveMedia)
            try t.expectEqual(mediaActive.isIdle, false)

            let mediaExpired = EngagementClassifier.classify(
                now: now,
                snapshot: readingSnap,
                delta: .zero,
                appName: "Safari",
                domain: "youtube.com",
                baseIdleThresholdSec: 180,
                isScreenLocked: false,
                isCallActive: false,
                isPassiveMediaActive: true,
                passiveMediaContinuousSec: 50 * 60
            )
            try t.expectEqual(mediaExpired.mode, .trueAFK)
            try t.expectEqual(mediaExpired.isIdle, true)

            // 4. Active call overrides idle
            let callDecision = EngagementClassifier.classify(
                now: now,
                snapshot: readingSnap,
                delta: .zero,
                appName: "zoom.us",
                domain: nil,
                baseIdleThresholdSec: 180,
                isScreenLocked: false,
                isCallActive: true,
                isPassiveMediaActive: false
            )
            try t.expectEqual(callDecision.mode, .activeCall)
            try t.expectEqual(callDecision.isIdle, false)
        }

        t.test("v3.1 CallDetectorGuards & MeetingLatch arm after 45s and hold muted calls cleanly") {
            try t.expect(CallDetectorGuards.isIgnoredSystemDaemon(bundleID: "com.apple.CoreSpeech"))
            try t.expect(CallDetectorGuards.isIgnoredSystemDaemon(bundleID: "corespeechd"))
            try t.expect(!CallDetectorGuards.canAnchorCall(bundleID: "com.apple.WebKit.GPU"))
            try t.expect(CallDetectorGuards.canAnchorCall(bundleID: "us.zoom.xos"))
            try t.expect(CallDetectorGuards.isVirtualAudioDriver(name: "Krisp Microphone"))
            try t.expect(CallDetectorGuards.isVirtualAudioDriver(name: "BlackHole 2ch"))

            var latch = MeetingLatch()
            let t0 = Date(timeIntervalSince1970: 1_798_850_000)
            let zoomRunning: Set<String> = ["us.zoom.xos", "com.apple.finder"]

            // Brief 20s mic test should NOT arm latch
            _ = latch.evaluate(now: t0, hasLiveCallEvidence: true, liveAnchorBundleID: "us.zoom.xos", runningBundleIDs: zoomRunning)
            _ = latch.evaluate(now: t0.addingTimeInterval(20), hasLiveCallEvidence: true, liveAnchorBundleID: "us.zoom.xos", runningBundleIDs: zoomRunning)
            let afterShort = latch.evaluate(now: t0.addingTimeInterval(30), hasLiveCallEvidence: false, liveAnchorBundleID: nil, runningBundleIDs: zoomRunning)
            try t.expectEqual(afterShort, false)

            // 50s active call arms latch and holds when muted while Zoom stays open (up to 20 min)
            _ = latch.evaluate(now: t0.addingTimeInterval(60), hasLiveCallEvidence: true, liveAnchorBundleID: "us.zoom.xos", runningBundleIDs: zoomRunning)
            _ = latch.evaluate(now: t0.addingTimeInterval(110), hasLiveCallEvidence: true, liveAnchorBundleID: "us.zoom.xos", runningBundleIDs: zoomRunning)
            try t.expectEqual(latch.isLatched, true)

            let mutedAt10m = latch.evaluate(now: t0.addingTimeInterval(110 + 600), hasLiveCallEvidence: false, liveAnchorBundleID: nil, runningBundleIDs: zoomRunning)
            try t.expectEqual(mutedAt10m, true)

            // Once Zoom quits and 8m base hold expires, latch releases cleanly
            let afterQuitAt9m = latch.evaluate(now: t0.addingTimeInterval(110 + 540), hasLiveCallEvidence: false, liveAnchorBundleID: nil, runningBundleIDs: ["com.apple.finder"])
            try t.expectEqual(afterQuitAt9m, false)
        }

        t.test("v3.1 BrowserDomainReader supports Firefox/Zen, normalizes address-bar URLs, and redacts private windows") {
            try t.expect(BrowserDomainReader.isSupportedBrowser(bundleId: BrowserDomainReader.firefoxBundleId))
            try t.expect(BrowserDomainReader.isSupportedBrowser(bundleId: BrowserDomainReader.zenBundleId))
            try t.expectEqual(BrowserDomainReader.normalizeRawURL("github.com/vibezz6/vitalis-os"), "https://github.com/vibezz6/vitalis-os")
            try t.expectEqual(BrowserDomainReader.normalizeRawURL("not a url"), nil)

            let normal = BrowserDomainReader.buildContext(
                rawURL: "github.com/vibezz6/vitalis-os",
                windowTitle: "vitalis-os — Firefox"
            )
            try t.expectEqual(normal.domain, "github.com")
            try t.expectEqual(normal.isPrivate, false)

            let priv = BrowserDomainReader.buildContext(
                rawURL: "https://github.com/vibezz6",
                windowTitle: "GitHub — Private Browsing"
            )
            try t.expectEqual(priv.isPrivate, true)
            try t.expectEqual(priv.domain, nil)
            try t.expectEqual(priv.rawURL, nil)
        }

        t.test("v3.1 NativeDocumentReader & TerminalProjectDetector discover sanitized project basenames without leaking paths") {
            try t.expectEqual(
                NativeDocumentReader.extractProjectFromIDETitle("IdleMonitor.swift — vitalis-os — Cursor", appName: "Cursor"),
                "vitalis-os"
            )
            try t.expectEqual(
                NativeDocumentReader.sanitizeProjectLabel("/Users/alex/secret/vitalis-os"),
                "Usersalexsecretvitalis-os"
            )

            // Temp repo with .git file (worktree) and .malexos-project override
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("malex-proj-\(UUID().uuidString)", isDirectory: true)
            let repoDir = tmp.appendingPathComponent("vitalis-os", isDirectory: true)
            let nested = repoDir.appendingPathComponent("src/lib", isDirectory: true)
            defer { try? FileManager.default.removeItem(at: tmp) }
            try FileManager.default.createDirectory(at: nested, withIntermediateDirectories: true)
            try "gitdir: /some/worktree\n".write(to: repoDir.appendingPathComponent(".git"), atomically: true, encoding: .utf8)

            try t.expectEqual(TerminalProjectDetector.discoverProjectName(startingAt: nested.path), "vitalis-os")

            try "MalexOS Core\n".write(to: repoDir.appendingPathComponent(".malexos-project"), atomically: true, encoding: .utf8)
            try t.expectEqual(TerminalProjectDetector.discoverProjectName(startingAt: nested.path), "MalexOS Core")
        }

        t.test("v3.1 ActivityClassifier disambiguates YouTube study lectures vs shorts/doomscrolling locally") {
            let lecture = ActivityClassifier.classifyWithContext(
                appName: "Google Chrome",
                bundleId: "com.google.Chrome",
                domain: "youtube.com",
                windowTitle: "(3) Essence of Calculus Chapter 1 - 3Blue1Brown - YouTube",
                rawURL: "https://www.youtube.com/watch?v=WUvTyaaNkzM",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(lecture, .deepWork)

            let shorts = ActivityClassifier.classifyWithContext(
                appName: "Google Chrome",
                bundleId: "com.google.Chrome",
                domain: "youtube.com",
                windowTitle: "Calculus trick #shorts",
                rawURL: "https://www.youtube.com/shorts/abc123",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(shorts, .distraction)

            let rapidHops = ActivityClassifier.classifyWithContext(
                appName: "Google Chrome",
                bundleId: "com.google.Chrome",
                domain: "youtube.com",
                windowTitle: "MIT Linear Algebra Lecture 1",
                rawURL: "https://www.youtube.com/watch?v=xyz",
                isCall: false,
                isIdle: false,
                isPrivate: false,
                recentDeepWorkCompanion: true,
                rapidVideoHops: 5
            )
            try t.expectEqual(rapidHops, .distraction)

            let techReddit = ActivityClassifier.classifyWithContext(
                appName: "Safari",
                bundleId: "com.apple.Safari",
                domain: "reddit.com",
                windowTitle: "Swift 6 concurrency question",
                rawURL: "https://www.reddit.com/r/swift/comments/123/test",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(techReddit, .deepWork)
        }

        t.test("v3.1 ActivitySpanAggregator handles 3-tier micro-switch hysteresis, exact splits, and AFK backdating") {
            let agg = ActivitySpanAggregator()
            let t0 = Date(timeIntervalSince1970: 1_798_850_400) // fixed anchor
            var emitted: [TelemetryBlock] = []

            // 1. 60s of deep work in Cursor [t0 .. t0+60]
            for sec in stride(from: 0, through: 55, by: 5) {
                emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                    timestamp: t0.addingTimeInterval(TimeInterval(sec)),
                    category: .deepWork,
                    appName: "Cursor",
                    bundleId: "com.todesktop.230313mzl4w4u92",
                    projectLabel: "vitalis-os",
                    engagementMode: .activeCreation,
                    inputCadenceScore: 80
                )))
            }

            // 2. Tier 0 Spotlight hop at t0+60 — must NOT split span or add switches
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(60),
                category: .shallow,
                appName: "Spotlight",
                bundleId: "com.apple.Spotlight",
                engagementMode: .activeCreation,
                isTier0Utility: true
            )))

            // 3. Tier 1 brief 5s Slack glance [t0+65 .. t0+70] returning to Cursor at t0+70 -> absorbs as micro_glance
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(65),
                category: .comms,
                appName: "Slack",
                bundleId: "com.tinyspeck.slackmacgap",
                engagementMode: .activeReading
            )))
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(70),
                category: .deepWork,
                appName: "Cursor",
                bundleId: "com.todesktop.230313mzl4w4u92",
                projectLabel: "vitalis-os",
                engagementMode: .activeCreation,
                inputCadenceScore: 78
            )))
            try t.expectEqual(emitted.count, 0) // still one continuous deep-work span!

            // 4. Intra-sphere deep-work switch Cursor -> Terminal held > 8s (Tier 2A: 0 switch penalty!)
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(75),
                category: .deepWork,
                appName: "Terminal",
                bundleId: "com.apple.Terminal",
                projectLabel: "vitalis-os",
                engagementMode: .activeCreation,
                inputCadenceScore: 70
            )))
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(85),
                category: .deepWork,
                appName: "Terminal",
                bundleId: "com.apple.Terminal",
                projectLabel: "vitalis-os",
                engagementMode: .activeCreation,
                inputCadenceScore: 70
            )))
            try t.expectEqual(emitted.count, 1)
            let cursorSpan = emitted[0]
            try t.expectEqual(cursorSpan.app_name, "Cursor")
            try t.expectEqual(cursorSpan.duration_sec, 75)
            try t.expectEqual(cursorSpan.micro_glances, 1)
            try t.expectEqual(cursorSpan.context_switches, 0)
            try t.expectEqual(cursorSpan.project_label, "vitalis-os")
            try t.expectEqual(cursorSpan.engagement_mode, .activeCreation)
            try t.expect((cursorSpan.focus_quality ?? 0) >= 80)

            // 5. Cross-sphere switch Terminal -> X distraction held > 8s (Tier 2B: 1 switch!)
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(95),
                category: .distraction,
                appName: "Safari",
                bundleId: "com.apple.Safari",
                domain: "x.com",
                engagementMode: .activeReading
            )))
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(105),
                category: .distraction,
                appName: "Safari",
                bundleId: "com.apple.Safari",
                domain: "x.com",
                engagementMode: .activeReading
            )))
            emitted.append(contentsOf: agg.flush(at: t0.addingTimeInterval(110)))

            try t.expectEqual(emitted.count, 3)
            let terminalSpan = emitted[1]
            let xSpan = emitted[2]
            try t.expectEqual(terminalSpan.app_name, "Terminal")
            try t.expectEqual(terminalSpan.context_switches, 0)
            try t.expectEqual(xSpan.category, .distraction)
            try t.expectEqual(xSpan.context_switches, 1)
            try t.expect((xSpan.focus_quality ?? 100) <= 20)
        }

        t.test("v3.1 ActivitySpanAggregator backdates AFK start to lastRealActivityAt") {
            let agg = ActivitySpanAggregator()
            let t0 = Date(timeIntervalSince1970: 1_798_854_000)
            var emitted: [TelemetryBlock] = []

            // User active until t0+60, then stops touching Mac until AFK triggers at t0+240
            for sec in stride(from: 0, through: 235, by: 5) {
                emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                    timestamp: t0.addingTimeInterval(TimeInterval(sec)),
                    category: .deepWork,
                    appName: "Cursor",
                    engagementMode: .activeCreation,
                    lastRealActivityAt: t0.addingTimeInterval(Double(min(sec, 60)))
                )))
            }
            emitted.append(contentsOf: agg.ingest(PrecisionActivitySample(
                timestamp: t0.addingTimeInterval(240),
                category: .idle,
                appName: "Cursor",
                engagementMode: .trueAFK,
                isIdle: true,
                lastRealActivityAt: t0.addingTimeInterval(60)
            )))
            emitted.append(contentsOf: agg.flush(at: t0.addingTimeInterval(245)))

            try t.expectEqual(emitted.count, 2)
            // Active Cursor span was honestly trimmed back to 60s instead of 240s!
            try t.expectEqual(emitted[0].category, .deepWork)
            try t.expectEqual(emitted[0].duration_sec, 60)
            // Idle span starts at t0+60 and runs 185s through t0+245
            try t.expectEqual(emitted[1].category, .idle)
            try t.expectEqual(emitted[1].engagement_mode, .trueAFK)
            try t.expectEqual(emitted[1].duration_sec, 185)
        }

        t.test("v3.1 TelemetryUploader auto-downgrades cleanly on strict pre-v3.1 HTTP 400 rejection") {
            final class StrictLegacyMockAPI: DesktopAPIClienting, @unchecked Sendable {
                private let lock = NSLock()
                var attempts: [TelemetryRequest] = []
                func hasCredentials() -> Bool { true }
                func fetchStatus() async throws -> DesktopStatus { fatalError("unused") }
                func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse { fatalError("unused") }
                func postWhoopSync() async throws -> Bool { true }
                func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse { fatalError("unused") }
                func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse {
                    lock.withLock {
                        attempts.append(body)
                    }
                    if body.blocks.contains(where: \.hasPrecisionFields) {
                        throw DesktopAPIError.badRequest("Invalid telemetry payload")
                    }
                    return TelemetryResponse(ok: true, upserted: body.blocks.count, todayDate: "2027-01-02")
                }
            }

            let tmpFile = FileManager.default.temporaryDirectory.appendingPathComponent("malex-q-\(UUID().uuidString).json")
            defer { try? FileManager.default.removeItem(at: tmpFile) }
            let queue = TelemetryQueueStore(fileURL: tmpFile)
            queue.enqueue([
                TelemetryBlock(
                    started_at: "2027-01-02T14:00:00Z",
                    ended_at: "2027-01-02T14:02:00Z",
                    duration_sec: 120,
                    category: .deepWork,
                    app_name: "Cursor",
                    domain: nil,
                    context_switches: 0,
                    is_late_night: false,
                    engagement_mode: .activeCreation,
                    micro_glances: 1,
                    focus_quality: 94,
                    input_cadence_score: 75,
                    project_label: "vitalis-os"
                )
            ])
            let api = StrictLegacyMockAPI()
            let uploader = TelemetryUploader(
                api: api,
                queue: queue,
                deviceIdProvider: { "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }
            )

            let sema = DispatchSemaphore(value: 0)
            Task {
                await uploader.flush(force: true)
                sema.signal()
            }
            _ = sema.wait(timeout: .now() + 5)

            try t.expectEqual(api.attempts.count, 2)
            try t.expectEqual(api.attempts[0].blocks[0].hasPrecisionFields, true)
            try t.expectEqual(api.attempts[1].blocks[0].hasPrecisionFields, false)
            try t.expectEqual(queue.count(), 0)
        }
    }
}
