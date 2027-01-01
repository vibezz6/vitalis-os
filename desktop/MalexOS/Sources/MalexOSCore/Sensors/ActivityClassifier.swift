import Foundation

public enum ActivityClassifier {
    public static func classify(
        appName: String,
        bundleId: String?,
        domain: String?,
        isCall: Bool,
        isIdle: Bool,
        isPrivate: Bool,
        customRules: [CustomCategoryRule] = []
    ) -> DesktopActivityCategory {
        if isCall { return .call }
        if isIdle { return .idle }
        if isPrivate { return .private }

        let app = appName.lowercased()
        let bundle = (bundleId ?? "").lowercased()
        let host = (domain ?? "").lowercased()

        if let custom = matchingCustomRule(customRules, app: app, host: host) {
            return custom
        }

        if isDistraction(app: app, bundle: bundle, host: host) {
            return .distraction
        }
        if isComms(app: app, bundle: bundle, host: host) {
            return .comms
        }
        if isDeepWork(app: app, bundle: bundle, host: host) {
            return .deepWork
        }
        return .shallow
    }

    private static func isDistraction(app: String, bundle: String, host: String) -> Bool {
        let domains = [
            "youtube.com", "x.com", "twitter.com", "reddit.com", "instagram.com",
            "tiktok.com", "twitch.tv", "netflix.com", "hulu.com", "espn.com", "facebook.com"
        ]
        if domainMatches(host, domains) { return true }

        let appTokens = ["steam", "epic games", "battle.net", "minecraft", "roblox", "league of legends"]
        if appTokens.contains(where: { app == $0 || app.contains($0) }) { return true }

        let bundles = [
            "com.valvesoftware.steam",
            "com.epicgames",
            "com.blizzard",
            "com.riotgames",
            "com.mojang",
            "com.roblox"
        ]
        if bundles.contains(where: { bundle.contains($0) }) { return true }
        if bundle.contains("game") && !bundle.contains("gamecontroller") { return true }
        return false
    }

    private static func isComms(app: String, bundle: String, host: String) -> Bool {
        if domainMatches(host, ["mail.google.com", "web.whatsapp.com"]) { return true }
        if host.contains("outlook") { return true }

        let exactApps: Set<String> = [
            "slack", "mail", "messages", "discord", "telegram", "whatsapp",
            "microsoft teams", "teams", "outlook", "microsoft outlook"
        ]
        if exactApps.contains(app) { return true }
        if app.contains("microsoft teams") || app.contains("whatsapp") || app.contains("telegram") {
            return true
        }

        let bundles = [
            "com.tinyspeck.slackmacgap",
            "com.apple.mail",
            "com.apple.mobilesms",
            "com.apple.ichat",
            "com.hnc.discord",
            "com.discord",
            "ru.keepcoder.telegram",
            "com.tdesktop.telegram",
            "net.whatsapp.whatsapp",
            "com.microsoft.teams",
            "com.microsoft.outlook"
        ]
        return bundles.contains(where: { bundle.contains($0) })
    }

    private static func isDeepWork(app: String, bundle: String, host: String) -> Bool {
        let deepWorkDomains = [
            // Study, Math & GED
            "malex-app.vercel.app", "khanacademy.org", "ged.com", "desmos.com",
            "wolframalpha.com", "brilliant.org", "quizlet.com", "ankiweb.net",
            "paulsonlinemathnotes.com", "math.stackexchange.com", "openstax.org",
            "coursera.org", "edx.org", "mit.edu",
            // Engineering, Docs & MalexOS
            "github.com", "vercel.com", "supabase.com",
            "malex-os.vercel.app", "vitalis-hud.vercel.app",
            "developer.apple.com", "developer.mozilla.org", "nextjs.org", "react.dev",
            "typescriptlang.org", "tailwindcss.com", "stackoverflow.com", "swift.org",
            "npmjs.com", "crates.io", "linear.app", "figma.com", "notion.so",
            // Research & AI Study Companions
            "claude.ai", "chatgpt.com", "gemini.google.com", "aistudio.google.com",
            "notebooklm.google.com", "perplexity.ai"
        ]
        if domainMatches(host, deepWorkDomains) { return true }
        if host.hasPrefix("docs.") { return true }
        if host == "localhost" || host.hasSuffix(".localhost") || host == "127.0.0.1" { return true }

        let exactApps: Set<String> = [
            "cursor", "code", "visual studio code", "xcode", "terminal", "iterm2", "iterm",
            "warp", "ghostty", "zed", "figma", "linear", "notion", "obsidian",
            "preview", "pages", "keynote", "numbers",
            "malexos", "claude", "antigravity", "opencode", "tableplus", "postman",
            "insomnia", "raycast", "bear", "craft", "things", "ia writer",
            "anki", "books", "kindle", "goodnotes", "notability", "freeform",
            "ulysses", "logseq", "sublime text", "datagrip", "docker desktop", "orbstack"
        ]
        if exactApps.contains(app) { return true }

        let bundles = [
            "com.todesktop.230313mzl4w4u92",
            "com.microsoft.vscode",
            "com.apple.dt.xcode",
            "com.apple.terminal",
            "com.googlecode.iterm2",
            "dev.warp.warp-stable",
            "com.mitchellh.ghostty",
            "dev.zed.zed",
            "com.figma.desktop",
            "com.linear",
            "notion.id",
            "md.obsidian",
            "com.apple.preview",
            "com.apple.iwork.pages",
            "com.apple.iwork.keynote",
            "com.apple.iwork.numbers",
            "com.apple.iBooksX",
            "com.apple.freeform",
            "net.ankiweb.dtop",
            "com.amazon.Lassen"
        ]
        return bundles.contains(where: { bundle.contains($0) })
    }

    private static func matchingCustomRule(
        _ rules: [CustomCategoryRule],
        app: String,
        host: String
    ) -> DesktopActivityCategory? {
        for rule in rules {
            let pattern = rule.pattern.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !pattern.isEmpty else { continue }
            if app.contains(pattern) || (!host.isEmpty && host.contains(pattern)) {
                return rule.category
            }
        }
        return nil
    }

    private static func domainMatches(_ host: String, _ domains: [String]) -> Bool {
        guard !host.isEmpty else { return false }
        for domain in domains {
            if host == domain || host.hasSuffix("." + domain) {
                return true
            }
        }
        return false
    }
}
