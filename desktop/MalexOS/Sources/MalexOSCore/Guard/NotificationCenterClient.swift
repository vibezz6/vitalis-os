import Foundation
import UserNotifications

public enum NotificationCategoryID {
    public static let hydrationNudge = "malexos.hydration.nudge"
    public static let morningBriefing = "malexos.morning.briefing"
    public static let morningBriefingRed = "malexos.morning.briefing.red"
    public static let windDown = "malexos.winddown"
}

public struct NotificationCategorySpec: Equatable, Sendable {
    public let identifier: String
    public let actionIdentifiers: [String]
    public let actionTitles: [String]

    public init(identifier: String, actionIdentifiers: [String], actionTitles: [String]) {
        self.identifier = identifier
        self.actionIdentifiers = actionIdentifiers
        self.actionTitles = actionTitles
    }
}

public extension NotificationActionID {
    static let hydrateBottle = "malexos.action.hydrateBottle"
    static let hydrateHalf = "malexos.action.hydrateHalf"
}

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

    /// Pure category map used by registration and Wave 20 tests. Safe when unbundled.
    public static let categorySpecs: [NotificationCategorySpec] = [
        NotificationCategorySpec(
            identifier: NotificationActionID.categoryZoneNudge,
            actionIdentifiers: [NotificationActionID.startFocus],
            actionTitles: ["Start Focus"]
        ),
        NotificationCategorySpec(
            identifier: NotificationActionID.categoryLockResume,
            actionIdentifiers: [NotificationActionID.resumeFocus],
            actionTitles: ["Resume Focus"]
        ),
        NotificationCategorySpec(
            identifier: NotificationCategoryID.hydrationNudge,
            actionIdentifiers: [NotificationActionID.hydrateBottle, NotificationActionID.hydrateHalf],
            actionTitles: ["+1 Bottle", "+½ Bottle"]
        ),
        NotificationCategorySpec(
            identifier: NotificationCategoryID.morningBriefing,
            actionIdentifiers: [NotificationActionID.openToday, NotificationActionID.lockMorningPlan],
            actionTitles: ["Open Today", "Lock Morning Plan"]
        ),
        NotificationCategorySpec(
            identifier: NotificationCategoryID.morningBriefingRed,
            actionIdentifiers: [
                NotificationActionID.openToday,
                NotificationActionID.lockMorningPlan,
                NotificationActionID.keepMit1
            ],
            actionTitles: ["Open Today", "Lock Morning Plan", "Keep MIT 1"]
        ),
        NotificationCategorySpec(
            identifier: NotificationCategoryID.windDown,
            actionIdentifiers: [NotificationActionID.closeDay],
            actionTitles: ["Close the Day"]
        )
    ]

    public func registerActionCategories() {
        guard isAvailable else { return }
        let categories: Set<UNNotificationCategory> = Set(Self.categorySpecs.map { spec in
            let actions = zip(spec.actionIdentifiers, spec.actionTitles).map { identifier, title in
                UNNotificationAction(
                    identifier: identifier,
                    title: title,
                    options: Self.actionOptions(for: identifier)
                )
            }
            return UNNotificationCategory(
                identifier: spec.identifier,
                actions: actions,
                intentIdentifiers: [],
                options: []
            )
        })
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories(categories)
    }

    private static func actionOptions(for identifier: String) -> UNNotificationActionOptions {
        switch identifier {
        case NotificationActionID.startFocus,
             NotificationActionID.resumeFocus,
             NotificationActionID.openToday,
             NotificationActionID.lockMorningPlan,
             NotificationActionID.keepMit1,
             NotificationActionID.closeDay:
            return [.foreground]
        default:
            return []
        }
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
        case NotificationCategoryID.hydrationNudge:
            return NotificationActionID.hydrateBottle
        case NotificationCategoryID.morningBriefing, NotificationCategoryID.morningBriefingRed:
            return NotificationActionID.openToday
        case NotificationCategoryID.windDown:
            return NotificationActionID.closeDay
        default:
            return actionIdentifier
        }
    }
}
