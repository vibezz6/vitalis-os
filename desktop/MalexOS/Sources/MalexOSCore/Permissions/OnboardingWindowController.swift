import AppKit
import SwiftUI

@MainActor
public final class OnboardingWindowController: NSObject, NSWindowDelegate {
    private let permissionCenter: PermissionCenter
    private var window: NSWindow?
    private var becomeActiveObserver: NSObjectProtocol?
    private var rows: [OnboardingPermissionRow] = []
    private var showRelaunchGuidance = false
    private var signingCaption: String?
    private var statusNote: String?

    public init(permissionCenter: PermissionCenter) {
        self.permissionCenter = permissionCenter
        super.init()
    }

    public func show() {
        ensureWindow()
        recheck()
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startObservingActivation()
    }

    public func refresh() {
        recheck()
    }

    public func close() {
        window?.orderOut(nil)
    }

    public func windowWillClose(_ notification: Notification) {
        stopObservingActivation()
    }

    private func ensureWindow() {
        if window != nil { return }

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 540, height: 600),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "MalexOS Permissions"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.backgroundColor = ObsidianTokens.backgroundNS
        window.center()
        self.window = window
        render()
    }

    private func startObservingActivation() {
        guard becomeActiveObserver == nil else { return }
        becomeActiveObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor in
                self?.recheck()
            }
        }
    }

    private func stopObservingActivation() {
        if let becomeActiveObserver {
            NotificationCenter.default.removeObserver(becomeActiveObserver)
            self.becomeActiveObserver = nil
        }
    }

    private func recheck() {
        Task { @MainActor in
            let snapshot = await permissionCenter.snapshot()
            self.rows = Self.rows(from: snapshot)
            self.showRelaunchGuidance = snapshot.screenRecordingState != .granted || !snapshot.accessibilityGranted
            self.signingCaption = Self.signingCaption(for: snapshot.signingStatus)
            self.render()
        }
    }

    private func render() {
        guard let window else { return }
        let view = OnboardingView(
            rows: rows,
            showRelaunchGuidance: showRelaunchGuidance,
            signingCaption: signingCaption,
            statusNote: statusNote,
            onOpen: { [weak self] id in
                self?.permissionCenter.openSettings(for: id)
                self?.recheck()
            },
            onRecheck: { [weak self] in
                self?.recheck()
            },
            onRelaunch: { [weak self] in
                self?.permissionCenter.relaunchApplication()
            },
            onResetStale: { [weak self] in
                guard let self else { return }
                let ok = self.permissionCenter.resetStalePermissions()
                self.statusNote = ok
                    ? "Cleared stale TCC entries. Now enable MalexOS in Screen Recording & Accessibility, then click Quit & Relaunch."
                    : "Could not reset TCC entries automatically — run ./scripts/reset-macos-permissions.sh in Terminal."
                self.recheck()
            }
        )
        let hosting = NSHostingView(rootView: view)
        window.contentView = hosting
        window.setContentSize(hosting.fittingSize)
    }

    nonisolated public static func signingCaption(for status: CodeSigningStatus) -> String? {
        switch status {
        case .signed(let authority):
            return "Signature: \(authority) · TCC grants persist across rebuilds"
        case .adHoc:
            return "Ad-hoc signature detected · run scripts/setup-local-signing.sh so macOS permissions persist across rebuilds"
        case .unknown:
            return nil
        }
    }

    nonisolated public static func rows(from snapshot: PermissionSnapshot) -> [OnboardingPermissionRow] {
        let screenStatus: OnboardingPermissionStatus
        let screenCaption: String?
        switch snapshot.screenRecordingState {
        case .granted:
            screenStatus = .granted
            screenCaption = nil
        case .needsRelaunchAfterGrant:
            screenStatus = .needsRelaunch
            screenCaption = "Enabled in Settings? Click Quit & Relaunch MalexOS below so macOS refreshes access."
        case .missing:
            screenStatus = .missing
            screenCaption = "If MalexOS isn't listed, click + in System Settings → /Applications/MalexOS.app, then Quit & Relaunch."
        }

        let accessibilityCaption: String? = snapshot.accessibilityGranted
            ? nil
            : "If MalexOS isn't listed, click + in System Settings → /Applications/MalexOS.app."

        return [
            OnboardingPermissionRow(
                id: "notifications",
                title: "Notifications",
                detail: "Calm wind-down, hydration, and morning briefings.",
                granted: snapshot.notificationsGranted,
                actionTitle: "Open"
            ),
            OnboardingPermissionRow(
                id: "screen",
                title: "Screen Recording",
                detail: "Local Apple Vision OCR of the frontmost window. Pixels stay on device.",
                granted: snapshot.screenRecordingGranted,
                actionTitle: "Open",
                status: screenStatus,
                statusCaption: screenCaption
            ),
            OnboardingPermissionRow(
                id: "accessibility",
                title: "Accessibility",
                detail: "Optional window context for activity tracking.",
                granted: snapshot.accessibilityGranted,
                actionTitle: "Open",
                statusCaption: accessibilityCaption
            ),
            OnboardingPermissionRow(
                id: "automation",
                title: "Automation",
                detail: "Lets MalexOS read the front browser tab title when you ask.",
                granted: false,
                actionTitle: "Manage",
                status: .managedInSettings,
                statusCaption: "Prompted on first browser read · Manage in Settings"
            ),
            OnboardingPermissionRow(
                id: "login",
                title: "Launch at Login",
                detail: snapshot.launchAtLoginEnabled ? "MalexOS starts with this Mac." : "Optional. Enable from Login Items if you want MalexOS ready at wake.",
                granted: snapshot.launchAtLoginEnabled,
                actionTitle: "Open"
            )
        ]
    }
}
