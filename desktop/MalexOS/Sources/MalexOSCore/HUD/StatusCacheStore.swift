import Foundation

public struct CachedDesktopStatus: Codable, Equatable, Sendable {
    public let cachedAt: Date
    public let status: DesktopStatus

    public init(cachedAt: Date, status: DesktopStatus) {
        self.cachedAt = cachedAt
        self.status = status
    }
}

/// Persists the last good `DesktopStatus` so the menu bar HUD never blanks offline.
public final class StatusCacheStore: @unchecked Sendable {
    public static let defaultFileName = "last-status.json"

    public let fileURL: URL
    private let lock = NSLock()
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    public init(fileURL: URL = StatusCacheStore.defaultFileURL()) {
        self.fileURL = fileURL
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys]
        self.encoder = encoder
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        self.decoder = decoder
    }

    public static func defaultFileURL() -> URL {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return root
            .appendingPathComponent("MalexOS", isDirectory: true)
            .appendingPathComponent(defaultFileName)
    }

    public func save(_ status: DesktopStatus, cachedAt: Date = Date()) {
        lock.lock()
        defer { lock.unlock() }
        let payload = CachedDesktopStatus(cachedAt: cachedAt, status: status)
        guard let data = try? encoder.encode(payload) else { return }
        let directory = fileURL.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: fileURL, options: .atomic)
    }

    public func load() -> CachedDesktopStatus? {
        lock.lock()
        defer { lock.unlock() }
        guard let data = try? Data(contentsOf: fileURL) else { return nil }
        return try? decoder.decode(CachedDesktopStatus.self, from: data)
    }

    /// Returns the cached payload only when `status.todayDate` matches the current
    /// local calendar day in the payload timezone.
    public func loadIfCurrentDay(now: Date = Date()) -> CachedDesktopStatus? {
        guard let cached = load() else { return nil }
        guard Self.isFreshForCurrentDay(status: cached.status, now: now) else { return nil }
        return cached
    }

    public static func isFreshForCurrentDay(status: DesktopStatus, now: Date = Date()) -> Bool {
        let zone = TimeZone(identifier: status.timezone) ?? TimeZone.current
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        return status.todayDate == formatter.string(from: now)
    }

    public func clear() {
        lock.lock()
        defer { lock.unlock() }
        try? FileManager.default.removeItem(at: fileURL)
    }
}
