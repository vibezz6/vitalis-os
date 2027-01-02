import AppKit
import Combine
import SwiftUI

@MainActor
public final class PreferencesWindowController: NSWindowController, NSWindowDelegate {
    private let config: AppConfig
    private let keychain: KeychainStore
    private let model = PreferencesViewModel()
    private let mirror: ObsidianMirroring
    private let permissions: PermissionChecking
    private let webShell: WebShellControlling
    private let onTrackingChanged: (Bool) -> Void
    private let onHologramChanged: (Bool) -> Void
    private let onFocusPillChanged: (Bool) -> Void
    private let onDisconnected: () -> Void
    private let diagnosticsProvider: () -> DesktopDiagnosticsSnapshot
    private let onFlushQueue: () -> Void
    private let onSyncWhoopNow: () -> Void
    private let onTestNotification: () -> Void
    private let onMenuBarStyleChanged: () -> Void
    private let onHotKeysChanged: () -> [String]
    private let onSimpleModeChanged: (Bool) -> Void
    private var diagnosticsTimer: Timer?
    private var didInstallContentView = false
    private var baseURLCancellable: AnyCancellable?
    private var lastReloadedBaseURL: String

    public init(
        config: AppConfig,
        keychain: KeychainStore,
        mirror: ObsidianMirroring,
        permissions: PermissionChecking,
        webShell: WebShellControlling,
        onTrackingChanged: @escaping (Bool) -> Void,
        onHologramChanged: @escaping (Bool) -> Void,
        onDisconnected: @escaping () -> Void,
        onFocusPillChanged: @escaping (Bool) -> Void = { _ in },
        diagnosticsProvider: @escaping () -> DesktopDiagnosticsSnapshot = {
            DesktopDiagnosticsSnapshot(
                paired: false,
                deviceId: "",
                deviceLabel: "",
                trackingPaused: false,
                pendingQueueCount: 0,
                lastUploadedAt: nil,
                lastUploadError: nil,
                lastPolledAt: nil,
                currentSample: nil
            )
        },
        onFlushQueue: @escaping () -> Void = {},
        onSyncWhoopNow: @escaping () -> Void = {},
        onTestNotification: @escaping () -> Void = {},
        onMenuBarStyleChanged: @escaping () -> Void = {},
        onHotKeysChanged: @escaping () -> [String] = { [] },
        onSimpleModeChanged: @escaping (Bool) -> Void = { _ in }
    ) {
        self.config = config
        self.keychain = keychain
        self.mirror = mirror
        self.permissions = permissions
        self.webShell = webShell
        self.onTrackingChanged = onTrackingChanged
        self.onHologramChanged = onHologramChanged
        self.onFocusPillChanged = onFocusPillChanged
        self.onDisconnected = onDisconnected
        self.diagnosticsProvider = diagnosticsProvider
        self.onFlushQueue = onFlushQueue
        self.onSyncWhoopNow = onSyncWhoopNow
        self.onTestNotification = onTestNotification
        self.onMenuBarStyleChanged = onMenuBarStyleChanged
        self.onHotKeysChanged = onHotKeysChanged
        self.onSimpleModeChanged = onSimpleModeChanged
        self.lastReloadedBaseURL = config.baseURLString

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 780, height: 560),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "MalexOS Preferences"
        window.titlebarAppearsTransparent = true
        window.backgroundColor = ObsidianTokens.backgroundNS
        window.appearance = NSAppearance(named: .darkAqua)
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 720, height: 520)
        window.center()

        super.init(window: window)
        window.delegate = self
        observeBaseURLChanges()
        refreshStatus()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public func showPreferences() {
        ensureContentView()
        refreshStatus()
        startDiagnosticsTimer()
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
        model.diagnostics = diagnosticsProvider()
        config.refreshLaunchAtLoginFromSystem()
    }

    public func windowWillClose(_ notification: Notification) {
        stopDiagnosticsTimer()
    }

    private func ensureContentView() {
        guard let window, !didInstallContentView else { return }
        window.contentView = NSHostingView(rootView: makeRootView())
        didInstallContentView = true
    }

    private func startDiagnosticsTimer() {
        stopDiagnosticsTimer()
        let timer = Timer(timeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refreshDiagnostics()
            }
        }
        timer.tolerance = 0.5
        RunLoop.main.add(timer, forMode: .common)
        diagnosticsTimer = timer
    }

    private func stopDiagnosticsTimer() {
        diagnosticsTimer?.invalidate()
        diagnosticsTimer = nil
    }

    private func refreshDiagnostics() {
        model.diagnostics = diagnosticsProvider()
    }

    private func observeBaseURLChanges() {
        baseURLCancellable = config.$baseURLString
            .dropFirst()
            .removeDuplicates()
            .debounce(for: .milliseconds(350), scheduler: RunLoop.main)
            .sink { [weak self] value in
                guard let self else { return }
                let normalized = AppConfig.normalizeBaseURLString(value)
                guard normalized != self.lastReloadedBaseURL else { return }
                self.lastReloadedBaseURL = normalized
                self.webShell.reload()
            }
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
            },
            onChooseMirrorFolder: { [weak self] in
                self?.mirror.pickFolder()
                self?.refreshStatus()
            },
            onPermissions: { [weak self] in
                self?.permissions.openOnboarding()
            },
            onRelaunchApp: { [weak self] in
                self?.permissions.relaunchApplication()
            },
            onTrackingChanged: { [weak self] enabled in
                self?.onTrackingChanged(enabled)
                self?.refreshDiagnostics()
            },
            onHologramChanged: { [weak self] visible in
                self?.onHologramChanged(visible)
            },
            onFocusPillChanged: { [weak self] enabled in
                self?.onFocusPillChanged(enabled)
            },
            onFlushQueue: { [weak self] in
                guard let self else { return }
                self.onFlushQueue()
                self.model.diagnosticsMessage = "Flushing telemetry queue…"
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                    self?.refreshDiagnostics()
                    self?.model.diagnosticsMessage = "Queue flush requested"
                }
            },
            onSyncWhoopNow: { [weak self] in
                guard let self else { return }
                self.onSyncWhoopNow()
                self.model.diagnosticsMessage = "Syncing WHOOP…"
            },
            onTestNotification: { [weak self] in
                self?.onTestNotification()
                self?.model.diagnosticsMessage = "Test notification sent"
            },
            onRefreshDiagnostics: { [weak self] in
                self?.refreshStatus()
                self?.model.diagnosticsMessage = "Diagnostics refreshed"
            },
            onMenuBarStyleChanged: { [weak self] in
                self?.onMenuBarStyleChanged()
            },
            onHotKeysChanged: { [weak self] in
                self?.onHotKeysChanged() ?? []
            }
        )
    }
}
