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

private enum PreferencesPane: String, CaseIterable, Identifiable {
    case general = "General"
    case menuBar = "Menu Bar & HUD"
    case shortcuts = "Shortcuts & OCR"
    case focus = "Focus & Privacy"
    case diagnostics = "Diagnostics & Resources"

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
    var onRelaunchApp: () -> Void
    var onTrackingChanged: (Bool) -> Void
    var onHologramChanged: (Bool) -> Void
    var onFocusPillChanged: (Bool) -> Void
    var onFlushQueue: () -> Void
    var onSyncWhoopNow: () -> Void
    var onTestNotification: () -> Void
    var onRefreshDiagnostics: () -> Void
    var onMenuBarStyleChanged: () -> Void
    var onHotKeysChanged: () -> [String]
    var onSimpleModeChanged: (Bool) -> Void

    @State private var selectedPane: PreferencesPane = .general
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
        onRelaunchApp: @escaping () -> Void = {},
        onTrackingChanged: @escaping (Bool) -> Void,
        onHologramChanged: @escaping (Bool) -> Void,
        onFocusPillChanged: @escaping (Bool) -> Void = { _ in },
        onFlushQueue: @escaping () -> Void = {},
        onSyncWhoopNow: @escaping () -> Void = {},
        onTestNotification: @escaping () -> Void = {},
        onRefreshDiagnostics: @escaping () -> Void = {},
        onMenuBarStyleChanged: @escaping () -> Void = {},
        onHotKeysChanged: @escaping () -> [String] = { [] },
        onSimpleModeChanged: @escaping (Bool) -> Void = { _ in }
    ) {
        self.config = config
        self.model = model
        self.onReload = onReload
        self.onPairNow = onPairNow
        self.onDisconnect = onDisconnect
        self.onChooseMirrorFolder = onChooseMirrorFolder
        self.onPermissions = onPermissions
        self.onRelaunchApp = onRelaunchApp
        self.onTrackingChanged = onTrackingChanged
        self.onHologramChanged = onHologramChanged
        self.onFocusPillChanged = onFocusPillChanged
        self.onFlushQueue = onFlushQueue
        self.onSyncWhoopNow = onSyncWhoopNow
        self.onTestNotification = onTestNotification
        self.onRefreshDiagnostics = onRefreshDiagnostics
        self.onMenuBarStyleChanged = onMenuBarStyleChanged
        self.onHotKeysChanged = onHotKeysChanged
        self.onSimpleModeChanged = onSimpleModeChanged
    }

    public var body: some View {
        HStack(spacing: 0) {
            sidebar
            Rectangle()
                .fill(ObsidianTokens.hairlineSubtle)
                .frame(width: 1)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(selectedPane.rawValue)
                        .font(.system(size: 20, weight: .medium))
                        .foregroundStyle(ObsidianTokens.primaryText)
                    switch selectedPane {
                    case .general:
                        generalPane
                    case .menuBar:
                        menuBarPane
                    case .shortcuts:
                        shortcutsPane
                    case .focus:
                        focusPane
                    case .diagnostics:
                        diagnosticsPane
                    }
                }
                .padding(20)
            }
        }
        .frame(minWidth: 720, minHeight: 520)
        .background(ObsidianTokens.background)
        .foregroundStyle(ObsidianTokens.primaryText)
    }

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Settings")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
                .padding(.horizontal, 12)
                .padding(.top, 16)
                .padding(.bottom, 8)
            let visiblePanes: [PreferencesPane] = config.simpleMode
                ? [.general, .menuBar, .shortcuts]
                : PreferencesPane.allCases
            ForEach(visiblePanes) { pane in
                Button {
                    selectedPane = pane
                } label: {
                    Text(pane.rawValue)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(
                            selectedPane == pane ? ObsidianTokens.primaryText : ObsidianTokens.secondaryText
                        )
                        .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                        .padding(.horizontal, 10)
                        .background(selectedPane == pane ? ObsidianTokens.surfaceContainer : Color.clear)
                }
                .buttonStyle(ObsidianRowButtonStyle())
            }
            Spacer()
        }
        .padding(.horizontal, 8)
        .frame(width: 200)
        .background(ObsidianTokens.surface)
    }

    private var generalPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            section("Simplicity & Experience") {
                Toggle("Simple Mode (Entire Mac App + Menu Bar)", isOn: Binding(
                    get: { config.simpleMode },
                    set: { enabled in
                        config.simpleMode = enabled
                        onSimpleModeChanged(enabled)
                    }
                ))
                .toggleStyle(.switch)
                .tint(ObsidianTokens.primaryText)

                Text(config.simpleMode
                     ? "Active · Menu bar shows ● 78% (or Lock-In clock), compact single-screen popover, calmer Home, Lock-In & Pure Paper Journal."
                     : "Off · Calm Standard mode. Turn on to strip the entire Mac app and menu bar one notch simpler with zero data loss.")
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }

            section("Connection") {
                labeled("Base URL") {
                    HStack(spacing: 8) {
                        TextField("https://malex-os.vercel.app", text: $config.baseURLString)
                            .textFieldStyle(.plain)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(ObsidianTokens.surfaceLow)
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                        Button("Reload", action: onReload)
                            .buttonStyle(ObsidianPillButtonStyle())
                    }
                }

                Text(model.pairingStatus)
                    .font(.system(size: 13))
                    .foregroundStyle(ObsidianTokens.mutedText)

                HStack(spacing: 8) {
                    Button("Pair Now", action: onPairNow)
                        .buttonStyle(ObsidianPillButtonStyle())
                    Button("Disconnect / Clear Keychain", action: onDisconnect)
                        .buttonStyle(ObsidianPillButtonStyle())
                }
            }

            section("System") {
                Toggle("Launch at Login", isOn: $config.launchAtLogin)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                Toggle("24/7 Activity Tracking", isOn: Binding(
                    get: { config.trackingEnabled },
                    set: { newValue in
                        config.trackingEnabled = newValue
                        onTrackingChanged(newValue)
                    }
                ))
                .toggleStyle(.switch)
                .tint(ObsidianTokens.primaryText)

                HStack {
                    Text("Idle threshold")
                        .font(.system(size: 13))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                    Spacer()
                    Stepper(value: $config.idleThresholdSec, in: 60...900, step: 15) {
                        Text("\(config.idleThresholdSec)s")
                            .font(.system(size: 13, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                    }
                }
            }

            section("Obsidian 1-Way Mirror") {
                Text(model.mirrorFolderPath)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .lineLimit(2)
                Toggle("Mirror Snap Notes into Vault / MalexOS Snaps", isOn: $config.obsidianMirrorSnapsEnabled)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                Text("Strictly one-way Markdown export. Security-Ops vaults are blocked automatically.")
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.mutedText)
                Button("Choose Vault Folder…", action: onChooseMirrorFolder)
                    .buttonStyle(ObsidianPillButtonStyle())
            }

            section("Permissions") {
                HStack(spacing: 8) {
                    Button("Permissions Checklist…", action: onPermissions)
                        .buttonStyle(ObsidianPillButtonStyle())
                    Button("Quit & Relaunch MalexOS", action: onRelaunchApp)
                        .buttonStyle(ObsidianPillButtonStyle())
                }
                Text("macOS caches Screen Recording per launch. If MalexOS is missing in Screen & System Audio Recording, click + → /Applications/MalexOS.app, enable it, then click Quit & Relaunch MalexOS.")
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }
        }
    }

    private var menuBarPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            section("Menu Bar Density") {
                ObsidianSegmentedPills(
                    options: [
                        (MenuBarStyle.full, "Full"),
                        (MenuBarStyle.compact, "Compact"),
                        (MenuBarStyle.minimal, "Minimal")
                    ],
                    selection: Binding(
                        get: { config.menuBarStyle },
                        set: { newValue in
                            config.menuBarStyle = newValue
                            onMenuBarStyleChanged()
                        }
                    )
                )

                Toggle("Show strain, bedtime & counts in Full menu bar", isOn: $config.menuBarShowExtras)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
            }

            section("HUD") {
                Toggle("Top Lock-In Bar", isOn: Binding(
                    get: { config.focusPillEnabled },
                    set: { newValue in
                        config.focusPillEnabled = newValue
                        onFocusPillChanged(newValue)
                    }
                ))
                .toggleStyle(.switch)
                .tint(ObsidianTokens.primaryText)
                Toggle("Ambient Hologram Widget", isOn: Binding(
                    get: { config.hologramVisible },
                    set: { newValue in
                        config.hologramVisible = newValue
                        onHologramChanged(newValue)
                    }
                ))
                .toggleStyle(.switch)
                .tint(ObsidianTokens.primaryText)
            }
        }
    }

    private var shortcutsPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            section("Global Hotkeys") {
                Toggle("Enable Global Hotkeys", isOn: Binding(
                    get: { config.hotkeysEnabled },
                    set: { newValue in
                        config.hotkeysEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                .toggleStyle(.switch)
                .tint(ObsidianTokens.primaryText)

                hotkeyToggle("Spotlight", keycap: "⌥Space", isOn: Binding(
                    get: { config.hotkeySpotlightEnabled },
                    set: { newValue in
                        config.hotkeySpotlightEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                hotkeyToggle("Screen Snap", keycap: "⌘⇧V", isOn: Binding(
                    get: { config.hotkeyOCREnabled },
                    set: { newValue in
                        config.hotkeyOCREnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                hotkeyToggle("Region Snap", keycap: "⌘⇧R", isOn: Binding(
                    get: { config.hotKeyRegionOCR },
                    set: { newValue in
                        config.hotKeyRegionOCR = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                hotkeyToggle("+1 Bottle", keycap: "⌘⇧B", isOn: Binding(
                    get: { config.hotkeyBottleEnabled },
                    set: { newValue in
                        config.hotkeyBottleEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))
                hotkeyToggle("Focus Start/Pause/Resume", keycap: "⌘⇧F", isOn: Binding(
                    get: { config.hotkeyFocusEnabled },
                    set: { newValue in
                        config.hotkeyFocusEnabled = newValue
                        refreshHotKeyWarnings()
                    }
                ))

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
                ObsidianSegmentedPills(
                    options: OCRDestinationChoice.allCases.map { ($0, $0.title) },
                    selection: $config.ocrDefaultDestination
                )
                Text("Screen Snap and Region Snap open the Snap & Quick Note Composer. Ask every time preselects Journal; Vault, Journal, or Task can be the default destination. Snaps optionally save PNGs locally in ~/Pictures/MalexOS Snaps/. Pixels never leave this Mac.")
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }
        }
    }

    private var focusPane: some View {
        VStack(alignment: .leading, spacing: 16) {
            section("Circadian") {
                Toggle("WHOOP Circadian Guard & Nudges", isOn: $config.circadianEnabled)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                labeled("Apple Focus · Lock-In Start Shortcut") {
                    TextField("e.g. Studying On", text: $config.focusShortcutName)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                }
                labeled("Apple Focus · Lock-In End Shortcut") {
                    TextField("e.g. Studying Off", text: $config.lockInEndShortcutName)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                }
            }

            section("Sleep Mode · Night Sanctuary") {
                Toggle("Wake Alarm Armed by Default", isOn: $config.sleepAlarmEnabled)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                HStack {
                    Text("Default Wake Time")
                        .font(.system(size: 13))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                    Spacer()
                    Stepper(value: $config.sleepWakeHour, in: 0...23) {
                        Text(String(format: "%02d", config.sleepWakeHour))
                            .font(.system(size: 13, design: .monospaced))
                    }
                    Text(":")
                        .font(.system(size: 13, design: .monospaced))
                    Stepper(value: $config.sleepWakeMinute, in: 0...55, step: 5) {
                        Text(String(format: "%02d", config.sleepWakeMinute))
                            .font(.system(size: 13, design: .monospaced))
                    }
                }
                labeled("Keep-Open Whitelist (bundle IDs, comma-separated)") {
                    TextField(
                        "com.spotify.client, com.apple.Music",
                        text: Binding(
                            get: { config.sleepKeepOpenBundleIDs.joined(separator: ", ") },
                            set: { raw in
                                config.sleepKeepOpenBundleIDs = raw
                                    .split(separator: ",")
                                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                                    .filter { !$0.isEmpty }
                            }
                        )
                    )
                    .textFieldStyle(.plain)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(ObsidianTokens.surfaceLow)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                }
                labeled("Apple Focus · Sleep Start Shortcut") {
                    TextField("e.g. Sleep On", text: $config.sleepStartShortcutName)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                }
                labeled("Apple Focus · Sleep End Shortcut") {
                    TextField("e.g. Sleep Off", text: $config.sleepEndShortcutName)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                }
                Text("Finder and MalexOS are always protected. AirPods Pro 3 + Apple Focus compatible.")
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }

            section("Focus Automation") {
                Toggle("Auto-pause Focus on Screen Lock", isOn: $config.autoPauseFocusOnLock)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                Toggle("Resume Focus automatically on Unlock", isOn: $config.autoResumeFocusOnUnlock)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                    .disabled(!config.autoPauseFocusOnLock)
                Toggle("Auto-pause Focus on idle", isOn: $config.autoPauseFocusOnIdle)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                Toggle("Chime when planned focus ends", isOn: $config.focusChimeEnabled)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
                Toggle("In-the-Zone 15m Focus Nudge", isOn: $config.autoFocusNudgeEnabled)
                    .toggleStyle(.switch)
                    .tint(ObsidianTokens.primaryText)
            }

            section("Add Rule") {
                labeled("App or domain pattern") {
                    TextField("e.g. youtube.com, Blender, notion.so", text: $rulePattern)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(ObsidianTokens.surfaceLow)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                }

                labeled("Category") {
                    ObsidianSegmentedPills(
                        options: ruleCategories.map { ($0, categoryLabel($0)) },
                        selection: $ruleCategory
                    )
                }

                Button("Add") {
                    config.addCustomRule(pattern: rulePattern, category: ruleCategory)
                    rulePattern = ""
                }
                .buttonStyle(ObsidianPillButtonStyle())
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
                            .buttonStyle(ObsidianPillButtonStyle())
                        }
                    }
                }
            }
        }
    }

    private var diagnosticsPane: some View {
        let snapshot = model.diagnostics
        return VStack(alignment: .leading, spacing: 16) {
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
                        .buttonStyle(ObsidianPillButtonStyle())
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
                        .buttonStyle(ObsidianPillButtonStyle())
                    Button("Sync WHOOP Now", action: onSyncWhoopNow)
                        .buttonStyle(ObsidianPillButtonStyle())
                }
                HStack(spacing: 8) {
                    Button("Re-Pair Now", action: onPairNow)
                        .buttonStyle(ObsidianPillButtonStyle())
                    Button("Send Test Notification", action: onTestNotification)
                        .buttonStyle(ObsidianPillButtonStyle())
                    Button("Refresh", action: onRefreshDiagnostics)
                        .buttonStyle(ObsidianPillButtonStyle())
                    Button("Hibernate Window") {
                        NotificationCenter.default.post(name: .malexHibernateWindow, object: nil)
                    }
                    .buttonStyle(ObsidianPillButtonStyle())
                }
                if !model.diagnosticsMessage.isEmpty {
                    Text(model.diagnosticsMessage)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
            }
        }
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(ObsidianTokens.mutedText)
            ObsidianSectionCard {
                VStack(alignment: .leading, spacing: 12) {
                    content()
                }
            }
        }
    }

    private func labeled(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.secondaryText)
            content()
        }
    }

    private func hotkeyToggle(_ title: String, keycap: String, isOn: Binding<Bool>) -> some View {
        HStack {
            ObsidianKeycap(keycap)
            Toggle(title, isOn: isOn)
                .toggleStyle(.switch)
                .tint(ObsidianTokens.primaryText)
                .disabled(!config.hotkeysEnabled)
        }
    }

    private func resourceMonitorCard(_ resources: DesktopResourceDiagnostics?) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("MacBook Resource Monitor")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(ObsidianTokens.mutedText)
            ObsidianSectionCard {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(alignment: .top, spacing: 16) {
                        heroMetric("Native RAM", memoryText(resources?.hostMemoryMB))
                        heroMetric("WebKit RAM", webKitMemoryText(resources))
                        heroMetric("App Nap", appNapText(resources))
                    }

                    HStack(alignment: .top, spacing: 16) {
                        VStack(alignment: .leading, spacing: 8) {
                            diagnosticRow("Web lifecycle", resources?.webLifecycleState ?? "—")
                            diagnosticRow("Low Power Mode", boolText(resources?.lowPowerMode))
                            diagnosticRow("Poll cadence", pollCadenceText(resources))
                            diagnosticRow("Last hibernation", timestampText(resources?.lastHibernatedAt))
                            diagnosticRow("Last token renew", tokenRenewText(resources))
                        }
                        VStack(alignment: .leading, spacing: 8) {
                            diagnosticRow("WebKit processes", processCountText(resources))
                            diagnosticRow("Thermal state", resources?.thermalState ?? "—")
                            diagnosticRow("Sensor cadence", resources?.sensorModeLabel ?? "—")
                            diagnosticRow("Last auth wake", timestampText(resources?.lastAuthWakeAt))
                        }
                    }

                    labeled("Auto-hibernate delay") {
                        ObsidianSegmentedPills(
                            options: [
                                (120, "2 min"),
                                (300, "5 min"),
                                (600, "10 min"),
                                (0, "Never")
                            ],
                            selection: $config.webHibernateDelaySec
                        )
                    }
                }
            }
        }
    }

    private func heroMetric(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
            Text(value)
                .font(.system(size: 20, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.primaryText)
                .monospacedDigit()
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func diagnosticRow(_ title: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.secondaryText)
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
            return "0 MB"
        }
        return String(format: "%.1f MB", resources.webkitMemoryMB)
    }

    private func processCountText(_ resources: DesktopResourceDiagnostics?) -> String {
        guard let resources else { return "—" }
        if resources.webLifecycleState == WebShellLifecycleState.hibernated.rawValue {
            return "0 · Hibernated"
        }
        return "\(resources.webkitProcessCount)"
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
