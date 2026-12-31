import AppKit
import CoreGraphics
import Foundation

@MainActor
public final class PresentationGuard: PresentationGuarding {
    private let isLockedProvider: () -> Bool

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
    }

    public func snapshot(isCall: Bool) -> PresentationSnapshot {
        let locked = isLockedProvider()
        let frontmostCoversScreen = frontmostLayerZeroWindowCoversMainScreen()
        let frontmostBundleID = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        let sharingAgentRunning = isScreenShareAgentRunning()
        let callAppSharing = frontmostCoversScreen
            && frontmostBundleID.map { Self.callShareBundleIDs.contains($0) } == true

        return PresentationSnapshot(
            isFullscreen: frontmostCoversScreen,
            isScreenSharing: sharingAgentRunning || callAppSharing,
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

    private func isScreenShareAgentRunning() -> Bool {
        for app in NSWorkspace.shared.runningApplications {
            guard let bundleID = app.bundleIdentifier else { continue }
            if Self.screenShareAgentBundleIDs.contains(bundleID) {
                return true
            }
        }
        return false
    }

    private func frontmostLayerZeroWindowCoversMainScreen() -> Bool {
        guard let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier else {
            return false
        }
        let screenBounds = CGDisplayBounds(CGMainDisplayID())
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let info = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return false
        }
        for entry in info {
            let ownerPID = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
                ?? (entry[kCGWindowOwnerPID as String] as? pid_t)
            guard ownerPID == pid else { continue }
            let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue
                ?? (entry[kCGWindowLayer as String] as? Int)
                ?? 0
            guard layer == 0 else { continue }
            guard let windowBounds = Self.windowBounds(from: entry) else { continue }
            if Self.windowCoversScreen(windowBounds: windowBounds, screenBounds: screenBounds) {
                return true
            }
        }
        return false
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
