import AppKit
import SwiftUI

@MainActor
public final class PreferencesWindowController: NSWindowController {
    private let config: AppConfig
    private let keychain: KeychainStore
    private let model = PreferencesViewModel()
    private let mirror: ObsidianMirroring
    private let permissions: PermissionChecking
    private let webShell: WebShellControlling
    private let onTrackingChanged: (Bool) -> Void
    private let onHologramChanged: (Bool) -> Void
    private let onDisconnected: () -> Void

    public init(
        config: AppConfig,
        keychain: KeychainStore,
        mirror: ObsidianMirroring,
        permissions: PermissionChecking,
        webShell: WebShellControlling,
        onTrackingChanged: @escaping (Bool) -> Void,
        onHologramChanged: @escaping (Bool) -> Void,
        onDisconnected: @escaping () -> Void
    ) {
        self.config = config
        self.keychain = keychain
        self.mirror = mirror
        self.permissions = permissions
        self.webShell = webShell
        self.onTrackingChanged = onTrackingChanged
        self.onHologramChanged = onHologramChanged
        self.onDisconnected = onDisconnected

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 580, height: 680),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "MalexOS Preferences"
        window.titlebarAppearsTransparent = true
        window.backgroundColor = ObsidianTokens.backgroundNS
        window.appearance = NSAppearance(named: .darkAqua)
        window.isReleasedWhenClosed = false
        window.center()

        super.init(window: window)
        refreshStatus()
        window.contentView = NSHostingView(rootView: makeRootView())
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public func showPreferences() {
        refreshStatus()
        window?.contentView = NSHostingView(rootView: makeRootView())
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    public func refreshStatus() {
        if let credentials = keychain.load() {
            model.isPaired = true
            model.pairingStatus = "Paired as \(credentials.label)"
        } else {
            model.isPaired = false
            model.pairingStatus = "Not paired yet — sign in to MalexOS window"
        }
        if let path = mirror.folderDisplayPath, !path.isEmpty {
            model.mirrorFolderPath = path
        } else {
            model.mirrorFolderPath = "No folder chosen"
        }
        config.refreshLaunchAtLoginFromSystem()
    }

    private func makeRootView() -> PreferencesView {
        PreferencesView(
            config: config,
            model: model,
            onReload: { [weak self] in
                self?.webShell.reload()
            },
            onPairNow: { [weak self] in
                self?.webShell.triggerWebPairIfSignedIn()
            },
            onDisconnect: { [weak self] in
                guard let self else { return }
                self.keychain.clear()
                self.onDisconnected()
                self.refreshStatus()
                self.window?.contentView = NSHostingView(rootView: self.makeRootView())
            },
            onChooseMirrorFolder: { [weak self] in
                self?.mirror.pickFolder()
                self?.refreshStatus()
                if let self {
                    self.window?.contentView = NSHostingView(rootView: self.makeRootView())
                }
            },
            onPermissions: { [weak self] in
                self?.permissions.openOnboarding()
            },
            onTrackingChanged: { [weak self] enabled in
                self?.onTrackingChanged(enabled)
            },
            onHologramChanged: { [weak self] visible in
                self?.onHologramChanged(visible)
            }
        )
    }
}
