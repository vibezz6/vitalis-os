import Foundation

/// Thread-safe cached date & ISO-8601 formatters so hot paths (1s timer ticks,
/// 5s sensor samples, SwiftUI view renders, status polls) never allocate fresh
/// `DateFormatter` or `ISO8601DateFormatter` instances.
public enum MalexFormatters {
    private static let lock = NSLock()

    private static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let isoPlain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static let isoFallbackUTC: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd'T'HH:mm:ssZ"
        return f
    }()

    private static let dayUTCParser: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let shortMonthDayUTC: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "MMM d"
        return f
    }()

    private static var cachedByKey: [String: DateFormatter] = [:]

    public static func parseISO8601(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        lock.lock()
        defer { lock.unlock() }
        if let date = isoFractional.date(from: raw) { return date }
        if let date = isoPlain.date(from: raw) { return date }
        return isoFallbackUTC.date(from: raw)
    }

    public static func formatISO8601UTC(_ date: Date) -> String {
        lock.lock()
        defer { lock.unlock() }
        return isoPlain.string(from: date)
    }

    public static func formatDay(_ date: Date, timeZone: TimeZone = .current) -> String {
        format(date, pattern: "yyyy-MM-dd", timeZone: timeZone)
    }

    public static func formatCompactTime(_ date: Date, timeZone: TimeZone = .current) -> String {
        format(date, pattern: "HH:mm", timeZone: timeZone)
    }

    public static func formatTimeStamp(_ date: Date, timeZone: TimeZone = .current) -> String {
        format(date, pattern: "HHmmss", timeZone: timeZone)
    }

    public static func formatHourMinuteMeridiem(_ date: Date, calendar: Calendar = .current) -> String {
        format(date, pattern: "h:mma", timeZone: calendar.timeZone).lowercased()
    }

    public static func formatShortMonthDay(fromDayDate dayDate: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        guard let parsed = dayUTCParser.date(from: dayDate) else { return nil }
        return shortMonthDayUTC.string(from: parsed)
    }

    public static func format(_ date: Date, pattern: String, timeZone: TimeZone = .current) -> String {
        let key = "\(pattern)|\(timeZone.identifier)|\(timeZone.secondsFromGMT())"
        lock.lock()
        defer { lock.unlock() }
        let formatter: DateFormatter
        if let existing = cachedByKey[key] {
            formatter = existing
        } else {
            let f = DateFormatter()
            f.calendar = Calendar(identifier: .gregorian)
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = timeZone
            f.dateFormat = pattern
            cachedByKey[key] = f
            formatter = f
        }
        return formatter.string(from: date)
    }
}
