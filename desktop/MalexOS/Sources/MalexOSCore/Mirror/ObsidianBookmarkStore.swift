import Foundation

public final class ObsidianBookmarkStore {
    public static let bookmarkKey = "malexos.obsidian.bookmark"
    public static let pathKey = "malexos.obsidian.path"

    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func save(url: URL) {
        defaults.set(url.path, forKey: Self.pathKey)
        do {
            let data = try url.bookmarkData(
                options: [.withSecurityScope],
                includingResourceValuesForKeys: nil,
                relativeTo: nil
            )
            defaults.set(data, forKey: Self.bookmarkKey)
        } catch {
            // Ad-hoc unsigned runs may not mint a security-scoped bookmark.
            defaults.removeObject(forKey: Self.bookmarkKey)
        }
    }

    public func resolve() -> URL? {
        if let data = defaults.data(forKey: Self.bookmarkKey) {
            var isStale = false
            if let url = try? URL(
                resolvingBookmarkData: data,
                options: [.withSecurityScope],
                relativeTo: nil,
                bookmarkDataIsStale: &isStale
            ) {
                if isStale {
                    save(url: url)
                }
                return url
            }
            if let url = try? URL(
                resolvingBookmarkData: data,
                options: [],
                relativeTo: nil,
                bookmarkDataIsStale: &isStale
            ) {
                return url
            }
        }

        if let path = defaults.string(forKey: Self.pathKey), !path.isEmpty {
            return URL(fileURLWithPath: path, isDirectory: true)
        }
        return nil
    }

    public func displayPath() -> String? {
        resolve()?.path ?? defaults.string(forKey: Self.pathKey)
    }

    public func clear() {
        defaults.removeObject(forKey: Self.bookmarkKey)
        defaults.removeObject(forKey: Self.pathKey)
    }
}
