import Foundation
import MalexOSCore

@MainActor
private final class MockAppCloser: ExternalAppClosing {
    var report = AppCloseReport(closedCount: 3, keptOpenNames: ["Spotify"], refusedToQuitNames: [])
    var lastWhitelist: Set<String> = []
    var callCount = 0
    var delayNanoseconds: UInt64 = 0

    func closeNonWhitelistedApps(whitelistBundleIDs: Set<String>, graceTimeoutSec: TimeInterval) async -> AppCloseReport {
        callCount += 1
        lastWhitelist = whitelistBundleIDs
        if delayNanoseconds > 0 {
            try? await Task.sleep(nanoseconds: delayNanoseconds)
        }
        return report
    }
}

private final class MockPowerGuard: SleepPowerGuarding, @unchecked Sendable {
    var acquireCount = 0
    var releaseCount = 0
    var wakeDisplayCount = 0
    var hasActiveAssertion = false

    func acquireSystemSleepAssertion(reason: String) -> Bool {
        acquireCount += 1
        hasActiveAssertion = true
        return true
    }

    func wakeDisplayForAlarm(reason: String) {
        wakeDisplayCount += 1
    }

    func release() {
        if hasActiveAssertion {
            releaseCount += 1
        }
        hasActiveAssertion = false
    }
}

@MainActor
private final class MockAlarmPlayer: SleepAlarmSoundPlaying {
    var startedSounds: [String] = []
    var stopCount = 0

    func startAlarm(soundName: String) {
        startedSounds.append(soundName)
    }

    func stopAlarm() {
        stopCount += 1
    }
}


private final class MutableClock: @unchecked Sendable {
    var now: Date
    init(_ now: Date) { self.now = now }
}

@MainActor
private func waitUntil(timeout: TimeInterval, condition: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while !condition() && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
    return condition()
}

enum V2EnginesTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("SleepAlarmSpec rolls overnight targets cleanly before and after midnight") {
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = TimeZone(identifier: "America/New_York")!
            let alarm = SleepAlarmSpec(hour: 7, minute: 15, enabled: true)
            try t.expectEqual(alarm.hhmmString, "07:15")
            try t.expect(SleepAlarmSpec.parseHHMM("07:15")?.hour == 7)
            try t.expect(SleepAlarmSpec.parseHHMM("25:00") == nil)

            let night = cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 23, minute: 30))!
            let nextFromNight = alarm.nextAlarmDate(after: night, calendar: cal)
            let nightComps = cal.dateComponents([.day, .hour, .minute], from: nextFromNight)
            try t.expectEqual(nightComps.day, 2)
            try t.expectEqual(nightComps.hour, 7)
            try t.expectEqual(nightComps.minute, 15)

            let earlyAM = cal.date(from: DateComponents(year: 2027, month: 1, day: 2, hour: 1, minute: 10))!
            let nextFromAM = alarm.nextAlarmDate(after: earlyAM, calendar: cal)
            let amComps = cal.dateComponents([.day, .hour, .minute], from: nextFromAM)
            try t.expectEqual(amComps.day, 2)
            try t.expectEqual(amComps.hour, 7)
        }

        t.test("SleepAppPolicy protects self, Finder, non-GUI daemons, and user whitelist") {
            let apps = [
                RunningAppDescriptor(pid: 10, bundleIdentifier: "app.malexos.desktop", localizedName: "MalexOS", isRegularGUI: true),
                RunningAppDescriptor(pid: 20, bundleIdentifier: "com.apple.finder", localizedName: "Finder", isRegularGUI: true),
                RunningAppDescriptor(pid: 30, bundleIdentifier: "com.spotify.client", localizedName: "Spotify", isRegularGUI: true),
                RunningAppDescriptor(pid: 40, bundleIdentifier: "com.google.Chrome", localizedName: "Google Chrome", isRegularGUI: true),
                RunningAppDescriptor(pid: 50, bundleIdentifier: "com.example.agent", localizedName: "BackgroundAgent", isRegularGUI: false),
            ]
            let part = SleepAppPolicy.partitionApps(
                running: apps,
                selfPID: 10,
                whitelistBundleIDs: ["com.spotify.client"]
            )
            try t.expectEqual(part.toClose.map(\.localizedName), ["Google Chrome"])
            try t.expectEqual(part.keptOpen.map(\.localizedName), ["Finder", "Spotify"])
        }

        t.test("SleepSanctuaryEngine WHOOP early wake cancels alarm, releases IOKit assertion, and logs whoop_early") {
            try MainActor.assumeIsolated {
                let cal: Calendar = {
                    var c = Calendar(identifier: .gregorian)
                    c.timeZone = TimeZone(identifier: "America/New_York")!
                    return c
                }()
                let clock = MutableClock(cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 23, minute: 0))!)

                let closer = MockAppCloser()
                let power = MockPowerGuard()
                let player = MockAlarmPlayer()
                let engine = SleepSanctuaryEngine(
                    appCloser: closer,
                    powerGuard: power,
                    soundPlayer: player,
                    nowProvider: { clock.now },
                    calendarProvider: { cal }
                )

                var entered: SleepSanctuaryLiveState?
                let group = DispatchGroup()
                group.enter()
                Task { @MainActor in
                    entered = await engine.enterSleepMode(
                        alarm: SleepAlarmSpec(hour: 7, minute: 0, enabled: true),
                        whitelistBundleIDs: ["com.spotify.client"],
                        sessionId: "sleep-session-1"
                    )
                    group.leave()
                }
                try t.expect(waitUntil(timeout: 2) { entered != nil })
                try t.expect(power.hasActiveAssertion, "Armed alarm must acquire PreventUserIdleSystemSleep")
                try t.expectEqual(power.acquireCount, 1)
                try t.expectEqual(closer.lastWhitelist, ["com.spotify.client"])

                // WHOOP wakes user early at 06:20
                clock.now = cal.date(from: DateComponents(year: 2027, month: 1, day: 2, hour: 6, minute: 20))!
                let completion = engine.dismissForWhoopEarlyWake()
                try t.expectEqual(completion?.wakeSource, .whoopEarly)
                try t.expect(!power.hasActiveAssertion, "WHOOP early wake must immediately release IOKit assertion")
                try t.expectEqual(power.releaseCount, 1)
                try t.expectEqual(engine.phase, .inactive)
            }
        }

        t.test("SleepSanctuaryEngine alarm fires, wakes display, snoozes, and handles missed lid-sleep") {
            try MainActor.assumeIsolated {
                let cal: Calendar = {
                    var c = Calendar(identifier: .gregorian)
                    c.timeZone = TimeZone(identifier: "America/New_York")!
                    return c
                }()
                let clock = MutableClock(cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 23, minute: 0))!)

                let closer = MockAppCloser()
                let power = MockPowerGuard()
                let player = MockAlarmPlayer()
                let engine = SleepSanctuaryEngine(
                    appCloser: closer,
                    powerGuard: power,
                    soundPlayer: player,
                    nowProvider: { clock.now },
                    calendarProvider: { cal }
                )

                var done = false
                Task { @MainActor in
                    _ = await engine.enterSleepMode(
                        alarm: SleepAlarmSpec(hour: 7, minute: 0, enabled: true, soundName: "WarmBell", snoozeMinutes: 9),
                        whitelistBundleIDs: []
                    )
                    done = true
                }
                try t.expect(waitUntil(timeout: 2) { done })

                clock.now = cal.date(from: DateComponents(year: 2027, month: 1, day: 2, hour: 7, minute: 0))!
                engine.triggerAlarmNowForTestingOrTimer()
                try t.expectEqual(power.wakeDisplayCount, 1)
                try t.expectEqual(player.startedSounds, ["WarmBell"])

                let snoozedUntil = engine.snoozeAlarm()
                try t.expect(snoozedUntil != nil)
                try t.expectEqual(engine.phase.liveState?.snoozeCount, 1)

                // Simulate lid-closed wake 3 hours later -> must NOT ring, marks missedByLidSleep
                clock.now = cal.date(from: DateComponents(year: 2027, month: 1, day: 2, hour: 10, minute: 30))!
                engine.handleSystemWakeFromSleep()
                try t.expectEqual(engine.phase.liveState?.missedByLidSleep, true)
                try t.expect(!power.hasActiveAssertion)
                _ = engine.dismiss(wakeSource: .manual)
            }
        }

        t.test("NativeSleepAlarmPlayer synthesizes valid RIFF WAVE chime offline") {
            let wav = NativeSleepAlarmPlayer.synthesizeWarmBellWAV()
            try t.expect(wav.count > 44)
            let header = String(data: wav.prefix(4), encoding: .ascii)
            let wave = String(data: wav.subdata(in: 8..<12), encoding: .ascii)
            try t.expectEqual(header, "RIFF")
            try t.expectEqual(wave, "WAVE")
        }

        t.test("LockInSessionEngine freezes idle clock accurately and supports Trim vs Keep ground truth") {
            try MainActor.assumeIsolated {
                let clock = MutableClock(Date(timeIntervalSince1970: 1_800_000_000))
                let engine = LockInSessionEngine(
                    idleThresholdProvider: { 180 },
                    nowProvider: { clock.now }
                )

                let mathPreset = LockInPreset.defaults[0]
                let active = engine.start(preset: mathPreset)
                try t.expectEqual(active.subject, "Malex Math")
                try t.expectEqual(engine.phase, .running)

                // 20 minutes of verified study in Malex Math + private tab redacted
                clock.now = clock.now.addingTimeInterval(1200)
                engine.recordVerificationSample(
                    idleSeconds: 2,
                    appName: "Google Chrome",
                    domain: "malex-app.vercel.app",
                    isPrivate: false,
                    sampleIntervalSec: 1200
                )
                engine.recordVerificationSample(
                    idleSeconds: 1,
                    appName: "1Password",
                    domain: "1password.com",
                    isPrivate: true,
                    sampleIntervalSec: 30
                )

                // User walks away for 7 minutes (420s >= 180s threshold)
                clock.now = clock.now.addingTimeInterval(420)
                engine.recordVerificationSample(
                    idleSeconds: 420,
                    appName: "Google Chrome",
                    domain: "malex-app.vercel.app",
                    sampleIntervalSec: 10
                )

                if case .awaitingIdleDecision(let prompt) = engine.phase {
                    try t.expectEqual(prompt.awaySeconds, 420)
                } else {
                    throw TestFailure(message: "Expected awaitingIdleDecision phase after 420s idle")
                }

                // Active elapsed must NOT include the 420s idle window!
                try t.expectEqual(engine.verifiedElapsedMs(at: clock.now), 1_200_000)

                // Trim idle & resume for 10 more minutes
                engine.trimIdleAndResume()
                try t.expectEqual(engine.phase, .running)
                clock.now = clock.now.addingTimeInterval(600)
                try t.expectEqual(engine.verifiedElapsedMs(at: clock.now), 1_800_000)

                let finished = engine.finish(focusRating: 5, notes: "Finished Calculus Chain Rule")
                try t.expectEqual(finished?.verifiedSec, 1800)
                try t.expectEqual(finished?.durationMin, 30)
                try t.expectEqual(finished?.trimmedIdleSec, 420)
                try t.expectEqual(finished?.idlePauses, 1)
                try t.expectEqual(finished?.presetKey, "malex-math")
                try t.expectEqual(finished?.appBreakdown.first?.domain, "malex-app.vercel.app")
                try t.expect(finished?.appBreakdown.contains(where: { $0.app == "Private" && $0.domain == nil }) == true)
            }
        }

        t.test("LockInSessionEngine keepIdleAndResume credits off-screen paper math time") {
            try MainActor.assumeIsolated {
                let clock = MutableClock(Date(timeIntervalSince1970: 1_800_100_000))
                let engine = LockInSessionEngine(idleThresholdProvider: { 180 }, nowProvider: { clock.now })
                _ = engine.start(customSubject: "Paper Proofs", mode: "stopwatch")

                clock.now = clock.now.addingTimeInterval(600)
                clock.now = clock.now.addingTimeInterval(300) // 5m solving on paper
                engine.recordVerificationSample(idleSeconds: 300, appName: "Notes", domain: nil)
                engine.keepIdleAndResume()

                let result = engine.finish(focusRating: 4)
                try t.expectEqual(result?.verifiedSec, 900)
                try t.expectEqual(result?.trimmedIdleSec, 0)
            }
        }

        t.test("ObsidianMirror one-way Snap mirror writes clean Markdown and blocks Security-Ops") {
            try MainActor.assumeIsolated {
                let forbidden = URL(fileURLWithPath: "/Users/clawbot/Documents/Security-Ops")
                try t.expect(ObsidianMirror.isForbiddenVaultPath(forbidden))

                let tempVault = FileManager.default.temporaryDirectory
                    .appendingPathComponent("malexos-obsidian-v2-\(UUID().uuidString)", isDirectory: true)
                try FileManager.default.createDirectory(at: tempVault, withIntermediateDirectories: true)
                defer { try? FileManager.default.removeItem(at: tempVault) }

                let api = DesktopAPIClient(baseURLProvider: { URL(string: "https://malex-os.vercel.app")! })
                let mirror = ObsidianMirror(api: api)
                let entry = SnapIndexEntry(
                    id: "snap-abc123",
                    createdAt: Date(timeIntervalSince1970: 1_800_000_000),
                    dayDate: "2027-01-01",
                    filePath: "/Users/clawbot/Pictures/MalexOS Snaps/2027-01-01-snap.png",
                    sourceApp: "Google Chrome",
                    domain: "malex-app.vercel.app",
                    note: "Key Chain Rule identity",
                    ocrExcerpt: "d/dx f(g(x)) = f'(g(x)) * g'(x)",
                    destination: "vault",
                    width: 800,
                    height: 600
                )
                let wrote = mirror.mirrorSnap(entry, destinationLabel: "Vault", explicitFolder: tempVault)
                try t.expect(wrote)
                let snapsDir = tempVault.appendingPathComponent("MalexOS Snaps", isDirectory: true)
                let files = try FileManager.default.contentsOfDirectory(atPath: snapsDir.path)
                try t.expectEqual(files.count, 1)
                let content = try String(contentsOf: snapsDir.appendingPathComponent(files[0]), encoding: .utf8)
                try t.expect(content.contains("type: malexos-snap"))
                try t.expect(content.contains("domain: \"malex-app.vercel.app\""))
                try t.expect(content.contains("Key Chain Rule identity"))
            }
        }

        t.test("TopLockInBarFormatter formats elapsed clock, away banner, and top-center frame") {
            try t.expectEqual(TopLockInBarFormatter.formatElapsed(ms: 2_538_000), "42:18")
            try t.expectEqual(TopLockInBarFormatter.formatElapsed(ms: 3_725_000), "1:02:05")
            try t.expectEqual(TopLockInBarFormatter.formatAwayBanner(awaySeconds: 420), "Away 7m · Clock frozen")
            try t.expectEqual(TopLockInBarFormatter.formatTrimButton(awaySeconds: 420), "Trim 7m & Resume")

            let frame = TopLockInBarFormatter.centeredTopFrame(
                panelSize: CGSize(width: 400, height: 32),
                visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 875),
                topInset: 6
            )
            try t.expectEqual(frame.origin.x, 520)
            try t.expectEqual(frame.origin.y, 837)
        }

        t.test("NightSanctuaryCopy formats alarm clock, shift wrap-around, and hardware rest summary") {
            let alarm = SleepAlarmSpec(hour: 7, minute: 0, enabled: true)
            try t.expectEqual(NightSanctuaryCopy.formatAlarm12h(alarm), "07:00 AM")
            let earlier = NightSanctuaryCopy.shiftAlarm(alarm, deltaMinutes: -15)
            try t.expectEqual(NightSanctuaryCopy.formatAlarm12h(earlier), "06:45 AM")
            let wrapped = NightSanctuaryCopy.shiftAlarm(SleepAlarmSpec(hour: 0, minute: 5, enabled: true), deltaMinutes: -15)
            try t.expectEqual(wrapped.hhmmString, "23:50")

            let line = NightSanctuaryCopy.hardwareStatusLine(
                report: AppCloseReport(closedCount: 3, keptOpenNames: ["Finder", "Spotify"], refusedToQuitNames: [])
            )
            try t.expect(line.contains("3 apps closed"))
            try t.expect(line.contains("Finder, Spotify"))
            try t.expect(line.contains("Apple Focus: Sleep"))
        }

        t.test("Simple Mode formats 1-token menu bar title and compact popover dimensions") {
            let simpleSize = StatusItemController.popoverContentSize(visibleFrameHeight: 900, simpleMode: true)
            try t.expectEqual(simpleSize.width, 320)
            try t.expectEqual(simpleSize.height, 370)

            let standardSize = StatusItemController.popoverContentSize(visibleFrameHeight: 900, simpleMode: false)
            try t.expectEqual(standardSize.width, 384)
            try t.expectEqual(standardSize.height, 620)

            let offlineSimple = HUDTitleFormatter.plainTitle(status: nil, offline: true, simpleMode: true)
            try t.expectEqual(offlineSimple, "● —")

            let status = DesktopStatus(
                ok: true,
                serverTime: "2027-01-01T12:00:00Z",
                todayDate: "2027-01-01",
                timezone: "America/New_York",
                displayName: "Alex",
                desktop: .init(
                    connected: true,
                    deviceId: "dev-1",
                    label: "Mac",
                    lastSeenAt: nil,
                    activeDeviceCount: 1,
                    trackingPaused: true,
                    presence: "active"
                ),
                whoop: .init(connected: true, isStale: true, lastSyncedAt: nil, lastSyncErrorCode: nil),
                vitals: .init(
                    dayDate: "2027-01-01",
                    recoveryScore: 82,
                    recoveryZone: .green,
                    hrvMs: 74,
                    rhrBpm: 50,
                    sleepMin: 460,
                    sleepNeedMin: 480,
                    sleepDebtMin: 0,
                    deepMin: 90,
                    sleepStart: nil,
                    sleepEnd: nil,
                    strain: 10.4,
                    illnessActive: false,
                    isHistorical: false,
                    sleepNeedNapMin: 0,
                    strainLive: 10.4,
                    strainTarget: 14,
                    strainRemaining: 3.6,
                    strainTargetState: "ready",
                    strainTargetN: 14,
                    maxHrBpm: 195,
                    dayPeakHrPct: nil
                ),
                hydration: .init(todayMl: 2000, goalMl: 4000, bottleSizeMl: 500, todayBottles: 4, goalBottles: 8),
                focus: .init(active: nil, elapsedSec: 0, displayClock: nil, remainingSec: nil, loggedMinToday: 0),
                tasks: .init(openMitCount: 2, openMitTitles: ["Math"], mitPlanned: 2, mitCompleted: 0, openMits: nil),
                habits: .init(remaining: 3, items: []),
                todayMac: nil,
                circadian: .init(
                    localHour: 10,
                    isLateNight: false,
                    sleepNeedMin: 480,
                    suggestedWindDownAt: nil,
                    lateNightScreenMin: 0,
                    guardState: "clear",
                    targetBedtimeAt: nil,
                    targetBedtimeState: "locked",
                    sleepDebtPayoff: nil
                ),
                wakeBriefing: .init(ready: true, firstMorningSyncNeeded: false),
                preferences: .init(simpleMode: true)
            )
            // Even when stale + trackingPaused + 4/8 bottles, Simple Mode shows strictly "● 82%"
            let simpleIdle = HUDTitleFormatter.plainTitle(status: status, simpleMode: true)
            try t.expectEqual(simpleIdle, "● 82%")
        }

        t.test("SleepSanctuaryEngine coalesces concurrent enterSleepMode calls during .entering without crashing") {
            try MainActor.assumeIsolated {
                let cal: Calendar = {
                    var c = Calendar(identifier: .gregorian)
                    c.timeZone = TimeZone(identifier: "America/New_York")!
                    return c
                }()
                let clock = MutableClock(cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 23, minute: 15))!)

                let closer = MockAppCloser()
                closer.delayNanoseconds = 40_000_000
                let power = MockPowerGuard()
                let player = MockAlarmPlayer()
                let engine = SleepSanctuaryEngine(
                    appCloser: closer,
                    powerGuard: power,
                    soundPlayer: player,
                    nowProvider: { clock.now },
                    calendarProvider: { cal }
                )

                var firstResult: SleepSanctuaryLiveState?
                var secondResult: SleepSanctuaryLiveState?
                let alarm = SleepAlarmSpec(hour: 7, minute: 0, enabled: true)

                Task { @MainActor in
                    firstResult = await engine.enterSleepMode(
                        alarm: alarm,
                        whitelistBundleIDs: ["com.spotify.client"],
                        sessionId: "sleep-concurrent-1"
                    )
                }
                Task { @MainActor in
                    try? await Task.sleep(nanoseconds: 5_000_000)
                    secondResult = await engine.enterSleepMode(
                        alarm: alarm,
                        whitelistBundleIDs: ["com.spotify.client"],
                        sessionId: "sleep-concurrent-2"
                    )
                }

                try t.expect(waitUntil(timeout: 2) { firstResult != nil && secondResult != nil })
                try t.expectEqual(firstResult?.sessionId, "sleep-concurrent-1")
                try t.expectEqual(secondResult?.sessionId, "sleep-concurrent-1")
                try t.expectEqual(closer.callCount, 1)
                _ = engine.dismiss(wakeSource: .manual)
                try t.expect(!power.hasActiveAssertion)
            }
        }

        t.test("ScreenLockObserver suspends 60s poll timer on display sleep and restores on wake") {
            try MainActor.assumeIsolated {
                let observer = ScreenLockObserver()
                observer.start()
                try t.expect(observer.isPollingTimerActive, "poll timer should run while display is awake")

                observer.handleScreensDidSleep()
                try t.expect(!observer.isPollingTimerActive, "poll timer must stop completely during display sleep")

                observer.handleScreensDidWake()
                try t.expect(observer.isPollingTimerActive, "poll timer must resume on display wake")

                observer.stop()
                try t.expect(!observer.isPollingTimerActive, "poll timer must clear on stop()")
            }
        }

        t.test("LockInPreset.defaults contains zero trading presets") {
            let keys = LockInPreset.defaults.map(\.key)
            try t.expectEqual(keys, ["malex-math", "khan-academy", "ged-prep", "coding", "reading"])
            for preset in LockInPreset.defaults {
                try t.expect(!preset.key.localizedCaseInsensitiveContains("trading"))
                try t.expect(!preset.label.localizedCaseInsensitiveContains("trading"))
            }
        }
    }
}
