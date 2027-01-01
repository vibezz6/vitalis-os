import AppKit
import Foundation

@MainActor
public enum FocusModeHook {
    /// Opens a user-configured macOS Shortcut (e.g. turning Apple Focus "Deep Work"
    /// or "Sleep" ON/OFF across Mac, iPhone, and AirPods Pro 3). Empty names fail silently.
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

    public static func runLockInStart(config: AppConfig? = nil) {
        run(shortcutName: (config ?? .shared).focusShortcutName)
    }

    public static func runLockInEnd(config: AppConfig? = nil) {
        run(shortcutName: (config ?? .shared).lockInEndShortcutName)
    }

    public static func runSleepStart(config: AppConfig? = nil) {
        run(shortcutName: (config ?? .shared).sleepStartShortcutName)
    }

    public static func runSleepEnd(config: AppConfig? = nil) {
        run(shortcutName: (config ?? .shared).sleepEndShortcutName)
    }
}
