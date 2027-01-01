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
        nonisolated public static let autoPauseFocusOnLock = "malexos.autoPauseFocusOnLock"
        nonisolated public static let autoResumeFocusOnUnlock = "malexos.autoResumeFocusOnUnlock"
        nonisolated public static let autoFocusNudgeEnabled = "malexos.autoFocusNudgeEnabled"
        nonisolated public static let menuBarStyle = "malexos.menuBarStyle"
        nonisolated public static let hotkeysEnabled = "malexos.hotkeysEnabled"
        nonisolated public static let hotkeySpotlightEnabled = "malexos.hotkeySpotlightEnabled"
        nonisolated public static let hotkeyOCREnabled = "malexos.hotkeyOCREnabled"
        nonisolated public static let hotkeyBottleEnabled = "malexos.hotkeyBottleEnabled"
        nonisolated public static let hotkeyFocusEnabled = "malexos.hotkeyFocusEnabled"
        nonisolated public static let hotKeyRegionOCR = "malexos.hotKeyRegionOCR"
        nonisolated public static let ocrDefaultDestination = "malexos.ocrDefaultDestination"
        nonisolated public static let lastFocusNudgeAt = "malexos.lastFocusNudgeAt"
        nonisolated public static let webHibernateDelaySec = "malexos.webHibernateDelaySec"
        nonisolated public static let focusChimeEnabled = "malexos.focusChimeEnabled"
        nonisolated public static let autoPauseFocusOnIdle = "malexos.autoPauseFocusOnIdle"
        nonisolated public static let menuBarShowExtras = "malexos.menuBarShowExtras"
        nonisolated public static let sleepWakeHour = "malexos.v2.sleepWakeHour"
        nonisolated public static let sleepWakeMinute = "malexos.v2.sleepWakeMinute"
        nonisolated public static let sleepAlarmEnabled = "malexos.v2.sleepAlarmEnabled"
        nonisolated public static let sleepAlarmSound = "malexos.v2.sleepAlarmSound"
        nonisolated public static let sleepKeepOpenBundleIDs = "malexos.v2.sleepKeepOpenBundleIDs"
        nonisolated public static let sleepStartShortcutName = "malexos.v2.sleepStartShortcutName"
        nonisolated public static let sleepEndShortcutName = "malexos.v2.sleepEndShortcutName"
        nonisolated public static let lockInEndShortcutName = "malexos.v2.lockInEndShortcutName"
        nonisolated public static let obsidianMirrorSnapsEnabled = "malexos.v2.obsidianMirrorSnapsEnabled"
        nonisolated public static let simpleMode = "malexos.v25.simpleMode"
    }

    nonisolated public static let webHibernateDelayChoices = [0, 120, 300, 600]
    nonisolated public static let defaultWebHibernateDelaySec = 300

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

    @Published public var autoPauseFocusOnLock: Bool {
        didSet { defaults.set(autoPauseFocusOnLock, forKey: Keys.autoPauseFocusOnLock) }
    }

    @Published public var autoResumeFocusOnUnlock: Bool {
        didSet { defaults.set(autoResumeFocusOnUnlock, forKey: Keys.autoResumeFocusOnUnlock) }
    }

    @Published public var autoFocusNudgeEnabled: Bool {
        didSet { defaults.set(autoFocusNudgeEnabled, forKey: Keys.autoFocusNudgeEnabled) }
    }

    @Published public var menuBarStyle: MenuBarStyle {
        didSet { defaults.set(menuBarStyle.rawValue, forKey: Keys.menuBarStyle) }
    }

    @Published public var hotkeysEnabled: Bool {
        didSet { defaults.set(hotkeysEnabled, forKey: Keys.hotkeysEnabled) }
    }

    @Published public var hotkeySpotlightEnabled: Bool {
        didSet { defaults.set(hotkeySpotlightEnabled, forKey: Keys.hotkeySpotlightEnabled) }
    }

    @Published public var hotkeyOCREnabled: Bool {
        didSet { defaults.set(hotkeyOCREnabled, forKey: Keys.hotkeyOCREnabled) }
    }

    @Published public var hotkeyBottleEnabled: Bool {
        didSet { defaults.set(hotkeyBottleEnabled, forKey: Keys.hotkeyBottleEnabled) }
    }

    @Published public var hotkeyFocusEnabled: Bool {
        didSet { defaults.set(hotkeyFocusEnabled, forKey: Keys.hotkeyFocusEnabled) }
    }

    @Published public var hotKeyRegionOCR: Bool {
        didSet { defaults.set(hotKeyRegionOCR, forKey: Keys.hotKeyRegionOCR) }
    }

    @Published public var ocrDefaultDestination: OCRDestinationChoice {
        didSet { defaults.set(ocrDefaultDestination.rawValue, forKey: Keys.ocrDefaultDestination) }
    }

    @Published public var webHibernateDelaySec: Int {
        didSet {
            let resolved = Self.clampWebHibernateDelay(webHibernateDelaySec)
            if resolved != webHibernateDelaySec {
                webHibernateDelaySec = resolved
                return
            }
            defaults.set(resolved, forKey: Keys.webHibernateDelaySec)
        }
    }

    @Published public var focusChimeEnabled: Bool {
        didSet { defaults.set(focusChimeEnabled, forKey: Keys.focusChimeEnabled) }
    }

    @Published public var autoPauseFocusOnIdle: Bool {
        didSet { defaults.set(autoPauseFocusOnIdle, forKey: Keys.autoPauseFocusOnIdle) }
    }

    @Published public var menuBarShowExtras: Bool {
        didSet { defaults.set(menuBarShowExtras, forKey: Keys.menuBarShowExtras) }
    }

    @Published public var sleepWakeHour: Int {
        didSet {
            let clamped = min(23, max(0, sleepWakeHour))
            if clamped != sleepWakeHour { sleepWakeHour = clamped; return }
            defaults.set(clamped, forKey: Keys.sleepWakeHour)
        }
    }

    @Published public var sleepWakeMinute: Int {
        didSet {
            let clamped = min(59, max(0, sleepWakeMinute))
            if clamped != sleepWakeMinute { sleepWakeMinute = clamped; return }
            defaults.set(clamped, forKey: Keys.sleepWakeMinute)
        }
    }

    @Published public var sleepAlarmEnabled: Bool {
        didSet { defaults.set(sleepAlarmEnabled, forKey: Keys.sleepAlarmEnabled) }
    }

    @Published public var sleepAlarmSound: String {
        didSet { defaults.set(sleepAlarmSound, forKey: Keys.sleepAlarmSound) }
    }

    @Published public var sleepKeepOpenBundleIDs: [String] {
        didSet { defaults.set(sleepKeepOpenBundleIDs, forKey: Keys.sleepKeepOpenBundleIDs) }
    }

    @Published public var sleepStartShortcutName: String {
        didSet { defaults.set(sleepStartShortcutName, forKey: Keys.sleepStartShortcutName) }
    }

    @Published public var sleepEndShortcutName: String {
        didSet { defaults.set(sleepEndShortcutName, forKey: Keys.sleepEndShortcutName) }
    }

    @Published public var lockInEndShortcutName: String {
        didSet { defaults.set(lockInEndShortcutName, forKey: Keys.lockInEndShortcutName) }
    }

    @Published public var obsidianMirrorSnapsEnabled: Bool {
        didSet { defaults.set(obsidianMirrorSnapsEnabled, forKey: Keys.obsidianMirrorSnapsEnabled) }
    }

    @Published public var simpleMode: Bool {
        didSet { defaults.set(simpleMode, forKey: Keys.simpleMode) }
    }

    public var sleepAlarmSpec: SleepAlarmSpec {
        SleepAlarmSpec(
            hour: sleepWakeHour,
            minute: sleepWakeMinute,
            enabled: sleepAlarmEnabled,
            soundName: sleepAlarmSound
        )
    }

    public var hotKeyEnablement: HotKeyEnablement {
        HotKeyEnablement(
            masterEnabled: hotkeysEnabled,
            spotlight: hotkeySpotlightEnabled,
            ocr: hotkeyOCREnabled,
            bottle: hotkeyBottleEnabled,
            focus: hotkeyFocusEnabled,
            regionOCR: hotKeyRegionOCR
        )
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
            // v2: Human Ground Truth > noisy 24/7 passive tracking. Opt-in only; Lock-In verifies active sessions.
            self.trackingEnabled = false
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

        self.autoPauseFocusOnLock = defaults.object(forKey: Keys.autoPauseFocusOnLock) != nil
            ? defaults.bool(forKey: Keys.autoPauseFocusOnLock)
            : true
        self.autoResumeFocusOnUnlock = defaults.object(forKey: Keys.autoResumeFocusOnUnlock) != nil
            ? defaults.bool(forKey: Keys.autoResumeFocusOnUnlock)
            : false
        self.autoFocusNudgeEnabled = defaults.object(forKey: Keys.autoFocusNudgeEnabled) != nil
            ? defaults.bool(forKey: Keys.autoFocusNudgeEnabled)
            : true
        self.menuBarStyle = MenuBarStyle(rawValue: defaults.string(forKey: Keys.menuBarStyle) ?? "") ?? .full
        self.hotkeysEnabled = defaults.object(forKey: Keys.hotkeysEnabled) != nil
            ? defaults.bool(forKey: Keys.hotkeysEnabled)
            : true
        self.hotkeySpotlightEnabled = defaults.object(forKey: Keys.hotkeySpotlightEnabled) != nil
            ? defaults.bool(forKey: Keys.hotkeySpotlightEnabled)
            : true
        self.hotkeyOCREnabled = defaults.object(forKey: Keys.hotkeyOCREnabled) != nil
            ? defaults.bool(forKey: Keys.hotkeyOCREnabled)
            : true
        self.hotkeyBottleEnabled = defaults.object(forKey: Keys.hotkeyBottleEnabled) != nil
            ? defaults.bool(forKey: Keys.hotkeyBottleEnabled)
            : true
        self.hotkeyFocusEnabled = defaults.object(forKey: Keys.hotkeyFocusEnabled) != nil
            ? defaults.bool(forKey: Keys.hotkeyFocusEnabled)
            : true
        self.hotKeyRegionOCR = defaults.object(forKey: Keys.hotKeyRegionOCR) != nil
            ? defaults.bool(forKey: Keys.hotKeyRegionOCR)
            : true
        self.ocrDefaultDestination = OCRDestinationChoice(
            rawValue: defaults.string(forKey: Keys.ocrDefaultDestination) ?? ""
        ) ?? .ask
        if defaults.object(forKey: Keys.webHibernateDelaySec) != nil {
            self.webHibernateDelaySec = Self.clampWebHibernateDelay(defaults.integer(forKey: Keys.webHibernateDelaySec))
        } else {
            self.webHibernateDelaySec = Self.defaultWebHibernateDelaySec
        }
        self.focusChimeEnabled = defaults.object(forKey: Keys.focusChimeEnabled) != nil
            ? defaults.bool(forKey: Keys.focusChimeEnabled)
            : true
        self.autoPauseFocusOnIdle = defaults.object(forKey: Keys.autoPauseFocusOnIdle) != nil
            ? defaults.bool(forKey: Keys.autoPauseFocusOnIdle)
            : true
        self.menuBarShowExtras = defaults.object(forKey: Keys.menuBarShowExtras) != nil
            ? defaults.bool(forKey: Keys.menuBarShowExtras)
            : false
        self.sleepWakeHour = defaults.object(forKey: Keys.sleepWakeHour) != nil
            ? min(23, max(0, defaults.integer(forKey: Keys.sleepWakeHour)))
            : 7
        self.sleepWakeMinute = defaults.object(forKey: Keys.sleepWakeMinute) != nil
            ? min(59, max(0, defaults.integer(forKey: Keys.sleepWakeMinute)))
            : 0
        self.sleepAlarmEnabled = defaults.object(forKey: Keys.sleepAlarmEnabled) != nil
            ? defaults.bool(forKey: Keys.sleepAlarmEnabled)
            : true
        self.sleepAlarmSound = defaults.string(forKey: Keys.sleepAlarmSound) ?? "WarmBell"
        self.sleepKeepOpenBundleIDs = defaults.stringArray(forKey: Keys.sleepKeepOpenBundleIDs) ?? []
        self.sleepStartShortcutName = defaults.string(forKey: Keys.sleepStartShortcutName) ?? ""
        self.sleepEndShortcutName = defaults.string(forKey: Keys.sleepEndShortcutName) ?? ""
        self.lockInEndShortcutName = defaults.string(forKey: Keys.lockInEndShortcutName) ?? ""
        self.obsidianMirrorSnapsEnabled = defaults.object(forKey: Keys.obsidianMirrorSnapsEnabled) != nil
            ? defaults.bool(forKey: Keys.obsidianMirrorSnapsEnabled)
            : true
        self.simpleMode = defaults.object(forKey: Keys.simpleMode) != nil
            ? defaults.bool(forKey: Keys.simpleMode)
            : false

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

    nonisolated public static func clampWebHibernateDelay(_ value: Int) -> Int {
        webHibernateDelayChoices.contains(value) ? value : defaultWebHibernateDelaySec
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
