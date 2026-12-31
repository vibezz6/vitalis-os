import AppKit
import Foundation

@MainActor
public enum FocusModeHook {
    /// Opens a user-configured macOS Shortcut. Missing or empty names fail silently.
    public static func run(shortcutName: String) {
        let trimmed = shortcutName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        var components = URLComponents()
        components.scheme = "shortcuts"
        components.host = "run-shortcut"
        components.queryItems = [URLQueryItem(name: "name", value: trimmed)]
        guard let url = components.url else { return }
        NSWorkspace.shared.open(url)
    }
}
