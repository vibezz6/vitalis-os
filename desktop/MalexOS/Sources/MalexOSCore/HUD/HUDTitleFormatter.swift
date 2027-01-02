import AppKit
import Foundation

/// Cycle for the global `⌘⇧F` focus hotkey. Never stops a session silently.
public enum FocusHotKeyAction: Equatable, Sendable {
    case start
    case pause
    case resume
}

public enum HabitTimeWindow: String, CaseIterable, Hashable, Sendable {
    case morning
    case afternoon
    case evening
    case night
    case anytime

    public var title: String {
        switch self {
        case .morning: return "Morning"
        case .afternoon: return "Afternoon"
        case .evening: return "Evening"
        case .night: return "Night"
        case .anytime: return "Anytime"
        }
    }
}

/// Pure formatter for the macOS menu bar biometric HUD title.
public enum HUDTitleFormatter {
    public static let recoveryGreenHex = "#1FD66C"
    public static let recoveryAmberHex = "#F59E0B"
    public static let recoveryRedHex = "#EF4444"
    public static let mutedGreyHex = "#919095"
    public static let waterCyanHex = "#22D3EE"
    public static let onSurfaceHex = "#E5E2E1"
    public static let sleepIndigoHex = "#818CF8"

    public static let offlinePlainTitle = "● — · MalexOS"

    /// Strips U+FFFC object-replacement characters and control characters emitted by some macOS 26 window titles.
    public static func sanitizeDisplayTitle(_ raw: String) -> String {
        let stripped = raw
            .replacingOccurrences(of: "\u{FFFC}", with: "")
            .components(separatedBy: .controlCharacters)
            .joined(separator: " ")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return stripped
    }

    /// Plain-text representation used by tests and accessibility.
    public static func plainTitle(
        status: DesktopStatus?,
        now: Date = Date(),
        offline: Bool = false,
        style: MenuBarStyle = .full,
        showExtras: Bool = true,
        cachedOffline: Bool = false,
        simpleMode: Bool = false
    ) -> String {
        if simpleMode {
            if offline || status == nil { return "● —" }
            guard let status else { return "● —" }
            if let active = status.focus.active {
                return "● \(focusClockSegment(active, now: now))"
            }
            return "● \(recoveryText(status.vitals.recoveryScore))"
        }
        if offline || status == nil {
            return offlinePlainTitle
        }
        guard let status else { return offlinePlainTitle }

        var parts: [String] = []
        parts.append("● \(recoveryText(status.vitals.recoveryScore))")

        if includesFocusClock(style), let active = status.focus.active {
            parts.append(focusClockSegment(active, now: now))
        }

        if includesBottles(style) {
            parts.append("\(formatBottles(status.hydration.todayBottles))/\(status.hydration.goalBottles)")
        }

        if style == .full, showExtras {
            parts.append(contentsOf: fullExtraTokens(status: status, now: now))
        }

        if style == .full, status.whoop.isStale {
            parts.append("stale")
        }

        var title = parts.joined(separator: " · ")
        if status.desktop.trackingPaused {
            title += " · paused"
        }
        if style == .full, cachedOffline {
            title += " · offline"
        }
        return title
    }

    /// Colored menu-bar title. Color is reserved for recovery, hydration, sleep, and muted chrome.
    public static func attributedTitle(
        status: DesktopStatus?,
        now: Date = Date(),
        offline: Bool = false,
        style: MenuBarStyle = .full,
        showExtras: Bool = true,
        cachedOffline: Bool = false,
        simpleMode: Bool = false
    ) -> NSAttributedString {
        let font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let result = NSMutableAttributedString()

        if simpleMode {
            if offline || status == nil {
                result.append(NSAttributedString(
                    string: "● —",
                    attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
                ))
                return result
            }
            guard let status else { return result }
            let dotColor = recoveryDotColor(
                zone: status.vitals.recoveryZone,
                recoveryScore: status.vitals.recoveryScore
            )
            result.append(NSAttributedString(
                string: "●",
                attributes: [.font: font, .foregroundColor: dotColor]
            ))
            let primary = status.focus.active.map { focusClockSegment($0, now: now) }
                ?? recoveryText(status.vitals.recoveryScore)
            result.append(NSAttributedString(
                string: " \(primary)",
                attributes: [.font: font, .foregroundColor: color(hex: onSurfaceHex)]
            ))
            return result
        }

        if offline || status == nil {
            result.append(NSAttributedString(
                string: offlinePlainTitle,
                attributes: [
                    .font: font,
                    .foregroundColor: color(hex: mutedGreyHex)
                ]
            ))
            return result
        }

        guard let status else {
            return attributedTitle(status: nil, now: now, offline: true, style: style, showExtras: showExtras)
        }

        let recovery = recoveryText(status.vitals.recoveryScore)
        let dotColor = recoveryDotColor(
            zone: status.vitals.recoveryZone,
            recoveryScore: status.vitals.recoveryScore
        )
        result.append(NSAttributedString(
            string: "●",
            attributes: [.font: font, .foregroundColor: dotColor]
        ))
        result.append(NSAttributedString(
            string: " \(recovery)",
            attributes: [.font: font, .foregroundColor: color(hex: onSurfaceHex)]
        ))

        if includesFocusClock(style), let active = status.focus.active {
            result.append(separator(font: font))
            result.append(NSAttributedString(
                string: focusClockSegment(active, now: now),
                attributes: [.font: font, .foregroundColor: color(hex: onSurfaceHex)]
            ))
        }

        if includesBottles(style) {
            result.append(separator(font: font))
            result.append(NSAttributedString(
                string: "\(formatBottles(status.hydration.todayBottles))/\(status.hydration.goalBottles)",
                attributes: [
                    .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium),
                    .foregroundColor: color(hex: waterCyanHex)
                ]
            ))
        }

        if style == .full, showExtras {
            if let strain = strainRemainingToken(status) {
                result.append(separator(font: font))
                result.append(NSAttributedString(
                    string: strain,
                    attributes: [.font: font, .foregroundColor: color(hex: onSurfaceHex)]
                ))
            }
            if let bedtime = bedtimeCountdownToken(status: status, now: now) {
                result.append(separator(font: font))
                result.append(NSAttributedString(
                    string: bedtime,
                    attributes: [.font: font, .foregroundColor: color(hex: sleepIndigoHex)]
                ))
            }
            if status.focus.active == nil, let counts = mitHabitCountToken(status) {
                result.append(separator(font: font))
                result.append(NSAttributedString(
                    string: counts,
                    attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
                ))
            }
        }

        if style == .full, status.whoop.isStale {
            result.append(NSAttributedString(
                string: " · stale",
                attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
            ))
        }

        if status.desktop.trackingPaused {
            result.append(NSAttributedString(
                string: " · paused",
                attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
            ))
        }

        if style == .full, cachedOffline {
            result.append(NSAttributedString(
                string: " · offline",
                attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
            ))
        }

        return result
    }

    /// Always returns exactly 7 recoveries, oldest → today. Missing leading slots pad with unknown.
    public static func sparklineDots(from recoveries: [RecentRecovery]?) -> [RecentRecovery] {
        let source = recoveries ?? []
        let window: [RecentRecovery]
        if source.count > 7 {
            window = Array(source.suffix(7))
        } else {
            window = source
        }
        let missing = 7 - window.count
        let padding = (0..<missing).map { _ in
            RecentRecovery(dayDate: "", score: nil, zone: .unknown)
        }
        return padding + window
    }

    /// Biological hex for a sparkline day. Missing or unknown days stay muted grey.
    public static func dotHex(zone: RecoveryZone, score: Double?) -> String {
        guard score != nil else { return mutedGreyHex }
        switch zone {
        case .green: return recoveryGreenHex
        case .amber: return recoveryAmberHex
        case .red: return recoveryRedHex
        case .unknown: return mutedGreyHex
        }
    }

    /// `nil` starts, a running session pauses, a paused session resumes. Never stops.
    public static func nextFocusHotKeyAction(for focus: DesktopStatus.ActiveFocus?) -> FocusHotKeyAction {
        guard let focus else { return .start }
        return focus.pausedAt == nil ? .pause : .resume
    }

    public static func recoveryText(_ score: Double?) -> String {
        guard let score else { return "—" }
        return "\(Int(score.rounded()))%"
    }

    /// Whole bottles render as `4`; halves keep one decimal as `3.5`.
    public static func formatBottles(_ value: Double) -> String {
        let rounded = (value * 2).rounded() / 2
        if abs(rounded - rounded.rounded()) < 0.001 {
            return "\(Int(rounded.rounded()))"
        }
        return String(format: "%.1f", rounded)
    }

    public static func formatMacDuration(minutes: Double) -> String {
        let total = max(0, Int(minutes.rounded()))
        let hours = total / 60
        let mins = total % 60
        if hours > 0 {
            return "\(hours)h \(mins)m"
        }
        return "\(mins)m"
    }

    public static func formatStrain(_ value: Double) -> String {
        String(format: "%.1f", value)
    }

    public static func recoveryDotColor(zone: RecoveryZone, recoveryScore: Double?) -> NSColor {
        guard recoveryScore != nil else {
            return color(hex: mutedGreyHex)
        }
        switch zone {
        case .green: return color(hex: recoveryGreenHex)
        case .amber: return color(hex: recoveryAmberHex)
        case .red: return color(hex: recoveryRedHex)
        case .unknown:
            if let score = recoveryScore {
                if score >= 67 { return color(hex: recoveryGreenHex) }
                if score >= 34 { return color(hex: recoveryAmberHex) }
                return color(hex: recoveryRedHex)
            }
            return color(hex: mutedGreyHex)
        }
    }

    public static func recoveryDotHex(zone: RecoveryZone, recoveryScore: Double?) -> String {
        guard recoveryScore != nil else { return mutedGreyHex }
        switch zone {
        case .green: return recoveryGreenHex
        case .amber: return recoveryAmberHex
        case .red: return recoveryRedHex
        case .unknown:
            if let score = recoveryScore {
                if score >= 67 { return recoveryGreenHex }
                if score >= 34 { return recoveryAmberHex }
                return recoveryRedHex
            }
            return mutedGreyHex
        }
    }

    /// Live elapsed seconds from `startedAt` + `accumulatedMs` + `pausedAt`.
    /// Paused sessions freeze at `accumulatedMs`.
    public static func elapsedSeconds(focus: DesktopStatus.ActiveFocus, now: Date = Date()) -> Int {
        let elapsedMs = elapsedMilliseconds(focus: focus, now: now)
        return max(0, elapsedMs / 1000)
    }

    public static func elapsedMilliseconds(focus: DesktopStatus.ActiveFocus, now: Date = Date()) -> Int {
        if focus.pausedAt != nil {
            return max(0, focus.accumulatedMs)
        }
        let started = parseTimestamp(focus.startedAt)
        let extra: Int
        if let started {
            extra = max(0, Int((now.timeIntervalSince(started) * 1000.0).rounded(.towardZero)))
        } else {
            extra = 0
        }
        return max(0, focus.accumulatedMs + extra)
    }

    /// `mm:ss` under 1 hour, `h:mm:ss` at or above 1 hour. Appends ` (paused)` when frozen.
    public static func formatFocusClock(elapsedSec: Int, paused: Bool = false) -> String {
        let total = max(0, elapsedSec)
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        let seconds = total % 60
        let clock: String
        if hours <= 0 {
            clock = String(format: "%02d:%02d", minutes, seconds)
        } else {
            clock = String(format: "%d:%02d:%02d", hours, minutes, seconds)
        }
        return paused ? "\(clock) (paused)" : clock
    }

    /// Remaining `mm:ss` for pomodoro/countdown; elapsed clock for stopwatch.
    /// Overtime renders as `+mm:ss` to match the web FocusBar.
    public static func formatFocusDisplayClock(
        focus: DesktopStatus.ActiveFocus,
        now: Date = Date()
    ) -> (clock: String, isOvertime: Bool) {
        let paused = focus.pausedAt != nil
        let plannedMin = focus.plannedMin ?? 0
        let usesCountdown = (focus.mode == "pomodoro" || focus.mode == "countdown") && plannedMin > 0
        if !usesCountdown {
            return (
                formatFocusClock(elapsedSec: elapsedSeconds(focus: focus, now: now), paused: paused),
                false
            )
        }

        let plannedMs = plannedMin * 60_000
        let elapsedMs = elapsedMilliseconds(focus: focus, now: now)
        if elapsedMs <= plannedMs {
            let remainingMs = plannedMs - elapsedMs
            let remainingSec = remainingMs == 0 ? 0 : (remainingMs + 999) / 1000
            var clock = formatFocusClock(elapsedSec: remainingSec, paused: false)
            if paused { clock += " (paused)" }
            return (clock, false)
        }

        let overtimeMs = elapsedMs - plannedMs
        let overtimeSec = max(0, overtimeMs / 1000)
        var clock = "+\(formatFocusClock(elapsedSec: overtimeSec, paused: false))"
        if paused { clock += " (paused)" }
        return (clock, true)
    }

    public static func focusClockSegment(_ focus: DesktopStatus.ActiveFocus, now: Date = Date()) -> String {
        formatFocusDisplayClock(focus: focus, now: now).clock
    }

    public static func plannedFocusHasElapsed(focus: DesktopStatus.ActiveFocus, now: Date = Date()) -> Bool {
        let plannedMin = focus.plannedMin ?? 0
        guard (focus.mode == "pomodoro" || focus.mode == "countdown"), plannedMin > 0 else {
            return false
        }
        guard focus.pausedAt == nil else { return false }
        return elapsedMilliseconds(focus: focus, now: now) >= plannedMin * 60_000
    }

    public static func parseTimestamp(_ raw: String) -> Date? {
        MalexFormatters.parseISO8601(raw)
    }

    public static func color(hex: String) -> NSColor {
        ObsidianTokens.nsColor(hex)
    }

    public static func habitWindow(forHour hour: Int) -> HabitTimeWindow {
        let clamped = ((hour % 24) + 24) % 24
        switch clamped {
        case 5...11: return .morning
        case 12...16: return .afternoon
        case 17...20: return .evening
        default: return .night
        }
    }

    public static func resolvedHabitWindow(_ raw: String?) -> HabitTimeWindow {
        guard let raw, let window = HabitTimeWindow(rawValue: raw) else {
            return .anytime
        }
        return window
    }

    /// Current local window first, then the rest of the day, with anytime last.
    public static func groupedHabits(
        _ items: [DesktopStatus.HabitItem],
        localHour: Int
    ) -> [(window: HabitTimeWindow, items: [DesktopStatus.HabitItem])] {
        let current = habitWindow(forHour: localHour)
        let chronological: [HabitTimeWindow] = [.morning, .afternoon, .evening, .night, .anytime]
        var order: [HabitTimeWindow] = [current]
        for window in chronological where window != current {
            order.append(window)
        }
        if current != .anytime {
            order.removeAll { $0 == .anytime }
            order.append(.anytime)
        }

        return order.compactMap { window in
            let grouped = items.filter { resolvedHabitWindow($0.timeOfDay) == window }
            return grouped.isEmpty ? nil : (window, grouped)
        }
    }

    /// Incomplete habits in the current window first, then other incomplete habits.
    public static func spotlightHabitChips(
        _ items: [DesktopStatus.HabitItem],
        localHour: Int,
        limit: Int = 3
    ) -> [DesktopStatus.HabitItem] {
        let current = habitWindow(forHour: localHour)
        let incomplete = items.filter { !$0.completed }
        let currentFirst = incomplete.filter { resolvedHabitWindow($0.timeOfDay) == current }
        let rest = incomplete.filter { resolvedHabitWindow($0.timeOfDay) != current }
        return Array((currentFirst + rest).prefix(limit))
    }

    public static func strainRemainingToken(_ status: DesktopStatus) -> String? {
        guard let remaining = status.vitals.strainRemaining else { return nil }
        return "\(formatStrain(remaining)) left"
    }

    public static func bedtimeCountdownToken(status: DesktopStatus, now: Date) -> String? {
        guard status.circadian.localHour >= 18 else { return nil }

        let bedtimeUnlocked = status.circadian.targetBedtimeState != "locked"
        if bedtimeUnlocked, let raw = status.circadian.targetBedtimeAt, let target = parseTimestamp(raw) {
            if let token = upcomingCountdownToken(prefix: "bed", target: target, now: now) {
                return token
            }
        }
        if let raw = status.circadian.suggestedWindDownAt, let target = parseTimestamp(raw) {
            return upcomingCountdownToken(prefix: "wind", target: target, now: now)
        }
        return nil
    }

    public static func mitHabitCountToken(_ status: DesktopStatus) -> String? {
        let mitCount = status.tasks.openMitCount
        let habitLeft = status.habits.remaining
        var parts: [String] = []
        if mitCount > 0 {
            parts.append("\(mitCount) MIT")
        }
        if habitLeft > 0 {
            parts.append("\(habitLeft) left")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    public static func formatHourMinuteClock(_ date: Date, calendar: Calendar = .current) -> String {
        MalexFormatters.formatHourMinuteMeridiem(date, calendar: calendar)
    }

    public static func cachedOfflineLabel(cachedAt: Date?) -> String {
        guard let cachedAt else { return "Offline" }
        return "Offline · cached \(MalexFormatters.formatCompactTime(cachedAt))"
    }

    /// Compact WHOOP freshness copy for the menu-bar chrome. Does not change `plainTitle`.
    public static func whoopFreshnessLabel(
        lastSyncedAt: String?,
        isStale: Bool,
        lastSyncErrorCode: String?,
        offline: Bool,
        cachedAt: Date?,
        now: Date = Date()
    ) -> String {
        if offline {
            return cachedOfflineLabel(cachedAt: cachedAt)
        }
        if isStale {
            return "stale"
        }
        if lastSyncErrorCode == "partial_sync" {
            return "Partial"
        }
        if let lastSyncedAt, let synced = parseTimestamp(lastSyncedAt) {
            let elapsed = max(0, now.timeIntervalSince(synced))
            if elapsed < 60 {
                return "now"
            }
            let minutes = Int(elapsed / 60)
            if minutes < 60 {
                return "\(minutes)m"
            }
            return "\(minutes / 60)h"
        }
        return "WHOOP"
    }

    private static func fullExtraTokens(status: DesktopStatus, now: Date) -> [String] {
        var tokens: [String] = []
        if let strain = strainRemainingToken(status) {
            tokens.append(strain)
        }
        if let bedtime = bedtimeCountdownToken(status: status, now: now) {
            tokens.append(bedtime)
        }
        if status.focus.active == nil, let counts = mitHabitCountToken(status) {
            tokens.append(counts)
        }
        return tokens
    }

    private static func upcomingCountdownToken(prefix: String, target: Date, now: Date) -> String? {
        let remaining = target.timeIntervalSince(now)
        guard remaining > 0, remaining <= 4 * 3600 else { return nil }
        return "\(prefix) \(formatCountdownDuration(seconds: Int(remaining.rounded(.towardZero))))"
    }

    private static func formatCountdownDuration(seconds: Int) -> String {
        let totalMin = max(0, seconds / 60)
        let hours = totalMin / 60
        let mins = totalMin % 60
        if hours > 0 {
            return "\(hours)h \(mins)m"
        }
        return "\(mins)m"
    }

    private static func includesFocusClock(_ style: MenuBarStyle) -> Bool {
        style != .minimal
    }

    private static func includesBottles(_ style: MenuBarStyle) -> Bool {
        style == .full
    }

    private static func separator(font: NSFont) -> NSAttributedString {
        NSAttributedString(
            string: " · ",
            attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
        )
    }
}

public struct AutopilotMenuBarCue: Equatable, Sendable {
    public enum ActionKind: Equatable, Sendable {
        case harvestDeepWork(minutes: Int)
        case enterSleepMode
        case focusMit(taskId: String, title: String, minutes: Int)
        case logWater
    }

    public let label: String
    public let cta: String
    public let action: ActionKind
    public let isUrgent: Bool

    public init(label: String, cta: String, action: ActionKind, isUrgent: Bool = false) {
        self.label = label
        self.cta = cta
        self.action = action
        self.isUrgent = isUrgent
    }
}

public extension HUDTitleFormatter {
    /// Deterministic 1-line next-best-action cue for the macOS menu bar Now tab.
    /// Returns `nil` when already in active focus or caught up so the bar stays calm.
    static func nextAutopilotCue(status: DesktopStatus) -> AutopilotMenuBarCue? {
        let unlogged = unloggedDeepWorkMinutes(status: status)
        if unlogged >= 25 {
            let mins = QuickActionDispatcher.clampedUntrackedFocusMinutes(unlogged)
            return AutopilotMenuBarCue(
                label: "Mac tracked +\(mins)m deep work",
                cta: "Claim",
                action: .harvestDeepWork(minutes: mins),
                isUrgent: false
            )
        }

        if status.focus.active != nil {
            return nil
        }

        if status.circadian.isLateNight {
            return AutopilotMenuBarCue(
                label: "Late night · protect recovery",
                cta: "Sleep",
                action: .enterSleepMode,
                isUrgent: true
            )
        }

        if let firstMit = status.tasks.resolvedOpenMits.first(where: { !$0.id.isEmpty }) {
            let mins: Int
            switch status.vitals.recoveryZone {
            case .green: mins = 50
            case .amber: mins = 35
            case .red: mins = 25
            case .unknown: mins = 45
            }
            return AutopilotMenuBarCue(
                label: "Next · \(firstMit.title)",
                cta: "Focus \(mins)m",
                action: .focusMit(taskId: firstMit.id, title: firstMit.title, minutes: mins),
                isUrgent: false
            )
        }

        let goal = Double(max(1, status.hydration.goalBottles))
        let hour = status.circadian.localHour
        if hour >= 11, status.hydration.todayBottles < goal {
            let expectedFrac = min(1.0, max(0.15, Double(hour - 7) / 14.0))
            if (goal * expectedFrac) - status.hydration.todayBottles >= 1.2 {
                return AutopilotMenuBarCue(
                    label: "Water behind pace (\(formatBottles(status.hydration.todayBottles))/\(status.hydration.goalBottles))",
                    cta: "+1",
                    action: .logWater,
                    isUrgent: false
                )
            }
        }

        return nil
    }
}
