import Foundation
import UserNotifications

/// Safe wrapper around `UNUserNotificationCenter`.
/// Unbundled CLI / `swift test` processes have a nil bundle identifier and must never touch the real center.
public final class NotificationCenterClient: @unchecked Sendable {
    public static let shared = NotificationCenterClient()

    public init() {}

    public var isAvailable: Bool {
        Bundle.main.bundleIdentifier != nil
    }

    public func authorizationGranted() async -> Bool {
        guard isAvailable else { return false }
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral:
            return true
        default:
            return false
        }
    }

    @discardableResult
    public func requestAuthorization() async -> Bool {
        guard isAvailable else { return false }
        do {
            return try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        } catch {
            return false
        }
    }

    public func post(title: String, body: String, identifier: String = UUID().uuidString) {
        guard isAvailable else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = nil
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }
}
