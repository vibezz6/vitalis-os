import Foundation
import MalexOSCore

enum PrivacyBlacklistTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("redacts 1Password by app name") {
            try t.expect(PrivacyBlacklist.isRedacted(appName: "1Password"))
            try t.expect(PrivacyBlacklist.isRedacted(appName: "1Password 7", bundleId: "com.1password.1password"))
        }

        t.test("redacts Keychain Access") {
            try t.expect(PrivacyBlacklist.isRedacted(appName: "Keychain Access", bundleId: "com.apple.keychainaccess"))
        }

        t.test("redacts Bitwarden") {
            try t.expect(PrivacyBlacklist.isRedacted(appName: "Bitwarden", bundleId: "com.bitwarden.desktop"))
        }

        t.test("redacts Chase banking domain and keyword") {
            try t.expect(PrivacyBlacklist.isRedacted(domain: "https://secure.chase.com/web/auth/dashboard"))
            try t.expect(PrivacyBlacklist.isRedacted(appName: "Chase", domain: "chase.com"))
            try t.expect(PrivacyBlacklist.isRedacted(windowTitle: "Online Banking"))
        }

        t.test("redacts Incognito and Private windows") {
            try t.expect(PrivacyBlacklist.isRedacted(windowTitle: "GitHub - Incognito"))
            try t.expect(PrivacyBlacklist.isRedacted(windowTitle: "Private Browsing"))
            try t.expect(PrivacyBlacklist.isRedacted(windowTitle: "Private Window"))
            try t.expect(PrivacyBlacklist.isRedacted(windowTitle: "InPrivate"))
        }

        t.test("allows GitHub and Cursor") {
            try t.expect(!PrivacyBlacklist.isRedacted(appName: "Cursor", bundleId: "com.todesktop.230313mzl4w4u92"))
            try t.expect(!PrivacyBlacklist.isRedacted(appName: "Google Chrome", domain: "github.com"))
            try t.expect(!PrivacyBlacklist.isRedacted(appName: "Safari", windowTitle: "vitalis-os", domain: "https://github.com/org/repo"))
        }

        t.test("sanitizeDomain strips scheme, www, path, query, and port") {
            try t.expectEqual(
                PrivacyBlacklist.sanitizeDomain("https://www.github.com/org/repo?x=1"),
                "github.com"
            )
            try t.expectEqual(
                PrivacyBlacklist.sanitizeDomain("https://github.com:443/org/repo"),
                "github.com"
            )
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain("WWW.GitHub.COM"), "github.com")
        }

        t.test("sanitizeDomain rejects file URLs and invalid strings") {
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain("file:///Users/me/secret.txt"), nil)
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain("file://localhost/tmp/a"), nil)
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain("not a url"), nil)
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain(""), nil)
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain(nil), nil)
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain("http://localhost:3000"), nil)
            try t.expectEqual(PrivacyBlacklist.sanitizeDomain("http://127.0.0.1:3000"), nil)
        }

        t.test("private/incognito browser read returns nil Spotlight Link context") {
            let incognito = BrowserDomainReader.contextFromBrowserScriptOutput(
                "https://mail.google.com/mail/u/0/#inbox\nInbox — Google Mail\nincognito"
            )
            try t.expect(incognito.isPrivate)
            try t.expect(incognito.windowTitle == nil, "private title must not leak")
            try t.expect(incognito.rawURL == nil, "private URL must not leak")
            try t.expect(incognito.domain == nil, "private domain must not leak")
            let incognitoLink = BrowserDomainReader.spotlightLinkContext(from: incognito)
            try t.expect(incognitoLink.title == nil && incognitoLink.url == nil)

            let safariPrivate = BrowserDomainReader.contextFromBrowserScriptOutput(
                "https://example.com/secret-notes\nSecret Notes\nPrivate Browsing"
            )
            try t.expect(safariPrivate.isPrivate)
            try t.expect(safariPrivate.windowTitle == nil)
            try t.expect(safariPrivate.rawURL == nil)
            try t.expect(safariPrivate.domain == nil)
            let safariLink = BrowserDomainReader.spotlightLinkContext(from: safariPrivate)
            try t.expect(safariLink.title == nil && safariLink.url == nil)

            let constructedPrivate = BrowserTelemetryContext(
                domain: "secret.example",
                isPrivate: true,
                windowTitle: "Secret Tab — Incognito",
                rawURL: "https://secret.example/private"
            )
            let constructedLink = BrowserDomainReader.spotlightLinkContext(from: constructedPrivate)
            try t.expect(constructedLink.title == nil && constructedLink.url == nil)
        }

        t.test("blacklisted browser domain never autofills Spotlight Link") {
            let chase = BrowserDomainReader.contextFromBrowserScriptOutput(
                "https://secure.chase.com/web/auth/dashboard\nChase Online Banking\nnormal"
            )
            try t.expect(chase.isPrivate)
            try t.expect(chase.windowTitle == nil)
            try t.expect(chase.rawURL == nil)
            try t.expect(chase.domain == nil)
            let link = BrowserDomainReader.spotlightLinkContext(from: chase)
            try t.expect(link.title == nil && link.url == nil)
        }

        t.test("normal browser read keeps Spotlight Link title and URL") {
            let github = BrowserDomainReader.contextFromBrowserScriptOutput(
                "https://github.com/org/repo\nvitalis-os\nnormal"
            )
            try t.expect(!github.isPrivate)
            try t.expectEqual(github.windowTitle, "vitalis-os")
            try t.expectEqual(github.rawURL, "https://github.com/org/repo")
            try t.expectEqual(github.domain, "github.com")
            let link = BrowserDomainReader.spotlightLinkContext(from: github)
            try t.expectEqual(link.title, "vitalis-os")
            try t.expectEqual(link.url, "https://github.com/org/repo")
        }
    }
}
