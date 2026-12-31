import Foundation
import UserNotifications

/// Safe wrapper around `UNUserNotificationCenter`.
/// Unbundled CLI / `swift test` processes have a nil bundle identifier and must never touch the real center.
public final class NotificationCenterClient: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    public static let shared = NotificationCenterClient()

    @MainActor public weak var actionHandler: NotificationActionHandling?

    public override init() {
        super.init()
    }

    public var isAvailable: Bool {
        Bundle.main.bundleIdentifier != nil
    }

    public func registerActionCategories() {
        guard isAvailable else { return }
        let startFocus = UNNotificationAction(
            identifier: NotificationActionID.startFocus,
            title: "Start Focus",
            options: [.foreground]
        )
        let resumeFocus = UNNotificationAction(
            identifier: NotificationActionID.resumeFocus,
            title: "Resume Focus",
            options: [.foreground]
        )
        let zoneNudge = UNNotificationCategory(
            identifier: NotificationActionID.categoryZoneNudge,
            actions: [startFocus],
            intentIdentifiers: [],
            options: []
        )
        let lockResume = UNNotificationCategory(
            identifier: NotificationActionID.categoryLockResume,
            actions: [resumeFocus],
            intentIdentifiers: [],
            options: []
        )
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories([zoneNudge, lockResume])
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

    public func post(
        title: String,
        body: String,
        identifier: String = UUID().uuidString,
        categoryIdentifier: String? = nil
    ) {
        guard isAvailable else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = nil
        if let categoryIdentifier, !categoryIdentifier.isEmpty {
            content.categoryIdentifier = categoryIdentifier
        }
        let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list])
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let resolved = Self.resolvedActionIdentifier(
            actionIdentifier: response.actionIdentifier,
            categoryIdentifier: response.notification.request.content.categoryIdentifier
        )
        Task { @MainActor in
            self.actionHandler?.handleNotificationAction(resolved)
        }
        completionHandler()
    }

    nonisolated public static func resolvedActionIdentifier(
        actionIdentifier: String,
        categoryIdentifier: String
    ) -> String {
        guard actionIdentifier == UNNotificationDefaultActionIdentifier else {
            return actionIdentifier
        }
        switch categoryIdentifier {
        case NotificationActionID.categoryLockResume:
            return NotificationActionID.resumeFocus
        case NotificationActionID.categoryZoneNudge:
            return NotificationActionID.startFocus
        default:
            return actionIdentifier
        }
    }
}
