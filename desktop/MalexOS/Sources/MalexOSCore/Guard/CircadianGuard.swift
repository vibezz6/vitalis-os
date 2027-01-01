import Foundation

@MainActor
public final class CircadianGuard: CircadianGuarding {
    private let enabledProvider: () -> Bool
    private let focusShortcutProvider: () -> String
    private let onReturnToMalexOS: () -> Void
    private let autoFocusNudgeEnabledProvider: () -> Bool
    private let defaults: UserDefaults
    private let notifications: NotificationCenterClient
    private let frictionSheet: FrictionSheetController

    private var api: DesktopAPIClienting?
    private var latestStatus: DesktopStatus?
    private var frictionEpisodeActive = false
    private var lastHydrationNudgeAt: Date?
    private var windDownFiredDay: String?
    private var morningBriefingDay: String?
    private var windDownTimer: Timer?
    private var scheduledWindDownAt: Date?
    private var presentation: PresentationSnapshot = .clear
    private var isSleepModeSuppressed = false
    private var deepWorkStreakSec = 0
    private var lastSampleAt: Date?
    private var lastDeepWorkAppName = "this app"
    private var lastFocusNudgeAt: Date?

    public var isWindDownTimerScheduled: Bool { windDownTimer != nil }
    public var hasAttachedAPI: Bool { api != nil }
    public var nextScheduledWindDownAt: Date? { scheduledWindDownAt }

    public init(
        enabledProvider: @escaping () -> Bool = { true },
        focusShortcutProvider: @escaping () -> String = { "" },
        onReturnToMalexOS: @escaping () -> Void = {},
        autoFocusNudgeEnabledProvider: @escaping () -> Bool = { true },
        defaults: UserDefaults = .standard
    ) {
        self.enabledProvider = enabledProvider
        self.focusShortcutProvider = focusShortcutProvider
        self.onReturnToMalexOS = onReturnToMalexOS
        self.autoFocusNudgeEnabledProvider = autoFocusNudgeEnabledProvider
        self.defaults = defaults
        self.notifications = .shared
        self.frictionSheet = FrictionSheetController(onReturnToMalexOS: onReturnToMalexOS)
        self.api = nil
        self.lastFocusNudgeAt = Self.readLastFocusNudgeAt(from: defaults)
        rescheduleWindDownTimer()
    }

    public func attachAPI(_ api: DesktopAPIClienting) {
        self.api = api
    }

    public func handleStatus(_ status: DesktopStatus) {
        latestStatus = status
        maybeFireWindDown(status: status, now: Date())
        rescheduleWindDownTimer()
    }

    public func setSleepModeSuppressed(_ suppressed: Bool) {
        isSleepModeSuppressed = suppressed
        if suppressed {
            frictionSheet.dismiss()
            frictionEpisodeActive = false
            cancelWindDownTimer()
        } else {
            rescheduleWindDownTimer()
        }
    }

    public func handleSample(_ sample: LiveSampleSnapshot, status: DesktopStatus?) {
        if let status {
            latestStatus = status
        }
        guard enabledProvider(), !isSleepModeSuppressed else {
            cancelWindDownTimer()
            return
        }
        let now = Date()
        updateDeepWorkStreak(sample: sample, now: now)
        let resolved = status ?? latestStatus
        if presentation.shouldSuppressInterruptions {
            if sample.category != .distraction || sample.isIdle || sample.isCall {
                frictionEpisodeActive = false
            }
            if windDownTimer == nil {
                rescheduleWindDownTimer()
            }
            return
        }
        maybeFireFriction(sample: sample, status: resolved)
        maybeFireHydration(sample: sample, status: resolved, now: now)
        if let resolved {
            maybeFireWindDown(status: resolved, now: now)
        }
        maybeFireZoneNudge(status: resolved, now: now)
        if windDownTimer == nil {
            rescheduleWindDownTimer()
        }
    }

    public func handleMorningWake(status: DesktopStatus) {
        handleMorningWake(status: status, skipWhoopSync: false)
    }

    public func handleMorningWake(status: DesktopStatus, skipWhoopSync: Bool) {
        latestStatus = status
        guard enabledProvider() else { return }

        let now = Date()
        let calendar = Calendar.current
        let hour = status.circadian.localHour
        guard hour >= 5 && hour < 12 else { return }

        let day = Self.localDayString(now, calendar: calendar)
        guard morningBriefingDay != day else { return }
        morningBriefingDay = day

        Task { @MainActor in
            var briefingStatus = status
            if !skipWhoopSync, status.wakeBriefing.firstMorningSyncNeeded, let api = self.api {
                _ = try? await api.postWhoopSync()
                if let refreshed = try? await api.fetchStatus() {
                    briefingStatus = refreshed
                    self.latestStatus = refreshed
                }
            }
            let category = briefingStatus.vitals.recoveryZone == .red
                ? NotificationCategoryID.morningBriefingRed
                : NotificationCategoryID.morningBriefing
            self.notifications.post(
                title: "MalexOS",
                body: Self.morningBriefingCopy(briefingStatus),
                identifier: "malexos.morning.\(day)",
                categoryIdentifier: category
            )
        }
    }

    public func notifyFocusStarted() {
        FocusModeHook.run(shortcutName: focusShortcutProvider())
    }

    public func notifyFocusStopped() {
        frictionSheet.dismiss()
        frictionEpisodeActive = false
    }

    public func handlePresentation(_ snapshot: PresentationSnapshot) {
        presentation = snapshot
        frictionSheet.isSuppressed = snapshot.shouldSuppressInterruptions
        if snapshot.shouldSuppressInterruptions {
            frictionSheet.dismiss()
        }
    }

    public func notifyFocusNudgeAccepted() {
        deepWorkStreakSec = 0
        lastDeepWorkAppName = "this app"
    }

    // MARK: - Pure decision helpers

    nonisolated public static func evaluateFriction(
        focusActive: Bool,
        recoveryZone: RecoveryZone,
        illnessActive: Bool,
        sample: LiveSampleSnapshot
    ) -> Bool {
        let gated = focusActive || recoveryZone == .red || illnessActive
        return gated
            && sample.category == .distraction
            && sample.continuousDistractionSec >= 90
            && !sample.isCall
            && !sample.isIdle
    }

    nonisolated public static func evaluateFriction(status: DesktopStatus, sample: LiveSampleSnapshot) -> Bool {
        evaluateFriction(
            focusActive: status.focus.active != nil,
            recoveryZone: status.vitals.recoveryZone,
            illnessActive: status.vitals.illnessActive,
            sample: sample
        )
    }

    nonisolated public static func evaluateHydrationNudge(
        sample: LiveSampleSnapshot,
        todayBottles: Double,
        expectedBottles: Double
    ) -> Bool {
        sample.continuousActiveSec >= 3000
            && !sample.isCall
            && !sample.isIdle
            && todayBottles < expectedBottles
    }

    nonisolated public static func evaluateWindDown(
        sleepNeedMin: Double?,
        now: Date,
        suggestedWindDownAt: Date?,
        calendar: Calendar = .current
    ) -> Bool {
        guard sleepNeedMin != nil else { return false }
        let target = suggestedWindDownAt ?? fallbackWindDownDate(now: now, calendar: calendar)
        return now >= target
    }

    nonisolated public static func evaluateZoneNudge(
        deepWorkStreakSec: Int,
        hasActiveFocus: Bool,
        autoFocusNudgeEnabled: Bool,
        presentation: PresentationSnapshot,
        lastNudgeAt: Date?,
        now: Date
    ) -> Bool {
        guard autoFocusNudgeEnabled else { return false }
        guard deepWorkStreakSec >= 900 else { return false }
        guard !hasActiveFocus else { return false }
        guard !presentation.shouldSuppressInterruptions else { return false }
        if let lastNudgeAt, now.timeIntervalSince(lastNudgeAt) < 7200 {
            return false
        }
        return true
    }

    /// Matches the web pace cue: bottles expected by local hour, from 08:00 through 22:00.
    nonisolated public static func expectedBottlesForHour(_ hour: Int, goalBottles: Int) -> Double {
        let clampedHour = min(23, max(0, hour))
        let goal = max(0, goalBottles)
        let fraction = min(1, max(0, Double(clampedHour - 8) / 14.0))
        return (fraction * Double(goal) * 2).rounded() / 2
    }

    nonisolated public static func morningBriefingCopy(_ status: DesktopStatus) -> String {
        var parts: [String] = []

        if let score = status.vitals.recoveryScore {
            parts.append("WHOOP \(Int(score.rounded()))% \(zoneLabel(status.vitals.recoveryZone))")
        }

        if let sleepMin = status.vitals.sleepMin {
            parts.append("\(formatHoursMinutes(sleepMin)) sleep")
        }

        if let target = status.vitals.strainTarget,
           status.vitals.strainTargetState != "locked" {
            parts.append("target \(formatStrain(target))")
        }

        if let need = status.circadian.sleepNeedMin ?? status.vitals.sleepNeedMin {
            parts.append("Need \(formatHoursMinutes(need))")
        }

        parts.append("\(status.tasks.openMitCount) MITs ready")

        if let yesterday = status.yesterdayMac {
            parts.append("yesterday \(formatHoursMinutes(Double(yesterday.deepWorkMin))) deep work")
            parts.append("yesterday \(yesterday.lateNightScreenMin)m late-night")
        }

        return parts.joined(separator: " · ")
    }

    nonisolated public static func formatStrain(_ value: Double) -> String {
        String(format: "%.1f", value)
    }

    nonisolated public static func windDownCopy(sleepNeedMin: Double) -> String {
        "WHOOP Sleep Need is \(formatHoursMinutes(sleepNeedMin)) — starting wind-down protects tomorrow's HRV"
    }

    nonisolated public static func formatHoursMinutes(_ minutes: Double) -> String {
        let total = max(0, Int(minutes.rounded()))
        return "\(total / 60)h \(total % 60)m"
    }

    nonisolated public static func parseISO8601(_ value: String?) -> Date? {
        MalexFormatters.parseISO8601(value)
    }

    // MARK: - Runtime

    private func maybeFireFriction(sample: LiveSampleSnapshot, status: DesktopStatus?) {
        guard let status else {
            if sample.category != .distraction || sample.isIdle || sample.isCall {
                frictionEpisodeActive = false
            }
            return
        }

        let shouldFire = Self.evaluateFriction(status: status, sample: sample)
        if shouldFire {
            if !frictionEpisodeActive {
                frictionEpisodeActive = true
                let appName = sample.appName.trimmingCharacters(in: .whitespacesAndNewlines)
                frictionSheet.present(appName: appName.isEmpty ? "this app" : appName)
            }
        } else if sample.category != .distraction || sample.isIdle || sample.isCall || sample.continuousDistractionSec < 90 {
            frictionEpisodeActive = false
            frictionSheet.dismiss()
        }
    }

    private func maybeFireHydration(sample: LiveSampleSnapshot, status: DesktopStatus?, now: Date) {
        guard let status else { return }
        let hour = status.circadian.localHour
        let expected = Self.expectedBottlesForHour(hour, goalBottles: status.hydration.goalBottles)
        guard Self.evaluateHydrationNudge(
            sample: sample,
            todayBottles: status.hydration.todayBottles,
            expectedBottles: expected
        ) else { return }

        if let lastHydrationNudgeAt, now.timeIntervalSince(lastHydrationNudgeAt) < 50 * 60 {
            return
        }
        lastHydrationNudgeAt = now
        notifications.post(
            title: "MalexOS",
            body: "You've been at the screen for 50 minutes — drink water and stand up.",
            identifier: "malexos.hydration",
            categoryIdentifier: NotificationCategoryID.hydrationNudge
        )
    }

    private func maybeFireWindDown(status: DesktopStatus, now: Date) {
        guard enabledProvider() else { return }
        guard !presentation.shouldSuppressInterruptions else { return }
        let suggested = Self.parseISO8601(status.circadian.suggestedWindDownAt)
        guard Self.evaluateWindDown(
            sleepNeedMin: status.circadian.sleepNeedMin,
            now: now,
            suggestedWindDownAt: suggested
        ) else { return }

        let day = Self.localDayString(now, calendar: .current)
        guard windDownFiredDay != day else { return }
        windDownFiredDay = day
        let need = status.circadian.sleepNeedMin ?? 0
        notifications.post(
            title: "MalexOS",
            body: Self.windDownCopy(sleepNeedMin: need),
            identifier: "malexos.winddown.\(day)",
            categoryIdentifier: NotificationCategoryID.windDown
        )
        rescheduleWindDownTimer()
    }

    private func maybeFireZoneNudge(status: DesktopStatus?, now: Date) {
        let shouldFire = Self.evaluateZoneNudge(
            deepWorkStreakSec: deepWorkStreakSec,
            hasActiveFocus: status?.focus.active != nil,
            autoFocusNudgeEnabled: autoFocusNudgeEnabledProvider(),
            presentation: presentation,
            lastNudgeAt: lastFocusNudgeAt,
            now: now
        )
        guard shouldFire else { return }

        let appName = lastDeepWorkAppName
        Task { @MainActor in
            guard await self.notifications.authorizationGranted() else { return }
            guard !self.presentation.shouldSuppressInterruptions else { return }
            self.lastFocusNudgeAt = now
            self.defaults.set(now, forKey: AppConfig.Keys.lastFocusNudgeAt)
            self.notifications.post(
                title: "MalexOS",
                body: "In the zone (15m in \(appName)) — Start a Focus session?",
                identifier: "malexos.zoneNudge",
                categoryIdentifier: NotificationActionID.categoryZoneNudge
            )
        }
    }

    private func updateDeepWorkStreak(sample: LiveSampleSnapshot, now: Date) {
        let gap = lastSampleAt.map { now.timeIntervalSince($0) }
        lastSampleAt = now
        let inZone = sample.category == .deepWork && !sample.isIdle && !sample.isCall
        guard inZone else {
            deepWorkStreakSec = 0
            return
        }
        let elapsed = max(1, Int((gap ?? 5).rounded()))
        if let gap, gap > 20 {
            deepWorkStreakSec = min(elapsed, 15)
        } else {
            deepWorkStreakSec += elapsed
        }
        let trimmed = sample.appName.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            lastDeepWorkAppName = trimmed
        }
    }

    private func rescheduleWindDownTimer() {
        guard enabledProvider(), !isSleepModeSuppressed else {
            cancelWindDownTimer()
            return
        }

        let now = Date()
        let suggested = latestStatus.flatMap { Self.parseISO8601($0.circadian.suggestedWindDownAt) }
        let fireDate = Self.nextWindDownFireDate(
            now: now,
            suggestedWindDownAt: suggested,
            alreadyFiredDay: windDownFiredDay
        )
        if windDownTimer != nil,
           let existing = scheduledWindDownAt,
           abs(existing.timeIntervalSince(fireDate)) < 1.0 {
            return
        }
        cancelWindDownTimer()
        scheduledWindDownAt = fireDate
        let delay = max(0.5, fireDate.timeIntervalSince(now))
        let timer = Timer(timeInterval: delay, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                if let status = self.latestStatus {
                    self.maybeFireWindDown(status: status, now: Date())
                }
                self.rescheduleWindDownTimer()
            }
        }
        timer.tolerance = 30
        RunLoop.main.add(timer, forMode: .common)
        windDownTimer = timer
    }

    private func cancelWindDownTimer() {
        windDownTimer?.invalidate()
        windDownTimer = nil
        scheduledWindDownAt = nil
    }

    nonisolated public static func nextWindDownFireDate(
        now: Date,
        suggestedWindDownAt: Date?,
        alreadyFiredDay: String?,
        calendar: Calendar = .current
    ) -> Date {
        let todayTarget = suggestedWindDownAt ?? fallbackWindDownDate(now: now, calendar: calendar)
        let today = localDayString(now, calendar: calendar)
        if alreadyFiredDay != today, todayTarget > now {
            return todayTarget
        }
        if alreadyFiredDay != today, todayTarget <= now {
            return now.addingTimeInterval(0.5)
        }
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: todayTarget) ?? todayTarget.addingTimeInterval(86_400)
        if tomorrow > now {
            return tomorrow
        }
        return fallbackWindDownDate(
            now: calendar.date(byAdding: .day, value: 1, to: now) ?? now.addingTimeInterval(86_400),
            calendar: calendar
        )
    }

    nonisolated private static func fallbackWindDownDate(now: Date, calendar: Calendar) -> Date {
        var components = calendar.dateComponents([.year, .month, .day], from: now)
        components.hour = 21
        components.minute = 30
        components.second = 0
        return calendar.date(from: components) ?? now
    }

    nonisolated private static func localDayString(_ date: Date, calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        let year = parts.year ?? 0
        let month = parts.month ?? 0
        let day = parts.day ?? 0
        return String(format: "%04d-%02d-%02d", year, month, day)
    }

    nonisolated private static func zoneLabel(_ zone: RecoveryZone) -> String {
        switch zone {
        case .green: return "Green"
        case .amber: return "Amber"
        case .red: return "Red"
        case .unknown: return "—"
        }
    }

    nonisolated private static func readLastFocusNudgeAt(from defaults: UserDefaults) -> Date? {
        if let date = defaults.object(forKey: AppConfig.Keys.lastFocusNudgeAt) as? Date {
            return date
        }
        if let interval = defaults.object(forKey: AppConfig.Keys.lastFocusNudgeAt) as? TimeInterval {
            return Date(timeIntervalSince1970: interval)
        }
        return nil
    }
}
