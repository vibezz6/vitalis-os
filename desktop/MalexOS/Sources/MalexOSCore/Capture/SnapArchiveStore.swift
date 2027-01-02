import AppKit
import Foundation
import ImageIO

public struct SnapIndexEntry: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var createdAt: Date
    public var dayDate: String
    public var filePath: String
    public var sourceApp: String
    public var domain: String?
    public var note: String
    public var ocrExcerpt: String?
    public var destination: String
    public var width: Int
    public var height: Int

    public init(
        id: String,
        createdAt: Date,
        dayDate: String,
        filePath: String,
        sourceApp: String,
        domain: String?,
        note: String,
        ocrExcerpt: String?,
        destination: String,
        width: Int,
        height: Int
    ) {
        self.id = id
        self.createdAt = createdAt
        self.dayDate = dayDate
        self.filePath = filePath
        self.sourceApp = sourceApp
        self.domain = domain
        self.note = note
        self.ocrExcerpt = ocrExcerpt
        self.destination = destination
        self.width = width
        self.height = height
    }
}

/// Local PNG archive. Directories are created on first save, never at launch.
public final class SnapArchiveStore: @unchecked Sendable {
    public static let indexCap = 100
    public static let recentLimit = 8
    public static let thumbnailMaxPixel = 160
    public static let ocrExcerptLimit = 240

    public let picturesRoot: URL
    public let indexURL: URL

    private let lock = NSLock()
    private let fileManager: FileManager
    private var cachedEntries: [SnapIndexEntry]?

    public init(
        picturesRoot: URL,
        indexURL: URL,
        fileManager: FileManager = .default
    ) {
        self.picturesRoot = picturesRoot
        self.indexURL = indexURL
        self.fileManager = fileManager
    }

    public static func live() -> SnapArchiveStore {
        let pictures = fileManagerPicturesRoot()
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return SnapArchiveStore(
            picturesRoot: pictures,
            indexURL: support
                .appendingPathComponent("MalexOS", isDirectory: true)
                .appendingPathComponent("snaps-index.json")
        )
    }

    @discardableResult
    public func savePNG(
        pngData: Data,
        sourceApp: String,
        domain: String?,
        note: String,
        ocrExcerpt: String?,
        destination: String,
        width: Int,
        height: Int,
        now: Date = Date()
    ) throws -> SnapIndexEntry {
        lock.lock()
        defer { lock.unlock() }

        try ensureDirectoriesExist()
        var entries = loadEntriesLocked()

        let dayDate = Self.dayStamp(now)
        let dayFolder = picturesRoot.appendingPathComponent(dayDate, isDirectory: true)
        try fileManager.createDirectory(at: dayFolder, withIntermediateDirectories: true)

        let fileURL = uniqueFileURL(
            in: dayFolder,
            timeStamp: Self.timeStamp(now),
            sourceApp: sourceApp
        )
        try pngData.write(to: fileURL, options: .atomic)

        let excerpt = Self.cappedExcerpt(ocrExcerpt)
        let entry = SnapIndexEntry(
            id: UUID().uuidString,
            createdAt: now,
            dayDate: dayDate,
            filePath: fileURL.path,
            sourceApp: sourceApp,
            domain: domain,
            note: note,
            ocrExcerpt: excerpt,
            destination: destination,
            width: width,
            height: height
        )
        entries.insert(entry, at: 0)
        try pruneLocked(&entries)
        try persistLocked(entries)
        cachedEntries = entries
        return entry
    }

    public func recentSnaps(limit: Int = 8) -> [SnapIndexEntry] {
        lock.lock()
        defer { lock.unlock() }
        let entries = loadEntriesLocked()
        let clamped = max(0, limit)
        return Array(entries.prefix(clamped))
    }

    public func todayCount(now: Date = Date()) -> Int {
        lock.lock()
        defer { lock.unlock() }
        let today = Self.dayStamp(now)
        return loadEntriesLocked().filter { $0.dayDate == today }.count
    }

    public func thumbnail(id: String) -> NSImage? {
        guard let entry = entry(id: id) else { return nil }
        let url = URL(fileURLWithPath: entry.filePath)
        guard fileManager.fileExists(atPath: url.path) else { return nil }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: Self.thumbnailMaxPixel,
            kCGImageSourceCreateThumbnailWithTransform: true
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return nil
        }
        return NSImage(cgImage: cgImage, size: NSSize(width: cgImage.width, height: cgImage.height))
    }

    public func copyImageToPasteboard(id: String) -> Bool {
        guard let entry = entry(id: id) else { return false }
        let url = URL(fileURLWithPath: entry.filePath)
        guard let data = try? Data(contentsOf: url), !data.isEmpty else { return false }
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        let wrotePNG = pasteboard.setData(data, forType: .png)
        if let image = NSImage(data: data) {
            pasteboard.writeObjects([image])
        }
        return wrotePNG
    }

    public func copyTextToPasteboard(id: String) -> Bool {
        guard let entry = entry(id: id) else { return false }
        let text: String
        let note = entry.note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty {
            text = note
        } else if let excerpt = entry.ocrExcerpt?.trimmingCharacters(in: .whitespacesAndNewlines), !excerpt.isEmpty {
            text = excerpt
        } else {
            return false
        }
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        return pasteboard.setString(text, forType: .string)
    }

    public func revealInFinder(id: String) {
        guard let entry = entry(id: id) else { return }
        let url = URL(fileURLWithPath: entry.filePath)
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    public func openFolder() {
        try? fileManager.createDirectory(at: picturesRoot, withIntermediateDirectories: true)
        NSWorkspace.shared.open(picturesRoot)
    }

    public func deleteSnap(id: String) throws {
        lock.lock()
        defer { lock.unlock() }
        var entries = loadEntriesLocked()
        let lowered = id.lowercased()
        guard let index = entries.firstIndex(where: { $0.id.lowercased() == lowered }) else { return }
        let removed = entries.remove(at: index)
        let url = URL(fileURLWithPath: removed.filePath)
        if fileManager.fileExists(atPath: url.path) {
            try fileManager.removeItem(at: url)
        }
        try persistLocked(entries)
        cachedEntries = entries
    }

    public func entry(id: String) -> SnapIndexEntry? {
        lock.lock()
        defer { lock.unlock() }
        let lowered = id.lowercased()
        return loadEntriesLocked().first(where: { $0.id.lowercased() == lowered })
    }

    public func jpegDataForUpload(
        id: String,
        maxPixelEdge: Int = 1600,
        quality: CGFloat = 0.82
    ) -> (data: Data, width: Int, height: Int)? {
        guard let entry = entry(id: id) else { return nil }
        let url = URL(fileURLWithPath: entry.filePath)
        guard fileManager.fileExists(atPath: url.path),
              let raw = try? Data(contentsOf: url),
              !raw.isEmpty
        else { return nil }
        return Self.encodeUploadJPEG(fromImageData: raw, maxPixelEdge: maxPixelEdge, quality: quality)
    }

    nonisolated public static func encodeUploadJPEG(
        fromImageData data: Data,
        maxPixelEdge: Int = 1600,
        quality: CGFloat = 0.82
    ) -> (data: Data, width: Int, height: Int)? {
        guard !data.isEmpty,
              let source = CGImageSourceCreateWithData(data as CFData, nil)
        else { return nil }

        let clampedEdge = max(320, min(4096, maxPixelEdge))
        let cgImage: CGImage?
        if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
           let srcW = props[kCGImagePropertyPixelWidth] as? Int,
           let srcH = props[kCGImagePropertyPixelHeight] as? Int,
           max(srcW, srcH) <= clampedEdge
        {
            cgImage = CGImageSourceCreateImageAtIndex(source, 0, nil)
        } else {
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: clampedEdge,
                kCGImageSourceCreateThumbnailWithTransform: true
            ]
            cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
                ?? CGImageSourceCreateImageAtIndex(source, 0, nil)
        }

        guard let image = cgImage else { return nil }
        let rep = NSBitmapImageRep(cgImage: image)
        guard let jpeg = rep.representation(
            using: .jpeg,
            properties: [.compressionFactor: NSNumber(value: Double(min(1.0, max(0.3, quality))))]
        ), !jpeg.isEmpty else {
            return nil
        }
        return (jpeg, image.width, image.height)
    }

    private func ensureDirectoriesExist() throws {
        try fileManager.createDirectory(at: picturesRoot, withIntermediateDirectories: true)
        try fileManager.createDirectory(
            at: indexURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
    }

    private func loadEntriesLocked() -> [SnapIndexEntry] {
        if let cachedEntries {
            return cachedEntries
        }
        guard let data = try? Data(contentsOf: indexURL) else {
            cachedEntries = []
            return []
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decoded = (try? decoder.decode([SnapIndexEntry].self, from: data)) ?? []
        let surviving = decoded.filter { fileManager.fileExists(atPath: $0.filePath) }
        if surviving.count != decoded.count {
            try? persistLocked(surviving)
        }
        cachedEntries = surviving
        return surviving
    }

    private func persistLocked(_ entries: [SnapIndexEntry]) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(entries)
        try fileManager.createDirectory(
            at: indexURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try data.write(to: indexURL, options: .atomic)
    }

    private func pruneLocked(_ entries: inout [SnapIndexEntry]) throws {
        while entries.count > Self.indexCap {
            let oldest = entries.removeLast()
            let url = URL(fileURLWithPath: oldest.filePath)
            if fileManager.fileExists(atPath: url.path) {
                try fileManager.removeItem(at: url)
            }
        }
    }

    private func uniqueFileURL(in folder: URL, timeStamp: String, sourceApp: String) -> URL {
        let slug = Self.sanitizedAppSlug(sourceApp)
        var candidate = folder.appendingPathComponent("\(timeStamp)-\(slug).png")
        var suffix = 2
        while fileManager.fileExists(atPath: candidate.path) {
            candidate = folder.appendingPathComponent("\(timeStamp)-\(slug)-\(suffix).png")
            suffix += 1
        }
        return candidate
    }

    nonisolated public static func sanitizedAppSlug(_ sourceApp: String) -> String {
        let lowered = sourceApp.lowercased()
        var slug = ""
        var lastWasDash = false
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789-")
        for scalar in lowered.unicodeScalars {
            if allowed.contains(scalar) {
                slug.unicodeScalars.append(scalar)
                lastWasDash = scalar == "-"
            } else if !lastWasDash {
                slug.append("-")
                lastWasDash = true
            }
        }
        let trimmed = slug.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        let capped = String(trimmed.prefix(32))
        return capped.isEmpty ? "mac" : capped
    }

    nonisolated public static func dayStamp(_ date: Date, calendar: Calendar = .current) -> String {
        MalexFormatters.formatDay(date, timeZone: calendar.timeZone)
    }

    nonisolated public static func timeStamp(_ date: Date, calendar: Calendar = .current) -> String {
        MalexFormatters.formatTimeStamp(date, timeZone: calendar.timeZone)
    }

    nonisolated public static func cappedExcerpt(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.utf16.count <= ocrExcerptLimit {
            return trimmed
        }
        return SnapNoteComposer.capUTF16(trimmed, limit: ocrExcerptLimit)
    }

    private static func fileManagerPicturesRoot() -> URL {
        let pictures = FileManager.default.urls(for: .picturesDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Pictures")
        return pictures.appendingPathComponent("MalexOS Snaps", isDirectory: true)
    }
}
