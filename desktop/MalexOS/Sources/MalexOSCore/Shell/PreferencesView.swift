import AppKit
import SwiftUI

@MainActor
public final class PreferencesViewModel: ObservableObject {
    @Published public var pairingStatus: String
    @Published public var isPaired: Bool
    @Published public var mirrorFolderPath: String
    @Published public var diagnostics: DesktopDiagnosticsSnapshot
    @Published public var diagnosticsMessage: String

    public init(
        pairingStatus: String = "Not paired yet — sign in to MalexOS window",
        isPaired: Bool = false,
        mirrorFolderPath: String = "No folder chosen",
        diagnostics: DesktopDiagnosticsSnapshot = DesktopDiagnosticsSnapshot(
            paired: false,
            deviceId: "",
            deviceLabel: "",
            trackingPaused: false,
            pendingQueueCount: 0,
            lastUploadedAt: nil,
            lastUploadError: nil,
            lastPolledAt: nil,
            currentSample: nil
        ),
        diagnosticsMessage: String = ""
    ) {
        self.pairingStatus = pairingStatus
        self.isPaired = isPaired
        self.mirrorFolderPath = mirrorFolderPath
        self.diagnostics = diagnostics
        self.diagnosticsMessage = diagnosticsMessage
    }
}

private enum PreferencesTab: String, CaseIterable, Identifiable {
    case general = "General"
    case shortcuts = "Shortcuts"
    case categoryRules = "Category Rules"
    case diagnostics = "Diagnostics"

    var id: String { rawValue }
}

public struct PreferencesView: View {
    @ObservedObject var config: AppConfig
    @ObservedObject var model: PreferencesViewModel

    var onReload: () -> Void
    var onPairNow: () -> Void
    var onDisconnect: () -> Void
    var onChooseMirrorFolder: () -> Void
    var onPermissions: () -> Void
    var onTrackingChanged: (Bool) -> Void
    var onHologramChanged: (Bool) -> Void
    var onFocusPillChanged: (Bool) -> Void
    var onFlushQueue: () -> Void
    var onSyncWhoopNow: () -> Void
    var onTestNotification: () -> Void
    var onRefreshDiagnostics: () -> Void
    var onMenuBarStyleChanged: () -> Void
    var onHotKeysChanged: () -> [String]

    @State private var selectedTab: PreferencesTab = .general
    @State private var rulePattern: String = ""
    @State private var ruleCategory: DesktopActivityCategory = .deepWork
    @State private var hotKeyWarnings: [String] = []

    private let ruleCategories: [DesktopActivityCategory] = [
        .deepWork, .shallow, .comms, .distraction, .private
    ]

    public init(
        config: AppConfig,
        model: PreferencesViewModel,
        onReload: @escaping () -> Void,
        onPairNow: @escaping () -> Void,
        onDisconnect: @escaping () -> Void,
        onChooseMirrorFolder: @escaping () -> Void,
        onPermissions: @escaping () -> Void,
        onTrackingChanged: @escaping (Bool) -> Void,
        onHologramChanged: @escaping (Bool) -> Void,
        onFocusPillChanged: @escaping (Bool) -> Void = { _ in },
        onFlushQueue: @escaping () -> Void = {},
        onSyncWhoopNow: @escaping () -> Void = {},
        onTestNotification: @escaping () -> Void = {},
        onRefreshDiagnostics: @escaping () -> Void = {},
        onMenuBarStyleChanged: @escaping () -> Void = {},
        onHotKeysChanged: @escaping () -> [String] = { [] }
    ) {
        self.config = config
        self.model = model
        self.onReload = onReload
        self.onPairNow = onPairNow
        self.onDisconnect = onDisconnect
        self.onChooseMirrorFolder = onChooseMirrorFolder
        self.onPermissions = onPermissions
        self.onTrackingChanged = onTrackingChanged
        self.onHologramChanged = onHologramChanged
        self.onFocusPillChanged = onFocusPillChanged
        self.onFlushQueue = onFlushQueue
        self.onSyncWhoopNow = onSyncWhoopNow
        self.onTestNotification = onTestNotification
        self.onRefreshDiagnostics = onRefreshDiagnostics
        self.onMenuBarStyleChanged = onMenuBarStyleChanged
        self.onHotKeysChanged = onHotKeysChanged
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            header
            Picker("Section", selection: $selectedTab) {
                ForEach(PreferencesTab.allCases) { tab in
                    Text(tab.rawValue).tag(tab)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    switch selectedTab {
                    case .general:
                        generalTab
                    case .shortcuts:
                        shortcutsTab
                    case .categoryRules:
                        categoryRulesTab
                    case .diagnostics:
                        diagnosticsTab
                    }
                }
                .padding(.bottom, 8)
            }
        }
        .padding(24)
        .frame(minWidth: 600, minHeight: 760)
        .background(ObsidianTokens.background)
        .foregroundStyle(ObsidianTokens.primaryText)
    }

    private var generalTab: some View {
        VStack(alignment: .leading, spacing: 18) {
            section("Connection") {
                labeled("Base URL") {
                    HStack(spacing: 8) {
                        TextField("https://malex-os.vercel.app", text: $config.baseURLString)
                            .textFieldStyle(.plain)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(ObsidianTokens.surfaceLow)
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairline, lineWidth: 1))
                        Button("Reload", action: onReload)
                            .buttonStyle(ObsidianButtonStyle())
                    }
                }

                Text(model.pairingStatus)
                    .font(.system(size: 13))
                    .foregroundStyle(ObsidianTokens.mutedText)

                HStack(spacing: 8) {
                    Button("Pair Now", action: onPairNow)
                        .buttonStyle(ObsidianButtonStyle())
                    Button("Disconnect / Clear Keychain", action: onDisconnect)
                        .buttonStyle(ObsidianButtonStyle(destructive: true))
                }
            }

            section("System") {
                Toggle("Launch at Login", isOn: $config.launchAtLogin)
                    .toggleStyle(.switch)
                Toggle("24/7 Activity Tracking", isOn: Binding(
                    get: { config.trackingEnabled },
                    set: { newValue in
                        config.trackingEnabled = newValue
                        onTrackingChanged(newValue)
                    }
                ))
                .toggleStyle(.switch)

                HStack {
                    Text("Idle threshold")
                        .foregroundStyle(ObsidianTokens.primaryText)
                    Spacer()
                    Stepper(value: $config.idleThresholdSec, in: 60...900, step: 15) {
                        Text("\(config.idleThresholdSec)s")
                            .font(.system(size: 13, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                    }
                }

                Toggle("WHOOP Circadian Guard & Nudges", isOn: $config.circadianEnabled)
                    .toggleStyle(.switch)
                Toggle("Floating Focus Pill", isOn: Binding(
                    get: { config.focusPillEnabled },
                    set: { newValue in
                        config.focusPillEnabled = newValue
                        onFocusPillChanged(newValue)
                    }
                ))
                .toggleStyle(.switch)
                Toggle("Ambient Hologram Widget", isOn: Binding(
                    get: { config.hologramVisible },
                    set: { newValue in
                        config.hologramVisible = newValue
                        onHologramChanged(newValue)
                    }
                ))
                .toggleStyle(.switch)
            }

            section("Focus") {
                labeled("Focus Mode Shortcut Name") {
                    TextField("Shortcut name", text: $config.focusShortcutName)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairline, lineWidth: 1))
                }
            }

            section("Obsidian Mirror") {
                Text(model.mirrorFolderPath)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .lineLimit(2)
                Button("Choose Folder…", action: onChooseMirrorFolder)
                    .buttonStyle(ObsidianButtonStyle())
            }

            section("Permissions") {
                Button("Permissions Checklist…", action: onPermissions)
                    .buttonStyle(ObsidianButtonStyle())
            }
        }
    }

    private var shortcutsTab: some View {
        VStack(alignment: .leading, spacing: 18) {
            section("Menu Bar Density") {
                Picker("Menu Bar Density", selection: Binding(
                    get: { config.menuBarStyle },
                    set: { newValue in
                        config.menuBarStyle = newValue
                        onMenuBarStyleChanged()
                    }
                )) {
                    Text("Full").tag(MenuBarStyle.full)
                    Text("Compact").tag(MenuBarStyle.compact)
                    Text("Minimal").tag(MenuBarStyle.minimal)
                }
                .pickerStyle(.segmented)
                .labelsHidden()

                Toggle("Show strain, bedtime & counts in Full menu bar", isOn: $config.menuBarShowExtras)
                    .toggleStyle(.switch)
            }

            section("Focus Automation") {
                Toggle("Auto-pause Focus on Screen Lock", isOn: $config.autoPauseFocusOnLock)
                    .toggleStyle(.switch)
                Toggle("Resume Focus automatically on Unlock", isOn: $config.autoResumeFocusOnUnlock)
                    .toggleStyle(.switch)
                    .disabled(!config.autoPauseFocusOnLock)
                Toggle("Auto-pause Focus on idle", isOn: $config.autoPauseFocusOnIdle)
                    .toggleStyle(.switch)
                Toggle("Chime when planned focus ends", isOn: $config.focusChimeEnabled)
                    .toggleStyle(.switch)
                Toggle("In-the-Zone 15m Focus Nudge", isOn: $config.autoFocusNudgeEnabled)
                    .toggleStyle(.switch)
            }

            section("Global Hotkeys") {
                Toggle("Enable Global Hotkeys", isOn: Binding(
                    get: { config.hotkeysEnabled },
                    set: { newValue in
                        config.hotkeysEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)

                Toggle("⌥Space · Spotlight", isOn: Binding(
                    get: { config.hotkeySpotlightEnabled },
                    set: { newValue in
                        config.hotkeySpotlightEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)
                .disabled(!config.hotkeysEnabled)

                Toggle("⌘⇧V · Screen Snap OCR", isOn: Binding(
                    get: { config.hotkeyOCREnabled },
                    set: { newValue in
                        config.hotkeyOCREnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)
                .disabled(!config.hotkeysEnabled)

                Toggle("⌘⇧R · Region OCR", isOn: Binding(
                    get: { config.hotKeyRegionOCR },
                    set: { newValue in
                        config.hotKeyRegionOCR = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)
                .disabled(!config.hotkeysEnabled)

                Toggle("⌘⇧B · +1 Bottle", isOn: Binding(
                    get: { config.hotkeyBottleEnabled },
                    set: { newValue in
                        config.hotkeyBottleEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)
                .disabled(!config.hotkeysEnabled)

                Toggle("⌘⇧F · Focus Start/Pause/Resume", isOn: Binding(
                    get: { config.hotkeyFocusEnabled },
                    set: { newValue in
                        config.hotkeyFocusEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)
                .disabled(!config.hotkeysEnabled)

                if !hotKeyWarnings.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(hotKeyWarnings, id: \.self) { warning in
                            Text(warning)
                                .font(.system(size: 12))
                                .foregroundStyle(ObsidianTokens.mutedText)
                        }
                    }
                }
            }

            section("OCR Destination") {
                Picker("OCR Default Destination", selection: $config.ocrDefaultDestination) {
                    ForEach(OCRDestinationChoice.allCases, id: \.self) { choice in
                        Text(choice.title).tag(choice)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                Text("Ask every time shows Vault, Journal, or Task after on-device OCR. Pixels never leave this Mac.")
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }
        }
    }

    private var categoryRulesTab: some View {
        VStack(alignment: .leading, spacing: 18) {
            section("Add Rule") {
                labeled("App or domain pattern") {
                    TextField("e.g. youtube.com, Blender, notion.so", text: $rulePattern)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairline, lineWidth: 1))
                }

                labeled("Category") {
                    Picker("Category", selection: $ruleCategory) {
                        ForEach(ruleCategories, id: \.self) { category in
                            Text(categoryLabel(category)).tag(category)
                        }
                    }
                    .pickerStyle(.menu)
                    .labelsHidden()
                }

                Button("Add") {
                    config.addCustomRule(pattern: rulePattern, category: ruleCategory)
                    rulePattern = ""
                }
                .buttonStyle(ObsidianButtonStyle())
                .disabled(rulePattern.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }

            section("Active Rules") {
                if config.customRules.isEmpty {
                    Text("No custom rules yet. Built-in classification still applies.")
                        .font(.system(size: 13))
                        .foregroundStyle(ObsidianTokens.mutedText)
                } else {
                    ForEach(config.customRules) { rule in
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(rule.pattern)
                                    .font(.system(size: 13, design: .monospaced))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                Text(categoryLabel(rule.category))
                                    .font(.system(size: 12))
                                    .foregroundStyle(ObsidianTokens.mutedText)
                            }
                            Spacer()
                            Button("Remove") {
                                config.removeCustomRule(id: rule.id)
                            }
                            .buttonStyle(ObsidianButtonStyle(destructive: true))
                        }
                    }
                }
            }
        }
    }

    private var diagnosticsTab: some View {
        let snapshot = model.diagnostics
        return VStack(alignment: .leading, spacing: 18) {
            section("Pairing") {
                diagnosticRow("State", snapshot.paired ? "Paired" : "Not paired")
                labeled("Device ID") {
                    HStack(spacing: 8) {
                        Text(snapshot.deviceId.isEmpty ? "—" : snapshot.deviceId)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .textSelection(.enabled)
                        Spacer()
                        Button("Copy") {
                            copyDeviceId(snapshot.deviceId)
                        }
                        .buttonStyle(ObsidianButtonStyle())
                        .disabled(snapshot.deviceId.isEmpty)
                    }
                }
                diagnosticRow("Device label", snapshot.deviceLabel.isEmpty ? "—" : snapshot.deviceLabel)
            }

            section("Live Sensor") {
                diagnosticRow("Current", liveSensorText(snapshot))
            }

            section("Telemetry") {
                diagnosticRow("Offline queue", "\(snapshot.pendingQueueCount) blocks queued")
                diagnosticRow("Last upload", lastUploadText(snapshot))
                if let error = snapshot.lastUploadError, !error.isEmpty {
                    Text(error)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
                diagnosticRow("Last status poll", timestampText(snapshot.lastPolledAt))
                diagnosticRow(
                    "Status cache",
                    snapshot.statusIsStale
                        ? HUDTitleFormatter.cachedOfflineLabel(cachedAt: snapshot.lastStatusCachedAt)
                        : (snapshot.lastStatusCachedAt == nil ? "Live" : "Cached \(timestampText(snapshot.lastStatusCachedAt))")
                )
            }

            resourceMonitorCard(snapshot.resources)

            section("Actions") {
                HStack(spacing: 8) {
                    Button("Flush Queue Now", action: onFlushQueue)
                        .buttonStyle(ObsidianButtonStyle())
                    Button("Sync WHOOP Now", action: onSyncWhoopNow)
                        .buttonStyle(ObsidianButtonStyle())
                }
                HStack(spacing: 8) {
                    Button("Re-Pair Now", action: onPairNow)
                        .buttonStyle(ObsidianButtonStyle())
                    Button("Send Test Notification", action: onTestNotification)
                        .buttonStyle(ObsidianButtonStyle())
                    Button("Refresh", action: onRefreshDiagnostics)
                        .buttonStyle(ObsidianButtonStyle())
                    Button("Hibernate Window") {
                        NotificationCenter.default.post(name: .malexHibernateWindow, object: nil)
                    }
                    .buttonStyle(ObsidianButtonStyle())
                }
                if !model.diagnosticsMessage.isEmpty {
                    Text(model.diagnosticsMessage)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Preferences")
                .font(.system(size: 22, weight: .medium))
                .foregroundStyle(ObsidianTokens.primaryText)
            Text("Desktop companion settings stay on this Mac.")
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.mutedText)
        }
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(ObsidianTokens.mutedText)
                .textCase(.uppercase)
            VStack(alignment: .leading, spacing: 12) {
                content()
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ObsidianTokens.surface)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
        }
    }

    private func labeled(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.mutedText)
            content()
        }
    }

    private func resourceMonitorCard(_ resources: DesktopResourceDiagnostics?) -> some View {
        section("MacBook Resource Monitor") {
            diagnosticRow("Native RAM", memoryText(resources?.hostMemoryMB))
            diagnosticRow("WebKit children RAM", webKitMemoryText(resources))
            diagnosticRow("Web lifecycle", resources?.webLifecycleState ?? "—")
            diagnosticRow("App Nap", appNapText(resources))
            diagnosticRow("Low Power Mode", boolText(resources?.lowPowerMode))
            diagnosticRow("Thermal state", resources?.thermalState ?? "—")
            diagnosticRow("Poll cadence", pollCadenceText(resources))
            diagnosticRow("Sensor cadence", resources?.sensorModeLabel ?? "—")
            diagnosticRow("Last hibernation", timestampText(resources?.lastHibernatedAt))
            diagnosticRow("Last auth wake", timestampText(resources?.lastAuthWakeAt))
            diagnosticRow("Last token renew", tokenRenewText(resources))

            labeled("Auto-hibernate delay") {
                Picker("Auto-hibernate delay", selection: $config.webHibernateDelaySec) {
                    Text("2 min").tag(120)
                    Text("5 min").tag(300)
                    Text("10 min").tag(600)
                    Text("Never").tag(0)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }
        }
    }

    private func diagnosticRow(_ title: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.mutedText)
            Spacer()
            Text(value)
                .font(.system(size: 13, design: .monospaced))
                .foregroundStyle(ObsidianTokens.primaryText)
                .multilineTextAlignment(.trailing)
        }
    }

    private func categoryLabel(_ category: DesktopActivityCategory) -> String {
        switch category {
        case .deepWork: return "Deep Work"
        case .shallow: return "Shallow"
        case .comms: return "Comms"
        case .call: return "Call"
        case .distraction: return "Distraction"
        case .idle: return "Idle"
        case .private: return "Private"
        }
    }

    private func liveSensorText(_ snapshot: DesktopDiagnosticsSnapshot) -> String {
        if snapshot.trackingPaused { return "Paused" }
        guard let sample = snapshot.currentSample else { return "Waiting for first sample" }
        let category: String
        switch sample.category {
        case .deepWork: category = "Deep work"
        case .shallow: category = "Shallow"
        case .comms: category = "Comms"
        case .call: category = "Call"
        case .distraction: category = "Distraction"
        case .idle: category = "Idle"
        case .private: category = "Private"
        }
        let idle = sample.isIdle ? "idle" : "active"
        return "\(category) · \(sample.appName) · \(idle)"
    }

    private func lastUploadText(_ snapshot: DesktopDiagnosticsSnapshot) -> String {
        if let uploaded = snapshot.lastUploadedAt {
            return timestampText(uploaded)
        }
        if snapshot.lastUploadError != nil {
            return "Failed"
        }
        return "Never"
    }

    private func timestampText(_ date: Date?) -> String {
        guard let date else { return "Never" }
        return Self.diagnosticsStamp.string(from: date)
    }

    private func memoryText(_ value: Double?) -> String {
        guard let value else { return "—" }
        return String(format: "%.1f MB", value)
    }

    private func webKitMemoryText(_ resources: DesktopResourceDiagnostics?) -> String {
        guard let resources else { return "—" }
        if resources.webLifecycleState == WebShellLifecycleState.hibernated.rawValue {
            return "0 MB · Hibernated"
        }
        return String(format: "%.1f MB · %d proc", resources.webkitMemoryMB, resources.webkitProcessCount)
    }

    private func appNapText(_ resources: DesktopResourceDiagnostics?) -> String {
        guard let resources else { return "—" }
        return resources.appNapAllowed ? "Allowed" : "Active burst"
    }

    private func boolText(_ value: Bool?) -> String {
        guard let value else { return "—" }
        return value ? "On" : "Off"
    }

    private func pollCadenceText(_ resources: DesktopResourceDiagnostics?) -> String {
        guard let resources else { return "—" }
        return "\(resources.pollIntervalSec)s"
    }

    private func tokenRenewText(_ resources: DesktopResourceDiagnostics?) -> String {
        guard let resources else { return "Never" }
        let stamp = timestampText(resources.lastTokenRenewAt)
        if let source = resources.lastTokenRenewSource, !source.isEmpty, resources.lastTokenRenewAt != nil {
            return "\(stamp) · \(source)"
        }
        return stamp
    }

    private func refreshHotKeyWarnings() {
        hotKeyWarnings = onHotKeysChanged()
    }

    private func copyDeviceId(_ deviceId: String) {
        guard !deviceId.isEmpty else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(deviceId, forType: .string)
        model.diagnosticsMessage = "Copied device ID"
    }

    private static let diagnosticsStamp: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .none
        formatter.timeStyle = .medium
        return formatter
    }()
}

private struct ObsidianButtonStyle: ButtonStyle {
    var destructive: Bool = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(destructive ? ObsidianTokens.primaryText : ObsidianTokens.primaryText)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(configuration.isPressed ? ObsidianTokens.surfaceContainer : ObsidianTokens.surfaceLow)
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairline, lineWidth: 1))
    }
}
