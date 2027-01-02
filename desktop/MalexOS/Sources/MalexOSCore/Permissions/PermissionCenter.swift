import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Security
import ServiceManagement

@MainActor
public final class PermissionCenter: PermissionChecking {
    private var onboarding: OnboardingWindowController?
    public private(set) var didOpenScreenRecordingSettings = false
    public private(set) var lastScreenCaptureFailure: ScreenCaptureFailure?

    private let relaunchExecutor: (String) -> Void
    private let terminateExecutor: () -> Void

    public init(
        relaunchExecutor: ((String) -> Void)? = nil,
        terminateExecutor: (() -> Void)? = nil
    ) {
        self.relaunchExecutor = relaunchExecutor ?? Self.spawnDetachedRelaunch(command:)
        self.terminateExecutor = terminateExecutor ?? { NSApp.terminate(nil) }
    }

    /// Evaluates Screen Recording permission state accounting for macOS 15/26
    /// process-lifetime caching of `CGPreflightScreenCaptureAccess()`.
    nonisolated public static func evaluateScreenRecordingState(
        preflightGranted: Bool,
        openedSettingsInSession: Bool,
        lastCaptureFailure: ScreenCaptureFailure?
    ) -> ScreenRecordingPermissionState {
        if case .staleGrantNeedsRelaunch = lastCaptureFailure {
            return .needsRelaunchAfterGrant
        }
        if preflightGranted {
            return .granted
        }
        if openedSettingsInSession {
            return .needsRelaunchAfterGrant
        }
        return .missing
    }

    /// Builds a clean shell command that waits for the current PID to release `SingleInstanceLock`
    /// (up to 5s) before opening the app bundle so macOS creates a fresh TCC preflight context.
    nonisolated public static func relaunchShellCommand(bundlePath: String, pid: pid_t) -> String {
        let escaped = bundlePath.replacingOccurrences(of: "'", with: "'\\''")
        return "i=0; while kill -0 \(pid) 2>/dev/null && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done; open '\(escaped)'"
    }

    /// Inspects the running process code signature via Security.framework without spawning a subprocess.
    nonisolated public static func currentCodeSigningStatus() -> CodeSigningStatus {
        var selfCode: SecCode?
        guard SecCodeCopySelf([], &selfCode) == errSecSuccess, let selfCode else {
            return .unknown
        }
        var staticCode: SecStaticCode?
        guard SecCodeCopyStaticCode(selfCode, [], &staticCode) == errSecSuccess, let staticCode else {
            return .unknown
        }
        var infoCF: CFDictionary?
        let status = SecCodeCopySigningInformation(
            staticCode,
            SecCSFlags(rawValue: kSecCSSigningInformation),
            &infoCF
        )
        guard status == errSecSuccess, let info = infoCF as? [String: Any] else {
            return .unknown
        }
        if let certs = info[kSecCodeInfoCertificates as String] as? [SecCertificate],
           let leaf = certs.first
        {
            var summary: CFString?
            if SecCertificateCopyCommonName(leaf, &summary) == errSecSuccess,
               let cn = summary as String?, !cn.isEmpty
            {
                return .signed(authority: cn)
            }
            return .signed(authority: "Signed")
        }
        if let flags = info[kSecCodeInfoFlags as String] as? UInt32,
           (flags & SecCodeSignatureFlags.adhoc.rawValue) != 0
        {
            return .adHoc
        }
        return .unknown
    }

    public func snapshot() async -> PermissionSnapshot {
        let notificationsGranted = await NotificationCenterClient.shared.authorizationGranted()
        let screenRecordingGranted = CGPreflightScreenCaptureAccess()
        let accessibilityGranted = AXIsProcessTrusted()
        let launchAtLoginEnabled = SMAppService.mainApp.status == .enabled
        let screenState = Self.evaluateScreenRecordingState(
            preflightGranted: screenRecordingGranted,
            openedSettingsInSession: didOpenScreenRecordingSettings,
            lastCaptureFailure: lastScreenCaptureFailure
        )
        return PermissionSnapshot(
            notificationsGranted: notificationsGranted,
            screenRecordingGranted: screenRecordingGranted && screenState == .granted,
            accessibilityGranted: accessibilityGranted,
            launchAtLoginEnabled: launchAtLoginEnabled,
            screenRecordingState: screenState,
            signingStatus: Self.currentCodeSigningStatus()
        )
    }

    public func recordScreenCaptureFailure(_ failure: ScreenCaptureFailure) {
        lastScreenCaptureFailure = failure
        if onboarding != nil {
            onboarding?.refresh()
        }
    }

    public func clearScreenCaptureFailure() {
        lastScreenCaptureFailure = nil
    }

    public func markScreenRecordingSettingsOpened() {
        didOpenScreenRecordingSettings = true
    }

    public func openOnboarding() {
        if onboarding == nil {
            onboarding = OnboardingWindowController(permissionCenter: self)
        }
        onboarding?.show()
    }

    public func relaunchApplication() {
        let bundlePath = Bundle.main.bundleURL.path
        let pid = ProcessInfo.processInfo.processIdentifier
        let command = Self.relaunchShellCommand(bundlePath: bundlePath, pid: pid)
        relaunchExecutor(command)
        terminateExecutor()
    }

    /// Clears stale ad-hoc cdhash entries for MalexOS via Apple's documented `tccutil reset`
    /// so the user's next System Settings toggle binds cleanly to the current signing requirement.
    @discardableResult
    public func resetStalePermissions() -> Bool {
        let bundleId = Bundle.main.bundleIdentifier ?? "app.malexos.desktop"
        let services = ["ScreenCapture", "Accessibility", "AppleEvents"]
        var allSucceeded = true
        for service in services {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/tccutil")
            proc.arguments = ["reset", service, bundleId]
            proc.standardOutput = Pipe()
            proc.standardError = Pipe()
            do {
                try proc.run()
                proc.waitUntilExit()
                if proc.terminationStatus != 0 {
                    allSucceeded = false
                }
            } catch {
                allSucceeded = false
            }
        }
        didOpenScreenRecordingSettings = false
        lastScreenCaptureFailure = nil
        onboarding?.refresh()
        return allSucceeded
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
            didOpenScreenRecordingSettings = true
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

    private static func spawnDetachedRelaunch(command: String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", command]
        process.standardInput = nil
        process.standardOutput = nil
        process.standardError = nil
        try? process.run()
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
