import AppKit
import SwiftUI

@MainActor
public final class OnboardingWindowController: NSObject, NSWindowDelegate {
    private let permissionCenter: PermissionCenter
    private var window: NSWindow?
    private var becomeActiveObserver: NSObjectProtocol?
    private var rows: [OnboardingPermissionRow] = []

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

    public func close() {
        window?.orderOut(nil)
    }

    public func windowWillClose(_ notification: Notification) {
        stopObservingActivation()
    }

    private func ensureWindow() {
        if window != nil { return }

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 560),
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "MalexOS Permissions"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.backgroundColor = NSColor(calibratedRed: 14 / 255, green: 14 / 255, blue: 14 / 255, alpha: 1)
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
            self.render()
        }
    }

    private func render() {
        guard let window else { return }
        let view = OnboardingView(
            rows: rows,
            onOpen: { [weak self] id in
                self?.permissionCenter.openSettings(for: id)
                self?.recheck()
            },
            onRecheck: { [weak self] in
                self?.recheck()
            }
        )
        let hosting = NSHostingView(rootView: view)
        window.contentView = hosting
        window.setContentSize(hosting.fittingSize)
    }

    private static func rows(from snapshot: PermissionSnapshot) -> [OnboardingPermissionRow] {
        [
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
                actionTitle: "Open"
            ),
            OnboardingPermissionRow(
                id: "accessibility",
                title: "Accessibility",
                detail: "Optional window context for activity tracking.",
                granted: snapshot.accessibilityGranted,
                actionTitle: "Open"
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
