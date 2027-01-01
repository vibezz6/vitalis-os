import AppKit
import CryptoKit
import Foundation

@MainActor
public final class ObsidianMirror: ObsidianMirroring {
    public static let pollSyncThrottle: TimeInterval = 300

    private let api: DesktopAPIClienting
    private let store: ObsidianBookmarkStore
    private var lastWrittenDayDate: String?
    private var lastWrittenMarkdown: String?
    private var lastWrittenFingerprint: String?
    private var lastPollSyncAt: Date?
    private var lastPollSyncDayDate: String?

    public private(set) var diskWriteCount = 0
    public private(set) var skippedUnchangedWriteCount = 0
    public private(set) var skippedThrottleCount = 0

    public var folderDisplayPath: String? { store.displayPath() }

    public init(api: DesktopAPIClienting) {
        self.api = api
        self.store = ObsidianBookmarkStore()
    }

    public init(api: DesktopAPIClienting, store: ObsidianBookmarkStore) {
        self.api = api
        self.store = store
    }

    nonisolated public static func isValidDayDate(_ dayDate: String) -> Bool {
        dayDate.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
    }

    nonisolated public static func fingerprint(dayDate: String, markdown: String) -> String {
        let payload = "\(dayDate)\n\(markdown)"
        let digest = SHA256.hash(data: Data(payload.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    public func pickFolder() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Choose"
        panel.message = "Choose a local folder for today's MalexOS markdown."
        panel.directoryURL = store.resolve()

        guard panel.runModal() == .OK, let url = panel.url else { return }
        store.save(url: url)
    }

    public func syncToday(dayDate: String) {
        syncToday(dayDate: dayDate, force: false)
    }

    public func syncToday(dayDate: String, force: Bool) {
        guard Self.isValidDayDate(dayDate) else { return }
        guard store.resolve() != nil else { return }

        if !force, shouldThrottle(dayDate: dayDate, now: Date()) {
            skippedThrottleCount += 1
            return
        }

        lastPollSyncAt = Date()
        lastPollSyncDayDate = dayDate

        Task { @MainActor in
            await self.performSync(dayDate: dayDate)
        }
    }

    public func syncTodayAndWait(dayDate: String, force: Bool = false) async {
        guard Self.isValidDayDate(dayDate) else { return }
        guard store.resolve() != nil else { return }

        if !force, shouldThrottle(dayDate: dayDate, now: Date()) {
            skippedThrottleCount += 1
            return
        }

        lastPollSyncAt = Date()
        lastPollSyncDayDate = dayDate
        await performSync(dayDate: dayDate)
    }

    public func shouldThrottle(dayDate: String, now: Date) -> Bool {
        guard lastPollSyncDayDate == dayDate, let lastPollSyncAt else { return false }
        return now.timeIntervalSince(lastPollSyncAt) < Self.pollSyncThrottle
    }

    private func performSync(dayDate: String) async {
        guard let folder = store.resolve() else { return }
        do {
            let response = try await api.fetchDayMarkdown(dayDate: dayDate)
            guard response.ok else { return }
            try writeMarkdown(response.markdown, dayDate: dayDate, folder: folder)
        } catch {
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "Could not sync today's note to Obsidian."
            )
        }
    }

    @discardableResult
    private func writeMarkdown(_ markdown: String, dayDate: String, folder: URL) throws -> Bool {
        guard Self.isValidDayDate(dayDate) else { return false }

        let fingerprint = Self.fingerprint(dayDate: dayDate, markdown: markdown)
        if lastWrittenDayDate == dayDate,
           lastWrittenMarkdown == markdown || lastWrittenFingerprint == fingerprint {
            skippedUnchangedWriteCount += 1
            return false
        }

        let accessed = folder.startAccessingSecurityScopedResource()
        defer {
            if accessed {
                folder.stopAccessingSecurityScopedResource()
            }
        }

        let folderURL = folder.standardizedFileURL
        let fileURL = folderURL.appendingPathComponent("\(dayDate).md", isDirectory: false).standardizedFileURL
        let folderPath = folderURL.path.hasSuffix("/") ? folderURL.path : folderURL.path + "/"
        guard fileURL.path.hasPrefix(folderPath) else { return false }
        guard fileURL.deletingLastPathComponent().standardizedFileURL.path == folderURL.path else { return false }

        guard !Self.isForbiddenVaultPath(folderURL) else { return false }
        try FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
        try markdown.write(to: fileURL, atomically: true, encoding: .utf8)
        lastWrittenDayDate = dayDate
        lastWrittenMarkdown = markdown
        lastWrittenFingerprint = fingerprint
        diskWriteCount += 1
        return true
    }

    /// Blocks accidental mirroring into sensitive security vaults (e.g. `Security-Ops`).
    nonisolated public static func isForbiddenVaultPath(_ url: URL) -> Bool {
        let components = url.standardizedFileURL.pathComponents.map { $0.lowercased() }
        return components.contains("security-ops") || components.contains(".ssh") || components.contains(".gnupg")
    }

    nonisolated public static func renderSnapMarkdown(
        entry: SnapIndexEntry,
        destinationLabel: String,
        imageURL: URL?
    ) -> String {
        let day = MalexFormatters.formatDay(entry.createdAt)
        let time = MalexFormatters.formatCompactTime(entry.createdAt)
        let rawSource = entry.sourceApp.trimmingCharacters(in: .whitespacesAndNewlines)
        let source = rawSource.isEmpty ? "Mac" : rawSource
        let safeSource = source.replacingOccurrences(of: "\"", with: "")
        let domain = entry.domain?.trimmingCharacters(in: .whitespacesAndNewlines)
        var lines: [String] = [
            "---",
            "type: malexos-snap",
            "date: \(day)",
            "time: \"\(time)\"",
            "source_app: \"\(safeSource)\"",
        ]
        if let domain, !domain.isEmpty {
            let safeDomain = domain.replacingOccurrences(of: "\"", with: "")
            lines.append("domain: \"\(safeDomain)\"")
        }
        lines.append("destination: \"\(destinationLabel)\"")
        lines.append("---")
        lines.append("")
        lines.append("# Snap · \(day) \(time)")
        lines.append("")
        let note = entry.note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty {
            lines.append("## Note")
            lines.append(note)
            lines.append("")
        }
        if let ocr = entry.ocrExcerpt?.trimmingCharacters(in: .whitespacesAndNewlines), !ocr.isEmpty {
            lines.append("## Captured Text (On-Device OCR)")
            lines.append("```text")
            lines.append(ocr)
            lines.append("```")
            lines.append("")
        }
        if let imageURL {
            lines.append("## Local Image")
            lines.append("[Open PNG in Finder](\(imageURL.absoluteString))")
            lines.append("")
        }
        return lines.joined(separator: "\n")
    }

    /// One-way local Markdown mirror for a Snap + Quick Note into `<Vault>/MalexOS Snaps/`.
    @discardableResult
    public func mirrorSnap(
        _ entry: SnapIndexEntry,
        destinationLabel: String,
        imageURL: URL? = nil,
        explicitFolder: URL? = nil
    ) -> Bool {
        guard let folder = explicitFolder ?? store.resolve() else { return false }
        let accessed = explicitFolder == nil ? folder.startAccessingSecurityScopedResource() : false
        defer {
            if accessed { folder.stopAccessingSecurityScopedResource() }
        }
        let baseURL = folder.standardizedFileURL
        guard !Self.isForbiddenVaultPath(baseURL) else { return false }

        let snapsDir = baseURL.appendingPathComponent("MalexOS Snaps", isDirectory: true).standardizedFileURL
        let safeID = entry.id.replacingOccurrences(of: "[^A-Za-z0-9_-]", with: "", options: .regularExpression)
        guard !safeID.isEmpty else { return false }
        let day = MalexFormatters.formatDay(entry.createdAt)
        let fileURL = snapsDir.appendingPathComponent("\(day)-\(safeID.prefix(12)).md", isDirectory: false).standardizedFileURL
        guard fileURL.deletingLastPathComponent().standardizedFileURL.path == snapsDir.path else { return false }

        let md = Self.renderSnapMarkdown(entry: entry, destinationLabel: destinationLabel, imageURL: imageURL)
        do {
            try FileManager.default.createDirectory(at: snapsDir, withIntermediateDirectories: true)
            try md.write(to: fileURL, atomically: true, encoding: .utf8)
            diskWriteCount += 1
            return true
        } catch {
            return false
        }
    }
}
