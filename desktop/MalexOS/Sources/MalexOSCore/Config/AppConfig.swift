import Foundation
import ServiceManagement

@MainActor
public final class AppConfig: ObservableObject {
    public static let shared = AppConfig()

    nonisolated public static let defaultBaseURLString = "https://malex-os.vercel.app"
    nonisolated public static let appVersion = "1.0.0"
    nonisolated public static let idleThresholdRange = 60...900

    public enum Keys {
        nonisolated public static let baseURLString = "malexos.baseURLString"
        nonisolated public static let deviceId = "malexos.deviceId"
        nonisolated public static let deviceLabel = "malexos.deviceLabel"
        nonisolated public static let idleThresholdSec = "malexos.idleThresholdSec"
        nonisolated public static let trackingEnabled = "malexos.trackingEnabled"
        nonisolated public static let hologramVisible = "malexos.hologramVisible"
        nonisolated public static let circadianEnabled = "malexos.circadianEnabled"
        nonisolated public static let focusShortcutName = "malexos.focusShortcutName"
        nonisolated public static let launchAtLogin = "malexos.launchAtLogin"
        nonisolated public static let customRules = "malexos.customRules"
        nonisolated public static let focusPillEnabled = "malexos.focusPillEnabled"
    }

    private let defaults: UserDefaults

    @Published public var baseURLString: String {
        didSet {
            let normalized = Self.normalizeBaseURLString(baseURLString)
            if normalized != baseURLString {
                baseURLString = normalized
                return
            }
            defaults.set(normalized, forKey: Keys.baseURLString)
        }
    }

    public var baseURL: URL {
        URL(string: baseURLString) ?? URL(string: Self.defaultBaseURLString)!
    }

    @Published public var deviceId: String {
        didSet { defaults.set(deviceId, forKey: Keys.deviceId) }
    }

    @Published public var deviceLabel: String {
        didSet {
            let trimmed = deviceLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            let resolved = trimmed.isEmpty ? Self.defaultDeviceLabel() : String(trimmed.prefix(40))
            if resolved != deviceLabel {
                deviceLabel = resolved
                return
            }
            defaults.set(resolved, forKey: Keys.deviceLabel)
        }
    }

    @Published public var idleThresholdSec: Int {
        didSet {
            let clamped = Self.clampIdleThreshold(idleThresholdSec)
            if clamped != idleThresholdSec {
                idleThresholdSec = clamped
                return
            }
            defaults.set(clamped, forKey: Keys.idleThresholdSec)
        }
    }

    @Published public var trackingEnabled: Bool {
        didSet { defaults.set(trackingEnabled, forKey: Keys.trackingEnabled) }
    }

    @Published public var hologramVisible: Bool {
        didSet { defaults.set(hologramVisible, forKey: Keys.hologramVisible) }
    }

    @Published public var circadianEnabled: Bool {
        didSet { defaults.set(circadianEnabled, forKey: Keys.circadianEnabled) }
    }

    @Published public var focusShortcutName: String {
        didSet { defaults.set(focusShortcutName, forKey: Keys.focusShortcutName) }
    }

    @Published public var launchAtLogin: Bool {
        didSet {
            guard !isApplyingLaunchAtLogin else { return }
            defaults.set(launchAtLogin, forKey: Keys.launchAtLogin)
            applyLaunchAtLogin(launchAtLogin)
        }
    }

    @Published public var customRules: [CustomCategoryRule] {
        didSet { persistCustomRules() }
    }

    @Published public var focusPillEnabled: Bool {
        didSet { defaults.set(focusPillEnabled, forKey: Keys.focusPillEnabled) }
    }

    private var isApplyingLaunchAtLogin = false

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults

        let storedBase = defaults.string(forKey: Keys.baseURLString) ?? Self.defaultBaseURLString
        self.baseURLString = Self.normalizeBaseURLString(storedBase)

        if let storedId = defaults.string(forKey: Keys.deviceId), Self.isUUID(storedId) {
            self.deviceId = storedId
        } else {
            let generated = UUID().uuidString.lowercased()
            self.deviceId = generated
            defaults.set(generated, forKey: Keys.deviceId)
        }

        if let storedLabel = defaults.string(forKey: Keys.deviceLabel), !storedLabel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            self.deviceLabel = storedLabel
        } else {
            let label = Self.defaultDeviceLabel()
            self.deviceLabel = label
            defaults.set(label, forKey: Keys.deviceLabel)
        }

        if defaults.object(forKey: Keys.idleThresholdSec) != nil {
            self.idleThresholdSec = Self.clampIdleThreshold(defaults.integer(forKey: Keys.idleThresholdSec))
        } else {
            self.idleThresholdSec = 180
        }

        if defaults.object(forKey: Keys.trackingEnabled) != nil {
            self.trackingEnabled = defaults.bool(forKey: Keys.trackingEnabled)
        } else {
            self.trackingEnabled = true
        }

        if defaults.object(forKey: Keys.hologramVisible) != nil {
            self.hologramVisible = defaults.bool(forKey: Keys.hologramVisible)
        } else {
            self.hologramVisible = false
        }

        if defaults.object(forKey: Keys.circadianEnabled) != nil {
            self.circadianEnabled = defaults.bool(forKey: Keys.circadianEnabled)
        } else {
            self.circadianEnabled = true
        }

        self.focusShortcutName = defaults.string(forKey: Keys.focusShortcutName) ?? ""

        if let data = defaults.data(forKey: Keys.customRules),
           let decoded = try? JSONDecoder().decode([CustomCategoryRule].self, from: data) {
            self.customRules = decoded
        } else {
            self.customRules = []
        }

        if defaults.object(forKey: Keys.focusPillEnabled) != nil {
            self.focusPillEnabled = defaults.bool(forKey: Keys.focusPillEnabled)
        } else {
            self.focusPillEnabled = true
        }

        let serviceEnabled = SMAppService.mainApp.status == .enabled
        if defaults.object(forKey: Keys.launchAtLogin) != nil {
            self.launchAtLogin = defaults.bool(forKey: Keys.launchAtLogin) || serviceEnabled
        } else {
            self.launchAtLogin = serviceEnabled
        }
    }

    public func persistDeviceId(_ newId: String) {
        guard Self.isUUID(newId) else { return }
        deviceId = newId.lowercased()
    }

    public func addCustomRule(pattern: String, category: DesktopActivityCategory) {
        let trimmed = pattern.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        customRules.append(CustomCategoryRule(pattern: trimmed, category: category))
    }

    public func removeCustomRule(id: String) {
        customRules.removeAll { $0.id == id }
    }

    /// Thread-safe URL snapshot for `DesktopAPIClient` (`@Sendable` provider).
    nonisolated public static func resolvedBaseURL(defaults: UserDefaults = .standard) -> URL {
        let raw = defaults.string(forKey: Keys.baseURLString) ?? defaultBaseURLString
        let normalized = normalizeBaseURLString(raw)
        return URL(string: normalized) ?? URL(string: defaultBaseURLString)!
    }

    nonisolated public static func resolvedDeviceId(defaults: UserDefaults = .standard) -> String {
        if let stored = defaults.string(forKey: Keys.deviceId), isUUID(stored) {
            return stored
        }
        return ""
    }

    nonisolated public static func clampIdleThreshold(_ value: Int) -> Int {
        min(idleThresholdRange.upperBound, max(idleThresholdRange.lowerBound, value))
    }

    nonisolated public static func normalizeBaseURLString(_ raw: String) -> String {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if value.isEmpty { return defaultBaseURLString }
        if !value.contains("://") {
            value = "https://\(value)"
        }
        while value.hasSuffix("/") {
            value.removeLast()
        }
        return value
    }

    nonisolated public static func defaultDeviceLabel() -> String {
        let name = Host.current().localizedName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "Mac" : String(name.prefix(40))
    }

    nonisolated public static func isUUID(_ value: String) -> Bool {
        UUID(uuidString: value) != nil
    }

    public func refreshLaunchAtLoginFromSystem() {
        isApplyingLaunchAtLogin = true
        launchAtLogin = SMAppService.mainApp.status == .enabled
        defaults.set(launchAtLogin, forKey: Keys.launchAtLogin)
        isApplyingLaunchAtLogin = false
    }

    private func persistCustomRules() {
        if let data = try? JSONEncoder().encode(customRules) {
            defaults.set(data, forKey: Keys.customRules)
        }
    }

    private func applyLaunchAtLogin(_ enabled: Bool) {
        do {
            if enabled {
                if SMAppService.mainApp.status != .enabled {
                    try SMAppService.mainApp.register()
                }
            } else if SMAppService.mainApp.status == .enabled {
                try SMAppService.mainApp.unregister()
            }
        } catch {
            // SMAppService requires a bundled app; keep the preference even if registration fails in `swift run`.
        }
        isApplyingLaunchAtLogin = true
        let systemEnabled = SMAppService.mainApp.status == .enabled
        if SMAppService.mainApp.status != .notFound {
            launchAtLogin = systemEnabled
            defaults.set(systemEnabled, forKey: Keys.launchAtLogin)
        }
        isApplyingLaunchAtLogin = false
    }
}
