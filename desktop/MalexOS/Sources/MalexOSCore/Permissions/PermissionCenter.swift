import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ServiceManagement

@MainActor
public final class PermissionCenter: PermissionChecking {
    private var onboarding: OnboardingWindowController?

    public init() {}

    public func snapshot() async -> PermissionSnapshot {
        let notificationsGranted = await NotificationCenterClient.shared.authorizationGranted()
        let screenRecordingGranted = CGPreflightScreenCaptureAccess()
        let accessibilityGranted = AXIsProcessTrusted()
        let launchAtLoginEnabled = SMAppService.mainApp.status == .enabled
        return PermissionSnapshot(
            notificationsGranted: notificationsGranted,
            screenRecordingGranted: screenRecordingGranted,
            accessibilityGranted: accessibilityGranted,
            launchAtLoginEnabled: launchAtLoginEnabled
        )
    }

    public func openOnboarding() {
        if onboarding == nil {
            onboarding = OnboardingWindowController(permissionCenter: self)
        }
        onboarding?.show()
    }

    public func openSettings(for pane: String) {
        switch pane {
        case "notifications":
            Task { @MainActor in
                _ = await NotificationCenterClient.shared.requestAuthorization()
            }
            openFirstAvailable([
                "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
                "x-apple.systempreferences:com.apple.preference.notifications"
            ])
        case "screen":
            _ = CGRequestScreenCaptureAccess()
            openPrivacyPane("Privacy_ScreenCapture")
        case "accessibility":
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(options)
            openPrivacyPane("Privacy_Accessibility")
        case "automation":
            openPrivacyPane("Privacy_Automation")
        case "login":
            openFirstAvailable([
                "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
                "x-apple.systempreferences:com.apple.preference.users"
            ])
        default:
            break
        }
    }

    private func openPrivacyPane(_ pane: String) {
        openFirstAvailable([
            "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?\(pane)",
            "x-apple.systempreferences:com.apple.preference.security?\(pane)"
        ])
    }

    private func openFirstAvailable(_ candidates: [String]) {
        for candidate in candidates {
            guard let url = URL(string: candidate) else { continue }
            if NSWorkspace.shared.open(url) {
                return
            }
        }
    }
}
