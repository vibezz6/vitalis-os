import Foundation

public enum PrivacyBlacklist {
    private static let passwordAndSecurityKeywords: [String] = [
        "1password",
        "keychain",
        "bitwarden",
        "lastpass",
        "dashlane",
        "keepass",
        "proton pass",
        "protonpass"
    ]

    private static let privateBrowsingKeywords: [String] = [
        "private browsing",
        "incognito",
        "inprivate",
        "private window"
    ]

    private static let financeKeywords: [String] = [
        "chase.com",
        "bankofamerica",
        "wellsfargo",
        "citi.com",
        "capitalone",
        "schwab",
        "fidelity",
        "vanguard",
        "robinhood",
        "coinbase",
        "paypal.com",
        "stripe.com/dashboard",
        "banking"
    ]

    private static let hostnamePattern = try! NSRegularExpression(
        pattern: "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
    )

    public static func isRedacted(
        appName: String? = nil,
        bundleId: String? = nil,
        windowTitle: String? = nil,
        domain: String? = nil
    ) -> Bool {
        let haystacks = [appName, bundleId, windowTitle, domain]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .map { $0.lowercased() }

        guard !haystacks.isEmpty else { return false }

        let keywords = passwordAndSecurityKeywords + privateBrowsingKeywords + financeKeywords
        for haystack in haystacks {
            let collapsed = haystack.replacingOccurrences(of: " ", with: "")
            for keyword in keywords {
                if haystack.contains(keyword) {
                    return true
                }
                let collapsedKeyword = keyword.replacingOccurrences(of: " ", with: "")
                if collapsed.contains(collapsedKeyword) {
                    return true
                }
            }
        }
        return false
    }

    /// Extracts a lowercase hostname, stripping scheme, path, query, port, and a leading `www.`.
    /// Returns `nil` for invalid, local, or `file://` URLs.
    public static func sanitizeDomain(_ rawURLOrHost: String?) -> String? {
        guard let host = extractHostname(rawURLOrHost) else { return nil }
        if isLocalHostname(host) { return nil }
        if host.count > 253 { return nil }
        let range = NSRange(host.startIndex..<host.endIndex, in: host)
        guard hostnamePattern.firstMatch(in: host, options: [], range: range) != nil else {
            return nil
        }
        return host
    }

    /// Hostname used only for local classification. Local hosts are retained here and dropped by `sanitizeDomain`.
    static func hostnameForClassification(_ rawURLOrHost: String?) -> String? {
        extractHostname(rawURLOrHost)
    }

    static func extractHostname(_ rawURLOrHost: String?) -> String? {
        guard var raw = rawURLOrHost?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        if raw.rangeOfCharacter(from: .whitespacesAndNewlines) != nil {
            return nil
        }

        let lowered = raw.lowercased()
        if lowered.hasPrefix("file:") || lowered.hasPrefix("about:") || lowered.hasPrefix("chrome:")
            || lowered.hasPrefix("chrome-extension:") || lowered.hasPrefix("brave:")
            || lowered.hasPrefix("safari-resource:") || lowered.hasPrefix("webkit-fake-url:")
        {
            return nil
        }

        var host = raw
        if raw.contains("://") {
            guard let url = URL(string: raw), let parsed = url.host, !parsed.isEmpty else {
                return nil
            }
            if url.isFileURL { return nil }
            host = parsed
        } else {
            host = raw.split(separator: "/", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? raw
            host = host.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? host
            host = host.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? host
            if host.hasPrefix("[") {
                if let end = host.firstIndex(of: "]") {
                    host = String(host[host.index(after: host.startIndex)..<end])
                }
            } else if let colon = host.lastIndex(of: ":"), host[host.index(after: colon)...].allSatisfy(\.isNumber) {
                host = String(host[..<colon])
            }
        }

        host = host.lowercased()
        if host.hasSuffix(".") {
            host.removeLast()
        }
        if host.hasPrefix("www.") {
            host = String(host.dropFirst(4))
        }
        if host.isEmpty { return nil }
        raw = host
        return raw
    }

    static func isLocalHostname(_ host: String) -> Bool {
        if host == "localhost" || host.hasSuffix(".localhost") { return true }
        if host == "127.0.0.1" || host.hasPrefix("127.") { return true }
        if host == "::1" || host == "0.0.0.0" { return true }
        if host.hasSuffix(".local") { return true }
        if host.hasPrefix("10.") { return true }
        if host.hasPrefix("192.168.") { return true }
        if host.hasPrefix("169.254.") { return true }
        if let first = host.split(separator: ".").first, host.split(separator: ".").count == 4,
           let octet = Int(first), octet == 172
        {
            let parts = host.split(separator: ".")
            if parts.count == 4, let second = Int(parts[1]), (16...31).contains(second) {
                return true
            }
        }
        return false
    }
}
