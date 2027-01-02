import Foundation

public final class TelemetryQueueStore: @unchecked Sendable {
    public static let maxBlocks = 1_000
    public static let defaultFileName = "telemetry-queue.json"

    private let fileURL: URL
    private let lock = NSLock()
    private var blocks: [TelemetryBlock]

    public init(fileURL: URL = TelemetryQueueStore.defaultFileURL()) {
        self.fileURL = fileURL
        self.blocks = TelemetryQueueStore.loadBlocks(from: fileURL)
    }

    public static func defaultFileURL() -> URL {
        let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support")
        return root
            .appendingPathComponent("MalexOS", isDirectory: true)
            .appendingPathComponent(defaultFileName)
    }

    public func snapshot() -> [TelemetryBlock] {
        lock.lock()
        defer { lock.unlock() }
        return blocks
    }

    public func count() -> Int {
        lock.lock()
        defer { lock.unlock() }
        return blocks.count
    }

    public func enqueue(_ newBlocks: [TelemetryBlock]) {
        guard !newBlocks.isEmpty else { return }
        lock.lock()
        defer { lock.unlock() }
        blocks.append(contentsOf: newBlocks.map(Self.privacyScrubbed))
        if blocks.count > Self.maxBlocks {
            blocks.removeFirst(blocks.count - Self.maxBlocks)
        }
        persistLocked()
    }

    public func peek(limit: Int) -> [TelemetryBlock] {
        lock.lock()
        defer { lock.unlock() }
        return Array(blocks.prefix(max(0, limit)))
    }

    /// Removes uploaded blocks only after a confirmed successful upload.
    public func removeUploaded(_ uploaded: [TelemetryBlock]) {
        guard !uploaded.isEmpty else { return }
        lock.lock()
        defer { lock.unlock() }
        var remaining = blocks
        for block in uploaded {
            if let index = remaining.firstIndex(of: block) {
                remaining.remove(at: index)
            }
        }
        blocks = remaining
        persistLocked()
    }

    public func encodedJSON() throws -> Data {
        lock.lock()
        defer { lock.unlock() }
        return try JSONEncoder().encode(blocks)
    }

    private func persistLocked() {
        do {
            let directory = fileURL.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(blocks)
            try data.write(to: fileURL, options: .atomic)
        } catch {
            // Disk persistence is best-effort; in-memory queue still retains blocks.
        }
    }

    private static func loadBlocks(from url: URL) -> [TelemetryBlock] {
        guard let data = try? Data(contentsOf: url) else { return [] }
        let decoded = (try? JSONDecoder().decode([TelemetryBlock].self, from: data)) ?? []
        return Array(decoded.suffix(maxBlocks)).map(privacyScrubbed)
    }

    private static func privacyScrubbed(_ block: TelemetryBlock) -> TelemetryBlock {
        if block.category == .private {
            return TelemetryBlock(
                started_at: block.started_at,
                ended_at: block.ended_at,
                duration_sec: min(300, max(1, block.duration_sec)),
                category: .private,
                app_name: "Private",
                domain: nil,
                context_switches: block.context_switches,
                is_late_night: block.is_late_night,
                is_lock_in: block.is_lock_in,
                engagement_mode: block.engagement_mode,
                micro_glances: block.micro_glances,
                focus_quality: nil,
                input_cadence_score: nil,
                project_label: nil
            )
        }
        return block
    }
}
