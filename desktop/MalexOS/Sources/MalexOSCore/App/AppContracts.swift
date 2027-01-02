import Foundation

/// Short-lived `.userInitiatedAllowingIdleSystemSleep` tokens so App Nap can
/// coalesce idle timers while telemetry, status, OCR, pairing, and auth-wake run.
public enum ActivityScope {
    private static let lock = NSLock()
    private static var tokens: [UUID: NSObjectProtocol] = [:]

    public static var isElevated: Bool {
        lock.lock()
        defer { lock.unlock() }
        return !tokens.isEmpty
    }

    @discardableResult
    public static func begin(reason: String) -> UUID {
        let token = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiatedAllowingIdleSystemSleep],
            reason: reason
        )
        let id = UUID()
        lock.lock()
        tokens[id] = token
        lock.unlock()
        return id
    }

    public static func end(_ id: UUID) {
        lock.lock()
        let token = tokens.removeValue(forKey: id)
        lock.unlock()
        if let token {
            ProcessInfo.processInfo.endActivity(token)
        }
    }

    public static func withUserInitiatedActivity<T>(
        reason: String,
        _ body: () throws -> T
    ) rethrows -> T {
        let id = begin(reason: reason)
        defer { end(id) }
        return try body()
    }

    public static func withUserInitiatedActivity<T>(
        reason: String,
        _ body: () async throws -> T
    ) async rethrows -> T {
        let id = begin(reason: reason)
        defer { end(id) }
        return try await body()
    }
}

public enum WebShellLifecycleState: String, Sendable, Equatable {
    case liveVisible
    case liveHidden
    case hibernated
    case authWake
    case tearingDown
}

public enum TokenRenewalOutcome: Sendable, Equatable {
    case renewed(DesktopSessionCredentials)
    case signedOut
    case transientFailure(String)
}

public extension Notification.Name {
    static let malexHibernateWindow = Notification.Name("malexos.hibernateWindow")
}

public enum DesktopAPIError: Error, LocalizedError, Equatable, Sendable {
    case notAuthenticated
    case unauthorized
    case badRequest(String)
    case syncInProgress
    case rateLimited
    case serverError(Int, String)
    case network(String)
    case decoding(String)

    public var errorDescription: String? {
        switch self {
        case .notAuthenticated: return "Sign in inside MalexOS to pair this Mac."
        case .unauthorized: return "Session expired or device revoked."
        case .badRequest(let msg): return msg
        case .syncInProgress: return "WHOOP sync already in progress."
        case .rateLimited: return "WHOOP rate limit reached; try shortly."
        case .serverError(let code, let msg): return "Server error (\(code)): \(msg)"
        case .network(let msg): return "Network error: \(msg)"
        case .decoding(let msg): return "Response parse error: \(msg)"
        }
    }
}

@MainActor
public protocol StatusPresenting: AnyObject {
    func apply(status: DesktopStatus)
    func applyOffline(lastError: String?)
    func applyTrackingPaused(_ paused: Bool)
}

@MainActor
public protocol WebShellControlling: AnyObject {
    func showMainWindow()
    func load(path: String)
    func reload()
    func triggerWebPairIfSignedIn()
    func requestFreshAccessToken() async -> DesktopSessionCredentials?
    func evaluateDesktopEvent(_ name: String, payloadJSON: String)
}

public extension WebShellControlling {
    func requestFreshAccessTokenResult() async -> TokenRenewalOutcome {
        if let credentials = await requestFreshAccessToken() {
            return .renewed(credentials)
        }
        return .transientFailure("Token renewal did not return credentials.")
    }
}

public protocol DesktopAPIClienting: Sendable {
    func hasCredentials() -> Bool
    func fetchStatus() async throws -> DesktopStatus
    func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse
    func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse
    func postWhoopSync() async throws -> Bool
    func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse
    func search(query: String, limit: Int) async throws -> DesktopSearchResponse
    func uploadSnap(_ body: DesktopSnapUploadRequest) async throws -> DesktopSnapUploadResponse
    func deleteRemoteSnap(id: String) async throws
}

public extension DesktopAPIClienting {
    func search(query: String, limit: Int) async throws -> DesktopSearchResponse {
        DesktopSearchResponse(ok: true, query: query, results: [])
    }

    func uploadSnap(_ body: DesktopSnapUploadRequest) async throws -> DesktopSnapUploadResponse {
        DesktopSnapUploadResponse(ok: true, snap: nil, error: nil)
    }

    func deleteRemoteSnap(id: String) async throws {}
}

@MainActor
public protocol TrackingControlling: AnyObject {
    var isPaused: Bool { get }
    func setPaused(_ paused: Bool)
    func flushNow()
}

@MainActor
public protocol PermissionChecking: AnyObject {
    func snapshot() async -> PermissionSnapshot
    func openOnboarding()
    func recordScreenCaptureFailure(_ failure: ScreenCaptureFailure)
    func relaunchApplication()
}

public extension PermissionChecking {
    func recordScreenCaptureFailure(_ failure: ScreenCaptureFailure) {}
    func relaunchApplication() {}
}

@MainActor
public protocol SpotlightControlling: AnyObject {
    func toggleSpotlight()
}

public enum SnapCaptureMode: Sendable {
    case window
    case region
}

@MainActor
public protocol ScreenOCRControlling: AnyObject {
    func captureAndOCR(destination: OCRDestination, targetAppPID: pid_t?)
    func captureUsingDefaultDestination(targetAppPID: pid_t?)
    func captureRegionOCR(targetAppPID: pid_t?)
    func captureSnap(mode: SnapCaptureMode, targetAppPID: pid_t?)
}

public extension ScreenOCRControlling {
    func captureAndOCR(destination: OCRDestination) {
        captureAndOCR(destination: destination, targetAppPID: nil)
    }

    func captureUsingDefaultDestination(targetAppPID: pid_t?) {
        captureSnap(mode: .window, targetAppPID: targetAppPID)
    }

    func captureRegionOCR(targetAppPID: pid_t?) {
        captureSnap(mode: .region, targetAppPID: targetAppPID)
    }

    func captureSnap(mode: SnapCaptureMode, targetAppPID: pid_t?) {
        captureAndOCR(destination: .vault, targetAppPID: targetAppPID)
    }
}

public enum OCRDestination: String, Sendable {
    case vault
    case journal
    case task
}

@MainActor
public protocol HologramControlling: AnyObject {
    var isVisible: Bool { get }
    func setVisible(_ visible: Bool)
    func update(status: DesktopStatus)
}

@MainActor
public protocol CircadianGuarding: AnyObject {
    func handleStatus(_ status: DesktopStatus)
    func handleSample(_ sample: LiveSampleSnapshot, status: DesktopStatus?)
    func handleMorningWake(status: DesktopStatus)
    func notifyFocusStarted()
    func notifyFocusStopped()
    func handlePresentation(_ snapshot: PresentationSnapshot)
    func notifyFocusNudgeAccepted()
}

public extension CircadianGuarding {
    func handlePresentation(_ snapshot: PresentationSnapshot) {}
    func notifyFocusNudgeAccepted() {}
}

@MainActor
public protocol ObsidianMirroring: AnyObject {
    func syncToday(dayDate: String)
    func pickFolder()
    var folderDisplayPath: String? { get }
}

@MainActor
public protocol ScreenLockObserving: AnyObject {
    var isLocked: Bool { get }
    func start()
    func stop()
}

@MainActor
public protocol PresentationGuarding: AnyObject {
    func snapshot(isCall: Bool) -> PresentationSnapshot
}

@MainActor
public protocol FocusLockControlling: AnyObject {
    func handleLocked(status: DesktopStatus?)
    func handleUnlocked(status: DesktopStatus?)
    func handleStatus(_ status: DesktopStatus)
}

@MainActor
public protocol HUDToastPresenting: AnyObject {
    func show(_ text: String)
}

public enum NotificationActionID {
    public static let startFocus = "malexos.action.startFocus"
    public static let resumeFocus = "malexos.action.resumeFocus"
    public static let categoryZoneNudge = "malexos.category.zoneNudge"
    public static let categoryLockResume = "malexos.category.lockResume"
    public static let openToday = "malexos.action.openToday"
    public static let lockMorningPlan = "malexos.action.lockMorningPlan"
    public static let keepMit1 = "malexos.action.keepMit1"
    public static let closeDay = "malexos.action.closeDay"
}

@MainActor
public protocol NotificationActionHandling: AnyObject {
    func handleNotificationAction(_ actionID: String)
}
