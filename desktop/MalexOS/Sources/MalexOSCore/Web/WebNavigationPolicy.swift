import Foundation

public enum WebNavigationDisposition: String, Equatable, Sendable {
    case allowInApp
    case openExternally
    case ignore
}

public struct WebNavigationPolicy: Equatable, Sendable {
    public var appHost: String

    public init(appHost: String) {
        self.appHost = appHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    public init(baseURL: URL) {
        self.init(appHost: baseURL.host ?? "")
    }

    public func disposition(for url: URL) -> WebNavigationDisposition {
        let scheme = (url.scheme ?? "").lowercased()

        if scheme == "about" {
            return .allowInApp
        }

        if scheme == "mailto" || scheme == "shortcuts" {
            return .openExternally
        }

        guard scheme == "http" || scheme == "https" else {
            return scheme.isEmpty ? .ignore : .openExternally
        }

        guard let host = url.host?.lowercased(), !host.isEmpty else {
            return .ignore
        }

        if isConfiguredAppHost(host) || Self.isWhoopHost(host) {
            return .allowInApp
        }

        return .openExternally
    }

    public func isConfiguredAppHost(_ host: String) -> Bool {
        let candidate = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !appHost.isEmpty, !candidate.isEmpty else { return false }
        return candidate == appHost
    }

    public func isConfiguredAppURL(_ url: URL?) -> Bool {
        guard let host = url?.host else { return false }
        return isConfiguredAppHost(host)
    }

    public static func isWhoopHost(_ host: String) -> Bool {
        let candidate = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return candidate == "whoop.com" || candidate.hasSuffix(".whoop.com")
    }
}
