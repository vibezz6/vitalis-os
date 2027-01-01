import AppKit
import AVFoundation
import Foundation
import IOKit.pwr_mgt

public enum SleepWakeSource: String, Codable, Equatable, Sendable {
    case active
    case alarm
    case whoopEarly = "whoop_early"
    case manual
    case cancelled
}

public struct SleepAlarmSpec: Codable, Equatable, Sendable {
    public var hour: Int
    public var minute: Int
    public var enabled: Bool
    public var soundName: String
    public var snoozeMinutes: Int

    public init(
        hour: Int = 7,
        minute: Int = 0,
        enabled: Bool = true,
        soundName: String = "WarmBell",
        snoozeMinutes: Int = 9
    ) {
        self.hour = min(23, max(0, hour))
        self.minute = min(59, max(0, minute))
        self.enabled = enabled
        self.soundName = soundName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "WarmBell" : soundName
        self.snoozeMinutes = min(30, max(1, snoozeMinutes))
    }

    public var hhmmString: String {
        String(format: "%02d:%02d", hour, minute)
    }

    public static func parseHHMM(_ raw: String) -> (hour: Int, minute: Int)? {
        let parts = raw.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":")
        guard parts.count == 2,
              let h = Int(parts[0]),
              let m = Int(parts[1]),
              (0...23).contains(h),
              (0...59).contains(m) else {
            return nil
        }
        return (h, m)
    }

    /// Computes the next wall-clock occurrence strictly after `now`.
    public func nextAlarmDate(after now: Date, calendar: Calendar = .current) -> Date {
        var comps = calendar.dateComponents([.year, .month, .day], from: now)
        comps.hour = hour
        comps.minute = minute
        comps.second = 0
        let todayCandidate = calendar.date(from: comps) ?? now.addingTimeInterval(3600)
        if todayCandidate > now.addingTimeInterval(5) {
            return todayCandidate
        }
        return calendar.date(byAdding: .day, value: 1, to: todayCandidate)
            ?? todayCandidate.addingTimeInterval(86_400)
    }
}

public struct RunningAppDescriptor: Equatable, Sendable {
    public let pid: pid_t
    public let bundleIdentifier: String?
    public let localizedName: String
    public let isRegularGUI: Bool
    public let isTerminated: Bool

    public init(
        pid: pid_t,
        bundleIdentifier: String?,
        localizedName: String,
        isRegularGUI: Bool,
        isTerminated: Bool = false
    ) {
        self.pid = pid
        self.bundleIdentifier = bundleIdentifier
        self.localizedName = localizedName
        self.isRegularGUI = isRegularGUI
        self.isTerminated = isTerminated
    }
}

public struct AppCloseReport: Equatable, Sendable {
    public let closedCount: Int
    public let keptOpenNames: [String]
    public let refusedToQuitNames: [String]

    public init(closedCount: Int, keptOpenNames: [String], refusedToQuitNames: [String]) {
        self.closedCount = closedCount
        self.keptOpenNames = keptOpenNames
        self.refusedToQuitNames = refusedToQuitNames
    }
}

public enum SleepAppPolicy {
    public static let alwaysProtectedBundleIDs: Set<String> = [
        "com.apple.finder",
        "com.apple.loginwindow",
        "com.apple.dock",
        "com.apple.systemuiserver",
        "com.apple.WindowManager",
        "app.malexos.desktop",
    ]

    /// Pure filter: selects ONLY regular GUI apps outside self, Finder, and the user's Keep-Open Whitelist.
    public static func partitionApps(
        running: [RunningAppDescriptor],
        selfPID: pid_t,
        whitelistBundleIDs: Set<String>
    ) -> (toClose: [RunningAppDescriptor], keptOpen: [RunningAppDescriptor]) {
        let normalizedWhitelist = Set(whitelistBundleIDs.map { $0.lowercased() })
        var toClose: [RunningAppDescriptor] = []
        var keptOpen: [RunningAppDescriptor] = []

        for app in running {
            guard app.isRegularGUI, !app.isTerminated, app.pid != selfPID else { continue }
            let bid = app.bundleIdentifier?.lowercased() ?? ""
            if alwaysProtectedBundleIDs.contains(where: { $0.lowercased() == bid }) || normalizedWhitelist.contains(bid) {
                keptOpen.append(app)
            } else {
                toClose.append(app)
            }
        }
        return (toClose, keptOpen)
    }
}

@MainActor
public protocol ExternalAppClosing: AnyObject {
    func closeNonWhitelistedApps(whitelistBundleIDs: Set<String>, graceTimeoutSec: TimeInterval) async -> AppCloseReport
}

@MainActor
public final class LiveWorkspaceAppCloser: ExternalAppClosing {
    public init() {}

    /// Gracefully requests termination via `NSRunningApplication.terminate()` (NEVER `forceTerminate` / `SIGKILL`).
    /// Any app that stays open (e.g., unsaved work sheet) is reported in `refusedToQuitNames`.
    public func closeNonWhitelistedApps(
        whitelistBundleIDs: Set<String>,
        graceTimeoutSec: TimeInterval = 5.0
    ) async -> AppCloseReport {
        let selfPID = ProcessInfo.processInfo.processIdentifier
        let runningApps = NSWorkspace.shared.runningApplications
        let descriptors = runningApps.map {
            RunningAppDescriptor(
                pid: $0.processIdentifier,
                bundleIdentifier: $0.bundleIdentifier,
                localizedName: $0.localizedName ?? $0.bundleIdentifier ?? "App",
                isRegularGUI: $0.activationPolicy == .regular,
                isTerminated: $0.isTerminated
            )
        }
        let partition = SleepAppPolicy.partitionApps(
            running: descriptors,
            selfPID: selfPID,
            whitelistBundleIDs: whitelistBundleIDs
        )

        let targetPIDs = Set(partition.toClose.map(\.pid))
        let targets = runningApps.filter { targetPIDs.contains($0.processIdentifier) }
        for app in targets {
            _ = app.terminate()
        }

        let deadline = Date().addingTimeInterval(max(0.2, graceTimeoutSec))
        while Date() < deadline {
            if targets.allSatisfy(\.isTerminated) {
                break
            }
            try? await Task.sleep(nanoseconds: 150_000_000)
        }

        var closed = 0
        var refused: [String] = []
        for app in targets {
            if app.isTerminated {
                closed += 1
            } else {
                refused.append(app.localizedName ?? app.bundleIdentifier ?? "App")
            }
        }

        let keptNames = partition.keptOpen
            .map(\.localizedName)
            .filter { $0 != "Finder" }
            .sorted()

        return AppCloseReport(
            closedCount: closed,
            keptOpenNames: keptNames,
            refusedToQuitNames: refused.sorted()
        )
    }
}

public protocol SleepPowerGuarding: AnyObject, Sendable {
    func acquireSystemSleepAssertion(reason: String) -> Bool
    func wakeDisplayForAlarm(reason: String)
    func release()
    var hasActiveAssertion: Bool { get }
}

/// Holds `kIOPMAssertionTypePreventUserIdleSystemSleep` ONLY while Sleep Mode has an armed alarm.
/// Deliberately does NOT assert `PreventUserIdleDisplaySleep` so the Mac screen turns completely off
/// while keeping timers reliable without root `pmset` privileges.
public final class IOKitSleepPowerGuard: SleepPowerGuarding, @unchecked Sendable {
    private let lock = NSLock()
    private var assertionID: IOPMAssertionID = 0
    private var active = false

    public init() {}

    deinit {
        release()
    }

    public var hasActiveAssertion: Bool {
        lock.lock()
        defer { lock.unlock() }
        return active
    }

    public func acquireSystemSleepAssertion(reason: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if active { return true }
        var newID: IOPMAssertionID = 0
        let status = IOPMAssertionCreateWithName(
            kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
            IOPMAssertionLevel(kIOPMAssertionLevelOn),
            reason as CFString,
            &newID
        )
        if status == kIOReturnSuccess {
            assertionID = newID
            active = true
            return true
        }
        return false
    }

    public func wakeDisplayForAlarm(reason: String) {
        var activityID: IOPMAssertionID = 0
        _ = IOPMAssertionDeclareUserActivity(
            reason as CFString,
            kIOPMUserActiveLocal,
            &activityID
        )
    }

    public func release() {
        lock.lock()
        let shouldRelease = active
        let idToRelease = assertionID
        active = false
        assertionID = 0
        lock.unlock()
        if shouldRelease {
            IOPMAssertionRelease(idToRelease)
        }
    }
}

@MainActor
public protocol SleepAlarmSoundPlaying: AnyObject {
    func startAlarm(soundName: String)
    func stopAlarm()
}

/// Gentle escalating native alarm player using an in-memory synthesized harmonic chime WAV
/// (100% offline, zero external audio assets required) with `NSSound` fallback.
@MainActor
public final class NativeSleepAlarmPlayer: SleepAlarmSoundPlaying {
    private var player: AVAudioPlayer?
    private var rampTimer: Timer?
    private var systemSound: NSSound?

    public init() {}

    deinit {
        rampTimer?.invalidate()
        player?.stop()
        systemSound?.stop()
    }

    public func startAlarm(soundName: String) {
        stopAlarm()
        if soundName != "WarmBell", let named = NSSound(named: NSSound.Name(soundName)) {
            named.loops = true
            named.volume = 0.2
            named.play()
            systemSound = named
            scheduleRamp { [weak named] vol in
                named?.volume = vol
            }
            return
        }

        let wavData = Self.synthesizeWarmBellWAV()
        if let avPlayer = try? AVAudioPlayer(data: wavData) {
            avPlayer.numberOfLoops = -1
            avPlayer.volume = 0.15
            avPlayer.prepareToPlay()
            avPlayer.play()
            player = avPlayer
            scheduleRamp { [weak avPlayer] vol in
                avPlayer?.volume = vol
            }
        } else if let glass = NSSound(named: NSSound.Name("Glass")) {
            glass.loops = true
            glass.play()
            systemSound = glass
        } else {
            NSSound.beep()
        }
    }

    public func stopAlarm() {
        rampTimer?.invalidate()
        rampTimer = nil
        player?.stop()
        player = nil
        systemSound?.stop()
        systemSound = nil
    }

    private func scheduleRamp(apply: @escaping @MainActor (Float) -> Void) {
        var step = 0
        let timer = Timer(timeInterval: 2.0, repeats: true) { [weak self] t in
            step += 1
            let vol = min(0.95, 0.15 + Float(step) * 0.08)
            Task { @MainActor in
                apply(vol)
                if vol >= 0.95 {
                    t.invalidate()
                    self?.rampTimer = nil
                }
            }
        }
        timer.tolerance = 0.3
        RunLoop.main.add(timer, forMode: .common)
        rampTimer = timer
    }

    /// Generates a calm 3.0s 44.1kHz mono 16-bit PCM WAV chord (A4 + E5 warm sine decay + gentle silence gap).
    public nonisolated static func synthesizeWarmBellWAV() -> Data {
        let sampleRate = 44_100
        let durationSec = 3.0
        let totalSamples = Int(Double(sampleRate) * durationSec)
        var pcm = Data(capacity: totalSamples * 2)

        for i in 0..<totalSamples {
            let t = Double(i) / Double(sampleRate)
            let sampleValue: Double
            if t < 1.8 {
                let attack = min(1.0, t / 0.04)
                let decay = exp(-2.2 * t)
                let env = attack * decay
                let f1 = sin(2.0 * .pi * 440.0 * t) * 0.55
                let f2 = sin(2.0 * .pi * 659.25 * t) * 0.30
                let f3 = sin(2.0 * .pi * 880.0 * t) * 0.15
                sampleValue = (f1 + f2 + f3) * env * 0.65
            } else {
                sampleValue = 0.0
            }
            let clamped = max(-1.0, min(1.0, sampleValue))
            var int16 = Int16(clamped * Double(Int16.max)).littleEndian
            pcm.append(Data(bytes: &int16, count: 2))
        }

        let dataSize = UInt32(pcm.count)
        let chunkSize = UInt32(36 + pcm.count)
        var wav = Data(capacity: 44 + pcm.count)
        wav.append("RIFF".data(using: .ascii)!)
        var cs = chunkSize.littleEndian
        wav.append(Data(bytes: &cs, count: 4))
        wav.append("WAVEfmt ".data(using: .ascii)!)
        var fmtLen: UInt32 = UInt32(16).littleEndian
        var audioFmt: UInt16 = UInt16(1).littleEndian
        var channels: UInt16 = UInt16(1).littleEndian
        var sr = UInt32(sampleRate).littleEndian
        var byteRate = UInt32(sampleRate * 2).littleEndian
        var blockAlign: UInt16 = UInt16(2).littleEndian
        var bitsPerSample: UInt16 = UInt16(16).littleEndian
        wav.append(Data(bytes: &fmtLen, count: 4))
        wav.append(Data(bytes: &audioFmt, count: 2))
        wav.append(Data(bytes: &channels, count: 2))
        wav.append(Data(bytes: &sr, count: 4))
        wav.append(Data(bytes: &byteRate, count: 4))
        wav.append(Data(bytes: &blockAlign, count: 2))
        wav.append(Data(bytes: &bitsPerSample, count: 2))
        wav.append("data".data(using: .ascii)!)
        var ds = dataSize.littleEndian
        wav.append(Data(bytes: &ds, count: 4))
        wav.append(pcm)
        return wav
    }
}

public struct SleepSanctuaryLiveState: Equatable, Sendable {
    public let sessionId: String
    public let startedAt: Date
    public var alarm: SleepAlarmSpec
    public var plannedWakeAt: Date?
    public let closeReport: AppCloseReport
    public var snoozeCount: Int
    public var missedByLidSleep: Bool

    public init(
        sessionId: String,
        startedAt: Date,
        alarm: SleepAlarmSpec,
        plannedWakeAt: Date?,
        closeReport: AppCloseReport,
        snoozeCount: Int = 0,
        missedByLidSleep: Bool = false
    ) {
        self.sessionId = sessionId
        self.startedAt = startedAt
        self.alarm = alarm
        self.plannedWakeAt = plannedWakeAt
        self.closeReport = closeReport
        self.snoozeCount = snoozeCount
        self.missedByLidSleep = missedByLidSleep
    }
}

public enum SleepSanctuaryPhase: Equatable, Sendable {
    case inactive
    case entering
    case sleeping(SleepSanctuaryLiveState)
    case ringing(SleepSanctuaryLiveState)

    public var isRinging: Bool {
        if case .ringing = self { return true }
        return false
    }

    public var isActive: Bool {
        switch self {
        case .inactive: return false
        case .entering, .sleeping, .ringing: return true
        }
    }

    public var liveState: SleepSanctuaryLiveState? {
        switch self {
        case .sleeping(let state), .ringing(let state): return state
        case .inactive, .entering: return nil
        }
    }
}

public struct SleepSanctuaryCompletion: Equatable, Sendable {
    public let sessionId: String
    public let startedAt: Date
    public let plannedWakeAt: Date?
    public let actualWakeAt: Date
    public let wakeSource: SleepWakeSource
    public let alarmSnoozes: Int
}

@MainActor
public final class SleepSanctuaryEngine: ObservableObject {
    @Published public private(set) var phase: SleepSanctuaryPhase = .inactive

    private let appCloser: ExternalAppClosing
    private let powerGuard: SleepPowerGuarding
    private let soundPlayer: SleepAlarmSoundPlaying
    private let nowProvider: @Sendable () -> Date
    private let calendarProvider: @Sendable () -> Calendar

    public var onEnteredSleep: ((SleepSanctuaryLiveState) -> Void)?
    public var onAlarmRang: ((SleepSanctuaryLiveState) -> Void)?
    public var onExitedSleep: ((SleepSanctuaryCompletion) -> Void)?

    private var alarmTimer: DispatchSourceTimer?
    private var enteringTask: Task<SleepSanctuaryLiveState, Never>?

    public init(
        appCloser: ExternalAppClosing? = nil,
        powerGuard: SleepPowerGuarding = IOKitSleepPowerGuard(),
        soundPlayer: SleepAlarmSoundPlaying? = nil,
        nowProvider: @escaping @Sendable () -> Date = { Date() },
        calendarProvider: @escaping @Sendable () -> Calendar = { Calendar.current }
    ) {
        self.appCloser = appCloser ?? LiveWorkspaceAppCloser()
        self.powerGuard = powerGuard
        self.soundPlayer = soundPlayer ?? NativeSleepAlarmPlayer()
        self.nowProvider = nowProvider
        self.calendarProvider = calendarProvider
    }

    deinit {
        alarmTimer?.cancel()
        powerGuard.release()
    }

    @discardableResult
    public func enterSleepMode(
        alarm: SleepAlarmSpec,
        whitelistBundleIDs: Set<String>,
        sessionId: String = UUID().uuidString.lowercased()
    ) async -> SleepSanctuaryLiveState {
        if let existing = phase.liveState {
            return existing
        }
        if let inFlight = enteringTask {
            return await inFlight.value
        }

        phase = .entering
        let task = Task<SleepSanctuaryLiveState, Never> { @MainActor in
            let startedAt = self.nowProvider()
            let report = await self.appCloser.closeNonWhitelistedApps(
                whitelistBundleIDs: whitelistBundleIDs,
                graceTimeoutSec: 5.0
            )

            let wakeAt: Date? = alarm.enabled
                ? alarm.nextAlarmDate(after: startedAt, calendar: self.calendarProvider())
                : nil

            let live = SleepSanctuaryLiveState(
                sessionId: sessionId,
                startedAt: startedAt,
                alarm: alarm,
                plannedWakeAt: wakeAt,
                closeReport: report
            )
            self.enteringTask = nil
            // If dismissed mid-entry, stay inactive and never arm an orphaned alarm.
            guard self.phase == .entering else {
                return live
            }
            self.phase = .sleeping(live)
            self.armAlarmIfNeeded(for: live)
            self.onEnteredSleep?(live)
            return live
        }
        enteringTask = task
        return await task.value
    }

    /// Updates the editable wake alarm while already inside Night Sanctuary.
    public func updateAlarm(_ alarm: SleepAlarmSpec) {
        guard var live = phase.liveState else { return }
        let now = nowProvider()
        live.alarm = alarm
        live.plannedWakeAt = alarm.enabled
            ? alarm.nextAlarmDate(after: now, calendar: calendarProvider())
            : nil
        live.missedByLidSleep = false
        phase = .sleeping(live)
        soundPlayer.stopAlarm()
        armAlarmIfNeeded(for: live)
    }

    public func triggerAlarmNowForTestingOrTimer() {
        guard case .sleeping(let live) = phase else { return }
        cancelAlarmTimer()
        powerGuard.wakeDisplayForAlarm(reason: "MalexOS Sleep Mode Alarm")
        soundPlayer.startAlarm(soundName: live.alarm.soundName)
        phase = .ringing(live)
        onAlarmRang?(live)
    }

    @discardableResult
    public func snoozeAlarm() -> Date? {
        guard case .ringing(var live) = phase else { return nil }
        soundPlayer.stopAlarm()
        let nextWake = nowProvider().addingTimeInterval(TimeInterval(live.alarm.snoozeMinutes * 60))
        live.snoozeCount += 1
        live.plannedWakeAt = nextWake
        phase = .sleeping(live)
        armAlarmIfNeeded(for: live)
        return nextWake
    }

    /// One-tap WHOOP early wake: immediately cancels pending alarm, releases system-sleep assertion,
    /// and logs `wakeSource = .whoopEarly` so Morning Briefing takes over cleanly.
    @discardableResult
    public func dismissForWhoopEarlyWake() -> SleepSanctuaryCompletion? {
        dismiss(wakeSource: .whoopEarly)
    }

    @discardableResult
    public func dismiss(wakeSource: SleepWakeSource) -> SleepSanctuaryCompletion? {
        guard let live = phase.liveState else {
            cancelAlarmTimer()
            soundPlayer.stopAlarm()
            powerGuard.release()
            phase = .inactive
            return nil
        }

        cancelAlarmTimer()
        soundPlayer.stopAlarm()
        powerGuard.release()
        phase = .inactive

        let completion = SleepSanctuaryCompletion(
            sessionId: live.sessionId,
            startedAt: live.startedAt,
            plannedWakeAt: live.plannedWakeAt,
            actualWakeAt: nowProvider(),
            wakeSource: wakeSource,
            alarmSnoozes: live.snoozeCount
        )
        onExitedSleep?(completion)
        return completion
    }

    /// Handles lid-closed hardware sleep wakeups cleanly:
    /// - Within 15 min past alarm: rings now.
    /// - > 15 min past alarm: marks `missedByLidSleep` without alarming hours late.
    public func handleSystemWakeFromSleep() {
        guard case .sleeping(var live) = phase, let planned = live.plannedWakeAt else { return }
        let now = nowProvider()
        let overdueSec = now.timeIntervalSince(planned)
        if overdueSec >= 0 && overdueSec <= 900 {
            triggerAlarmNowForTestingOrTimer()
        } else if overdueSec > 900 {
            cancelAlarmTimer()
            powerGuard.release()
            live.missedByLidSleep = true
            phase = .sleeping(live)
        }
    }

    public func cleanupOnTerminate() {
        cancelAlarmTimer()
        soundPlayer.stopAlarm()
        powerGuard.release()
        phase = .inactive
    }

    private func armAlarmIfNeeded(for live: SleepSanctuaryLiveState) {
        cancelAlarmTimer()
        guard live.alarm.enabled, let target = live.plannedWakeAt else {
            powerGuard.release()
            return
        }
        _ = powerGuard.acquireSystemSleepAssertion(reason: "MalexOS Sleep Mode Alarm Armed")
        let delay = max(0.5, target.timeIntervalSince(nowProvider()))
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.main)
        timer.schedule(deadline: .now() + delay, leeway: .seconds(1))
        timer.setEventHandler { [weak self] in
            Task { @MainActor in
                self?.triggerAlarmNowForTestingOrTimer()
            }
        }
        timer.resume()
        alarmTimer = timer
    }

    private func cancelAlarmTimer() {
        alarmTimer?.cancel()
        alarmTimer = nil
    }
}
