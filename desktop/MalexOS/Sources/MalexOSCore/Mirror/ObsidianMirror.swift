import AppKit
import Foundation

@MainActor
public final class ObsidianMirror: ObsidianMirroring {
    private let api: DesktopAPIClienting
    private let store: ObsidianBookmarkStore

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
        guard Self.isValidDayDate(dayDate) else { return }
        guard let folder = store.resolve() else { return }

        Task { @MainActor in
            do {
                let response = try await self.api.fetchDayMarkdown(dayDate: dayDate)
                guard response.ok else { return }
                try self.writeMarkdown(response.markdown, dayDate: dayDate, folder: folder)
            } catch {
                NotificationCenterClient.shared.post(
                    title: "MalexOS",
                    body: "Could not sync today's note to Obsidian."
                )
            }
        }
    }

    private func writeMarkdown(_ markdown: String, dayDate: String, folder: URL) throws {
        guard Self.isValidDayDate(dayDate) else { return }

        let accessed = folder.startAccessingSecurityScopedResource()
        defer {
            if accessed {
                folder.stopAccessingSecurityScopedResource()
            }
        }

        let folderURL = folder.standardizedFileURL
        let fileURL = folderURL.appendingPathComponent("\(dayDate).md", isDirectory: false).standardizedFileURL
        let folderPath = folderURL.path.hasSuffix("/") ? folderURL.path : folderURL.path + "/"
        guard fileURL.path.hasPrefix(folderPath) else { return }
        guard fileURL.deletingLastPathComponent().standardizedFileURL.path == folderURL.path else { return }

        try FileManager.default.createDirectory(at: folderURL, withIntermediateDirectories: true)
        try markdown.write(to: fileURL, atomically: true, encoding: .utf8)
    }
}
