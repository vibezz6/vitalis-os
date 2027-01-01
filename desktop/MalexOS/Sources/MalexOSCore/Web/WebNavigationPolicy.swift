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

        if isConfiguredAppHost(host) || isSiblingProductionHost(host) || Self.isWhoopHost(host) {
            return .allowInApp
        }

        return .openExternally
    }

    public func isConfiguredAppHost(_ host: String) -> Bool {
        let candidate = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !appHost.isEmpty, !candidate.isEmpty else { return false }
        return candidate == appHost
    }

    /// Production aliases share WHOOP OAuth cookies. Keep sibling hosts inside WKWebView.
    public func isSiblingProductionHost(_ host: String) -> Bool {
        let candidate = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard Self.productionSiblingHosts.contains(appHost) else { return false }
        return Self.productionSiblingHosts.contains(candidate)
    }

    public static let productionSiblingHosts: Set<String> = [
        "malex-os.vercel.app",
        "vitalis-hud.vercel.app"
    ]

    public func isConfiguredAppURL(_ url: URL?) -> Bool {
        guard let host = url?.host else { return false }
        return isConfiguredAppHost(host)
    }

    /// Configured host plus production sibling aliases when the base host is a production sibling.
    public func trustedAppHosts() -> Set<String> {
        var hosts: Set<String> = []
        if !appHost.isEmpty {
            hosts.insert(appHost)
        }
        if Self.productionSiblingHosts.contains(appHost) {
            hosts.formUnion(Self.productionSiblingHosts)
        }
        return hosts
    }

    public func isTrustedAppURL(_ url: URL?) -> Bool {
        guard let host = url?.host?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
              !host.isEmpty else {
            return false
        }
        return trustedAppHosts().contains(host)
    }

    public static func isWhoopHost(_ host: String) -> Bool {
        let candidate = host.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return candidate == "whoop.com" || candidate.hasSuffix(".whoop.com")
    }
}
