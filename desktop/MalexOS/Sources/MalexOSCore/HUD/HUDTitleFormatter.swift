import AppKit
import Foundation

/// Pure formatter for the macOS menu bar biometric HUD title.
public enum HUDTitleFormatter {
    public static let recoveryGreenHex = "#1FD66C"
    public static let recoveryAmberHex = "#F59E0B"
    public static let recoveryRedHex = "#EF4444"
    public static let mutedGreyHex = "#919095"
    public static let waterCyanHex = "#22D3EE"
    public static let onSurfaceHex = "#E5E2E1"

    public static let offlinePlainTitle = "● — · MalexOS"

    /// Plain-text representation used by tests and accessibility.
    public static func plainTitle(
        status: DesktopStatus?,
        now: Date = Date(),
        offline: Bool = false
    ) -> String {
        if offline || status == nil {
            return offlinePlainTitle
        }
        guard let status else { return offlinePlainTitle }

        var parts: [String] = []
        parts.append("● \(recoveryText(status.vitals.recoveryScore))")

        if let active = status.focus.active {
            parts.append(focusClockSegment(active, now: now))
        }

        parts.append("\(formatBottles(status.hydration.todayBottles))/\(status.hydration.goalBottles)")

        var title = parts.joined(separator: " · ")
        if status.desktop.trackingPaused {
            title += " · paused"
        }
        return title
    }

    /// Colored menu-bar title. Color is reserved for recovery, hydration, and muted chrome.
    public static func attributedTitle(
        status: DesktopStatus?,
        now: Date = Date(),
        offline: Bool = false
    ) -> NSAttributedString {
        let font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        let result = NSMutableAttributedString()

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
            return attributedTitle(status: nil, now: now, offline: true)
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

        if let active = status.focus.active {
            result.append(separator(font: font))
            result.append(NSAttributedString(
                string: focusClockSegment(active, now: now),
                attributes: [.font: font, .foregroundColor: color(hex: onSurfaceHex)]
            ))
        }

        result.append(separator(font: font))
        result.append(NSAttributedString(
            string: "\(formatBottles(status.hydration.todayBottles))/\(status.hydration.goalBottles)",
            attributes: [
                .font: NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium),
                .foregroundColor: color(hex: waterCyanHex)
            ]
        ))

        if status.desktop.trackingPaused {
            result.append(NSAttributedString(
                string: " · paused",
                attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
            ))
        }

        return result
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

    public static func focusClockSegment(_ focus: DesktopStatus.ActiveFocus, now: Date = Date()) -> String {
        formatFocusClock(
            elapsedSec: elapsedSeconds(focus: focus, now: now),
            paused: focus.pausedAt != nil
        )
    }

    public static func parseTimestamp(_ raw: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: raw) { return date }

        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        if let date = plain.date(from: raw) { return date }

        let fallback = DateFormatter()
        fallback.locale = Locale(identifier: "en_US_POSIX")
        fallback.timeZone = TimeZone(secondsFromGMT: 0)
        fallback.dateFormat = "yyyy-MM-dd'T'HH:mm:ssZ"
        return fallback.date(from: raw)
    }

    public static func color(hex: String) -> NSColor {
        var cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if cleaned.hasPrefix("#") { cleaned.removeFirst() }
        guard cleaned.count == 6, let value = UInt32(cleaned, radix: 16) else {
            return NSColor.secondaryLabelColor
        }
        let r = CGFloat((value >> 16) & 0xFF) / 255.0
        let g = CGFloat((value >> 8) & 0xFF) / 255.0
        let b = CGFloat(value & 0xFF) / 255.0
        return NSColor(srgbRed: r, green: g, blue: b, alpha: 1)
    }

    private static func separator(font: NSFont) -> NSAttributedString {
        NSAttributedString(
            string: " · ",
            attributes: [.font: font, .foregroundColor: color(hex: mutedGreyHex)]
        )
    }
}
