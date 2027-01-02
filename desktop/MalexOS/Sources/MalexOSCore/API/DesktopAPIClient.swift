import Foundation
import os

public protocol DesktopCredentialStoring: AnyObject {
    func save(_ credentials: DesktopSessionCredentials) throws
    func load() -> DesktopSessionCredentials?
    func clear()
    func hasCredentials() -> Bool
}

extension KeychainStore: DesktopCredentialStoring {}

public final class DesktopAPIClient: DesktopAPIClienting, @unchecked Sendable {
    public static let defaultTimeout: TimeInterval = 15
    public static let whoopSyncTimeout: TimeInterval = 120
    public static let desktopVersion = "1.0.0"
    public static let expiryLeeway: TimeInterval = 60
    public static let transientRenewalAttempts = 3

    private let baseURLProvider: @Sendable () -> URL
    private let keychain: DesktopCredentialStoring
    private let session: URLSession
    private let refreshGate = TokenRefreshGate()
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()
    private let rePairLock = NSLock()
    private static let apiLogger = Logger(subsystem: "app.malexos.desktop", category: "api")
    private var storedRePairProvider: (@Sendable () async -> DesktopSessionCredentials?)?
    private var storedRePairOutcomeProvider: (@Sendable () async -> TokenRenewalOutcome)?

    /// Fetches a fresh access token from the WKWebView pair bridge without using a refresh token.
    public var rePairProvider: (@Sendable () async -> DesktopSessionCredentials?)? {
        get {
            rePairLock.lock()
            defer { rePairLock.unlock() }
            return storedRePairProvider
        }
        set {
            rePairLock.lock()
            storedRePairProvider = newValue
            rePairLock.unlock()
        }
    }

    public var rePairOutcomeProvider: (@Sendable () async -> TokenRenewalOutcome)? {
        get {
            rePairLock.lock()
            defer { rePairLock.unlock() }
            return storedRePairOutcomeProvider
        }
        set {
            rePairLock.lock()
            storedRePairOutcomeProvider = newValue
            rePairLock.unlock()
        }
    }

    public init(
        baseURLProvider: @escaping @Sendable () -> URL,
        keychain: KeychainStore = .shared,
        rePairProvider: (@Sendable () async -> DesktopSessionCredentials?)? = nil
    ) {
        self.baseURLProvider = baseURLProvider
        self.keychain = keychain
        self.storedRePairProvider = rePairProvider
        self.session = Self.makeSession()
    }

    public init(
        baseURLProvider: @escaping @Sendable () -> URL,
        credentialStore: DesktopCredentialStoring,
        session: URLSession,
        rePairProvider: (@Sendable () async -> DesktopSessionCredentials?)? = nil,
        rePairOutcomeProvider: (@Sendable () async -> TokenRenewalOutcome)? = nil
    ) {
        self.baseURLProvider = baseURLProvider
        self.keychain = credentialStore
        self.storedRePairProvider = rePairProvider
        self.storedRePairOutcomeProvider = rePairOutcomeProvider
        self.session = session
    }

    public func hasCredentials() -> Bool {
        keychain.load() != nil
    }

    private static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = Self.defaultTimeout
        configuration.timeoutIntervalForResource = Self.whoopSyncTimeout
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        return URLSession(configuration: configuration)
    }

    public func fetchStatus() async throws -> DesktopStatus {
        try await send(method: "GET", path: "/api/desktop/status")
    }

    public func postTelemetry(_ body: TelemetryRequest) async throws -> TelemetryResponse {
        try await send(method: "POST", path: "/api/desktop/telemetry", body: body)
    }

    public func postQuickAction(_ body: QuickActionRequest) async throws -> QuickActionResponse {
        var extraHeaders: [String: String] = [:]
        if let key = (body.idempotencyKey ?? body.id)?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty {
            extraHeaders["Idempotency-Key"] = String(key.prefix(128))
        }
        return try await send(method: "POST", path: "/api/desktop/quick-action", body: body, extraHeaders: extraHeaders)
    }

    public func postWhoopSync() async throws -> Bool {
        struct SyncBody: Encodable { let mode: String }
        struct SyncResponse: Decodable { let ok: Bool? }
        let response: SyncResponse = try await send(
            method: "POST",
            path: "/api/desktop/sync-whoop",
            body: SyncBody(mode: "incremental"),
            timeout: Self.whoopSyncTimeout
        )
        return response.ok ?? true
    }

    public func fetchDayMarkdown(dayDate: String) async throws -> DayMarkdownResponse {
        try await send(
            method: "GET",
            path: "/api/desktop/day-markdown",
            queryItems: [URLQueryItem(name: "date", value: dayDate)]
        )
    }

    public func search(query: String, limit: Int) async throws -> DesktopSearchResponse {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let clamped = min(20, max(1, limit))
        return try await send(
            method: "GET",
            path: "/api/desktop/search",
            queryItems: [
                URLQueryItem(name: "q", value: trimmed),
                URLQueryItem(name: "limit", value: String(clamped))
            ]
        )
    }

    public func startSleepSanctuary(_ body: SleepSanctuaryStartRequest) async throws -> SleepSanctuaryResponseDTO {
        try await send(method: "POST", path: "/api/sleep/sanctuary", body: body)
    }

    public func completeSleepSanctuary(_ body: SleepSanctuaryCompleteRequest) async throws -> SleepSanctuaryResponseDTO {
        try await send(method: "PATCH", path: "/api/sleep/sanctuary", body: body)
    }

    public func fetchMalexMathSummary() async throws -> MalexMathSummaryDTO {
        try await send(method: "GET", path: "/api/integrations/malex-math")
    }

    public func uploadSnap(_ body: DesktopSnapUploadRequest) async throws -> DesktopSnapUploadResponse {
        try await send(method: "POST", path: "/api/desktop/snaps", body: body, timeout: 45)
    }

    public func deleteRemoteSnap(id: String) async throws {
        let normalized = id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return }
        struct DeleteAck: Decodable { let ok: Bool? }
        let _: DeleteAck = try await send(method: "DELETE", path: "/api/desktop/snaps/\(normalized)")
    }

    public func setSimpleMode(_ enabled: Bool) async throws {
        struct ProfileSimpleModePatch: Encodable { let simple_mode: Bool }
        struct ProfilePatchAck: Decodable {}
        let _: ProfilePatchAck = try await send(
            method: "PATCH",
            path: "/api/profile",
            body: ProfileSimpleModePatch(simple_mode: enabled)
        )
    }

    private func send<Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem] = [],
        timeout: TimeInterval = DesktopAPIClient.defaultTimeout
    ) async throws -> Response {
        try await send(method: method, path: path, queryItems: queryItems, body: Optional<EmptyBody>.none, timeout: timeout)
    }

    private func send<Body: Encodable, Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem] = [],
        body: Body?,
        timeout: TimeInterval = DesktopAPIClient.defaultTimeout,
        extraHeaders: [String: String] = [:]
    ) async throws -> Response {
        guard var credentials = keychain.load() else {
            throw DesktopAPIError.notAuthenticated
        }

        if isExpiringSoon(credentials) {
            credentials = try await renewSession(using: credentials)
        }

        let first = try await perform(method: method, path: path, queryItems: queryItems, body: body, timeout: timeout, credentials: credentials, extraHeaders: extraHeaders)
        if first.status != 401 {
            return try decode(Response.self, data: first.data, status: first.status)
        }

        let refreshed: DesktopSessionCredentials
        do {
            refreshed = try await renewSession(using: credentials)
        } catch let error as DesktopAPIError {
            if case .unauthorized = error {
                keychain.clear()
            }
            throw error
        } catch {
            throw DesktopAPIError.network(error.localizedDescription)
        }

        let retry = try await perform(method: method, path: path, queryItems: queryItems, body: body, timeout: timeout, credentials: refreshed, extraHeaders: extraHeaders)
        if retry.status == 401 {
            keychain.clear()
            throw DesktopAPIError.unauthorized
        }
        return try decode(Response.self, data: retry.data, status: retry.status)
    }

    private func perform<Body: Encodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem],
        body: Body?,
        timeout: TimeInterval,
        credentials: DesktopSessionCredentials,
        extraHeaders: [String: String] = [:]
    ) async throws -> (data: Data, status: Int) {
        var request = try makeRequest(method: method, path: path, queryItems: queryItems, timeout: timeout, credentials: credentials)
        for (header, value) in extraHeaders {
            request.setValue(value, forHTTPHeaderField: header)
        }
        if let body {
            do {
                request.httpBody = try encoder.encode(body)
            } catch {
                throw DesktopAPIError.decoding("Could not encode request body.")
            }
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw DesktopAPIError.network(error.localizedDescription)
        }

        guard let http = response as? HTTPURLResponse else {
            throw DesktopAPIError.network("Invalid server response.")
        }
        return (data, http.statusCode)
    }

    private func isExpiringSoon(_ credentials: DesktopSessionCredentials) -> Bool {
        guard let expiresAt = credentials.expiresAt else { return false }
        return expiresAt - Date().timeIntervalSince1970 <= Self.expiryLeeway
    }

    private func renewSession(using current: DesktopSessionCredentials) async throws -> DesktopSessionCredentials {
        try await refreshGate.refresh { [self] in
            try await self.renewCredentials(using: current)
        }
    }

    private func renewCredentials(using current: DesktopSessionCredentials) async throws -> DesktopSessionCredentials {
        if let latest = keychain.load(), latest.accessToken != current.accessToken, !latest.accessToken.isEmpty {
            return latest
        }

        if rePairOutcomeProvider != nil || rePairProvider != nil {
            return try await renewViaWebPair(using: current)
        }

        guard let refreshToken = current.refreshToken, !refreshToken.isEmpty else {
            keychain.clear()
            throw DesktopAPIError.unauthorized
        }

        return try await refreshCredentials(using: current, refreshToken: refreshToken)
    }

    private func renewViaWebPair(using current: DesktopSessionCredentials) async throws -> DesktopSessionCredentials {
        var lastTransient = "Token renewal failed."
        for attempt in 0..<Self.transientRenewalAttempts {
            let outcome = await resolveRenewalOutcome()
            switch outcome {
            case .renewed(let fresh) where !fresh.accessToken.isEmpty:
                let persisted = DesktopSessionCredentials(
                    deviceId: fresh.deviceId.isEmpty ? current.deviceId : fresh.deviceId,
                    label: fresh.label.isEmpty ? current.label : fresh.label,
                    accessToken: fresh.accessToken,
                    refreshToken: nil,
                    expiresAt: fresh.expiresAt
                )
                do {
                    try keychain.save(persisted)
                } catch {
                    throw DesktopAPIError.network("Could not persist re-paired session.")
                }
                return persisted
            case .renewed:
                lastTransient = "Pair bridge returned an empty access token."
            case .signedOut:
                keychain.clear()
                throw DesktopAPIError.unauthorized
            case .transientFailure(let message):
                lastTransient = message
            }
            if attempt + 1 < Self.transientRenewalAttempts {
                let delay = UInt64((attempt + 1) * 400_000_000)
                try? await Task.sleep(nanoseconds: delay)
            }
        }
        throw DesktopAPIError.network(lastTransient)
    }

    private func resolveRenewalOutcome() async -> TokenRenewalOutcome {
        if let outcomeProvider = rePairOutcomeProvider {
            return await outcomeProvider()
        }
        if let provider = rePairProvider {
            if let fresh = await provider(), !fresh.accessToken.isEmpty {
                return .renewed(fresh)
            }
            return .transientFailure("Pair bridge did not return credentials.")
        }
        return .transientFailure("No pair bridge is attached.")
    }

    private func refreshCredentials(using current: DesktopSessionCredentials, refreshToken: String) async throws -> DesktopSessionCredentials {
        struct RefreshBody: Encodable {
            let refreshToken: String
            let deviceId: String
        }
        struct RefreshEnvelope: Decodable {
            struct Session: Decodable {
                let accessToken: String
                let refreshToken: String?
                let expiresAt: TimeInterval?
            }
            let ok: Bool?
            let session: Session
        }

        let deviceId = current.deviceId
        var request = try makeRequest(
            method: "POST",
            path: "/api/desktop/refresh",
            queryItems: [],
            timeout: Self.defaultTimeout,
            credentials: current
        )
        do {
            request.httpBody = try encoder.encode(RefreshBody(refreshToken: refreshToken, deviceId: deviceId))
        } catch {
            throw DesktopAPIError.decoding("Could not encode refresh body.")
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw DesktopAPIError.network(error.localizedDescription)
        }

        guard let http = response as? HTTPURLResponse else {
            throw DesktopAPIError.network("Invalid refresh response.")
        }

        if http.statusCode == 401 {
            keychain.clear()
            throw DesktopAPIError.unauthorized
        }
        if http.statusCode == 403 {
            keychain.clear()
            throw DesktopAPIError.unauthorized
        }
        guard (200..<300).contains(http.statusCode) else {
            throw Self.mapHTTPError(status: http.statusCode, data: data)
        }

        let envelope: RefreshEnvelope
        do {
            envelope = try decoder.decode(RefreshEnvelope.self, from: data)
        } catch {
            throw DesktopAPIError.decoding("Could not parse refresh response.")
        }

        let updated = DesktopSessionCredentials(
            deviceId: deviceId,
            label: current.label,
            accessToken: envelope.session.accessToken,
            refreshToken: envelope.session.refreshToken,
            expiresAt: envelope.session.expiresAt
        )
        do {
            try keychain.save(updated)
        } catch {
            throw DesktopAPIError.network("Could not persist refreshed session.")
        }
        return updated
    }

    private func makeRequest(
        method: String,
        path: String,
        queryItems: [URLQueryItem],
        timeout: TimeInterval,
        credentials: DesktopSessionCredentials
    ) throws -> URLRequest {
        let base = baseURLProvider()
        guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            throw DesktopAPIError.network("Invalid base URL.")
        }
        let normalizedPath = path.hasPrefix("/") ? path : "/\(path)"
        components.path = normalizedPath
        components.queryItems = queryItems.isEmpty ? nil : queryItems
        guard let url = components.url else {
            throw DesktopAPIError.network("Could not build request URL.")
        }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("Bearer \(credentials.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.setValue(Self.desktopVersion, forHTTPHeaderField: "X-Malex-Desktop-Version")
        request.setValue(credentials.deviceId, forHTTPHeaderField: "X-Malex-Device-Id")
        return request
    }

    /// Formats a `DecodingError` coding path for UI and logs, without including payload contents.
    public nonisolated static func describeDecodingError(_ error: Error) -> String {
        let path = decodingErrorPath(error)
        if path.isEmpty {
            return "Could not parse server response."
        }
        return "Could not parse server response (\(path))."
    }

    private nonisolated static func decodingErrorPath(_ error: Error) -> String {
        let context: DecodingError.Context
        switch error {
        case let DecodingError.typeMismatch(_, ctx),
             let DecodingError.valueNotFound(_, ctx),
             let DecodingError.keyNotFound(_, ctx),
             let DecodingError.dataCorrupted(ctx):
            context = ctx
        default:
            return ""
        }
        return context.codingPath.map { key in
            if let index = key.intValue {
                return String(index)
            }
            return key.stringValue
        }.joined(separator: ".")
    }

    private func decode<Response: Decodable>(_ type: Response.Type, data: Data, status: Int) throws -> Response {
        if (200..<300).contains(status) {
            do {
                return try decoder.decode(Response.self, from: data)
            } catch {
                let message = Self.describeDecodingError(error)
                Self.apiLogger.error("JSON decode failed: \(message, privacy: .public); \(String(describing: error), privacy: .public)")
                throw DesktopAPIError.decoding(message)
            }
        }
        throw Self.mapHTTPError(status: status, data: data)
    }

    /// Maps HTTP failures. HTTP 409 is `.syncInProgress` only for WHOOP `sync_in_progress`.
    nonisolated public static func mapHTTPError(status: Int, data: Data) -> DesktopAPIError {
        let message = errorMessage(from: data)
        let code = errorCode(from: data)
        switch status {
        case 400:
            return .badRequest(message ?? "Bad request.")
        case 401, 403:
            return .unauthorized
        case 409:
            if code == "sync_in_progress" {
                return .syncInProgress
            }
            return .badRequest(message ?? "Conflict.")
        case 429:
            return .rateLimited
        default:
            if code == "sync_in_progress" { return .syncInProgress }
            if code == "rate_limited" { return .rateLimited }
            return .serverError(status, message ?? "Request failed.")
        }
    }

    private nonisolated static func errorMessage(from data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return object["error"] as? String
    }

    private nonisolated static func errorCode(from data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return object["code"] as? String
    }
}

private struct EmptyBody: Encodable {}

private actor TokenRefreshGate {
    private var inFlight: Task<DesktopSessionCredentials, Error>?

    func refresh(_ work: @escaping @Sendable () async throws -> DesktopSessionCredentials) async throws -> DesktopSessionCredentials {
        if let inFlight {
            return try await inFlight.value
        }
        let task = Task {
            try await work()
        }
        inFlight = task
        do {
            let credentials = try await task.value
            inFlight = nil
            return credentials
        } catch {
            inFlight = nil
            throw error
        }
    }
}
