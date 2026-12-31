import SwiftUI

@MainActor
public final class PreferencesViewModel: ObservableObject {
    @Published public var pairingStatus: String
    @Published public var isPaired: Bool
    @Published public var mirrorFolderPath: String

    public init(pairingStatus: String = "Not paired yet — sign in to MalexOS window", isPaired: Bool = false, mirrorFolderPath: String = "No folder chosen") {
        self.pairingStatus = pairingStatus
        self.isPaired = isPaired
        self.mirrorFolderPath = mirrorFolderPath
    }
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

    public init(
        config: AppConfig,
        model: PreferencesViewModel,
        onReload: @escaping () -> Void,
        onPairNow: @escaping () -> Void,
        onDisconnect: @escaping () -> Void,
        onChooseMirrorFolder: @escaping () -> Void,
        onPermissions: @escaping () -> Void,
        onTrackingChanged: @escaping (Bool) -> Void,
        onHologramChanged: @escaping (Bool) -> Void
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
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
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
            .padding(24)
        }
        .frame(minWidth: 560, minHeight: 640)
        .background(ObsidianTokens.background)
        .foregroundStyle(ObsidianTokens.primaryText)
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
