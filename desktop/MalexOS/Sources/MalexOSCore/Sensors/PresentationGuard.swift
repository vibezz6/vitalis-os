import AppKit
import CoreGraphics
import Foundation

@MainActor
public final class PresentationGuard: PresentationGuarding {
    private let isLockedProvider: () -> Bool
    private var screenShareAgentRunning = false
    private var workspaceObservers: [NSObjectProtocol] = []

    private static let screenShareAgentBundleIDs: Set<String> = [
        "com.apple.screensharing.agent",
        "com.apple.ScreenSharing",
        "com.apple.replayd"
    ]

    private static let callShareBundleIDs: Set<String> = [
        "us.zoom.xos",
        "com.microsoft.teams2",
        "com.tinyspeck.slackmacgap"
    ]

    public init(isLockedProvider: @escaping () -> Bool = { false }) {
        self.isLockedProvider = isLockedProvider
        refreshScreenShareAgentCache()
        startWorkspaceObservers()
    }

    deinit {
        let center = NSWorkspace.shared.notificationCenter
        for observer in workspaceObservers {
            center.removeObserver(observer)
        }
    }

    public func snapshot(isCall: Bool) -> PresentationSnapshot {
        snapshot(
            isCall: isCall,
            frontmostCoversScreen: frontmostLayerZeroWindowCoversMainScreen(),
            frontmostBundleID: NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        )
    }

    public func snapshot(
        isCall: Bool,
        frontmostCoversScreen: Bool,
        frontmostBundleID: String?
    ) -> PresentationSnapshot {
        let locked = isLockedProvider()
        let callAppSharing = frontmostCoversScreen
            && frontmostBundleID.map { Self.callShareBundleIDs.contains($0) } == true

        return PresentationSnapshot(
            isFullscreen: frontmostCoversScreen,
            isScreenSharing: screenShareAgentRunning || callAppSharing,
            isCall: isCall,
            isScreenLocked: locked
        )
    }

    /// True when `windowBounds` covers `screenBounds` within `tolerance` points on every edge.
    nonisolated public static func windowCoversScreen(
        windowBounds: CGRect,
        screenBounds: CGRect,
        tolerance: CGFloat = 2
    ) -> Bool {
        guard screenBounds.width > 0, screenBounds.height > 0 else { return false }
        guard windowBounds.width > 0, windowBounds.height > 0 else { return false }
        return windowBounds.minX <= screenBounds.minX + tolerance
            && windowBounds.minY <= screenBounds.minY + tolerance
            && windowBounds.maxX >= screenBounds.maxX - tolerance
            && windowBounds.maxY >= screenBounds.maxY - tolerance
    }

    /// One `CGWindowListCopyWindowInfo` pass that yields both the front window title and fullscreen coverage.
    nonisolated public static func inspectFrontmostWindows(pid: pid_t) -> (title: String?, coversScreen: Bool) {
        guard pid > 0 else { return (nil, false) }
        let screenBounds = CGDisplayBounds(CGMainDisplayID())
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let info = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return (nil, false)
        }

        var title: String?
        var coversScreen = false
        for entry in info {
            let ownerPID = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
                ?? (entry[kCGWindowOwnerPID as String] as? pid_t)
            guard ownerPID == pid else { continue }
            let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue
                ?? (entry[kCGWindowLayer as String] as? Int)
                ?? 0
            guard layer == 0 else { continue }
            if title == nil, let name = entry[kCGWindowName as String] as? String {
                let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    title = trimmed
                }
            }
            if let windowBounds = windowBounds(from: entry),
               windowCoversScreen(windowBounds: windowBounds, screenBounds: screenBounds) {
                coversScreen = true
            }
            if title != nil && coversScreen {
                break
            }
        }
        return (title, coversScreen)
    }

    private func startWorkspaceObservers() {
        let center = NSWorkspace.shared.notificationCenter
        workspaceObservers.append(center.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            Task { @MainActor in
                self?.handleWorkspaceAppChange(notification)
            }
        })
        workspaceObservers.append(center.addObserver(
            forName: NSWorkspace.didTerminateApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            Task { @MainActor in
                self?.handleWorkspaceAppChange(notification)
            }
        })
    }

    private func handleWorkspaceAppChange(_ notification: Notification) {
        let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
        guard let bundleID = app?.bundleIdentifier, Self.screenShareAgentBundleIDs.contains(bundleID) else {
            return
        }
        refreshScreenShareAgentCache()
    }

    private func refreshScreenShareAgentCache() {
        for app in NSWorkspace.shared.runningApplications {
            guard let bundleID = app.bundleIdentifier else { continue }
            if Self.screenShareAgentBundleIDs.contains(bundleID) {
                screenShareAgentRunning = true
                return
            }
        }
        screenShareAgentRunning = false
    }

    private func frontmostLayerZeroWindowCoversMainScreen() -> Bool {
        guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else {
            return false
        }
        return Self.inspectFrontmostWindows(pid: pid).coversScreen
    }

    nonisolated private static func windowBounds(from entry: [String: Any]) -> CGRect? {
        guard let raw = entry[kCGWindowBounds as String] else { return nil }
        if let dictionary = raw as? NSDictionary {
            return CGRect(dictionaryRepresentation: dictionary)
        }
        if let dictionary = raw as? [String: Any] {
            return CGRect(dictionaryRepresentation: dictionary as CFDictionary)
        }
        return nil
    }
}
