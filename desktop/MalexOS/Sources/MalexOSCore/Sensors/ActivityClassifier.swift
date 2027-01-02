import Foundation

public enum WorkingSphere: String, Equatable, Sendable {
    case deepCreation
    case comms
    case distraction
    case utility
    case call
    case `private`
    case idle
}

public enum ActivityClassifier {
    private static let tier0UtilityBundles: Set<String> = [
        "com.apple.spotlight",
        "com.raycast.macos",
        "com.runningwithcrayons.alfred",
        "com.apple.controlcenter",
        "com.apple.notificationcenterui",
        "com.apple.loginwindow",
        "com.apple.dock",
        "com.apple.systemuiserver",
        "com.apple.coreservices.uiagent",
        "com.apple.usernotificationcenter",
        "com.apple.securityagent",
        "com.apple.screencaptureui",
        "com.1password.1password",
        "com.agilebits.onepassword7"
    ]

    private static let tier0UtilityApps: Set<String> = [
        "spotlight", "raycast", "alfred", "control center", "notification center",
        "loginwindow", "dock", "systemuiserver", "securityagent", "1password"
    ]

    private static let youtubeStudyKeywords: [String] = [
        "calculus", "algebra", "geometry", "trigonometry", "linear algebra", "statistics",
        "ged", "math", "mathematics", "khan academy", "3blue1brown", "organic chemistry tutor",
        "professor leonard", "mit ocw", "mit ", "stanford", "harvard", "cs50", "lecture",
        "tutorial", "course", "crash course", "documentation", "walkthrough", "deep dive",
        "swift", "swiftui", "typescript", "javascript", "react", "next.js", "nextjs",
        "postgres", "postgresql", "supabase", "sql", "docker", "kubernetes", "rust", "python",
        "algorithm", "data structures", "system design", "compiler", "operating system",
        "physics", "chemistry", "biology", "anatomy", "biomechanics", "hypertrophy",
        "lifting form", "jeff nippard", "renaissance periodization", "andrew huberman",
        "fireship", "veritasium", "computerphile", "numberphile", "ben eater", "coding"
    ]

    private static let youtubeDistractionKeywords: [String] = [
        "shorts", "#shorts", "prank", "drama", "tier list", "reacts to", "reaction",
        "funny moments", "try not to laugh", "highlights", "stream highlights",
        "gossip", "roast", "unboxing", "vlog", "mukbang", "speedrun", "let's play",
        "gameplay", "meme", "memes", "compilation"
    ]

    private static let technicalRedditSubreddits: [String] = [
        "/r/swift", "/r/swiftui", "/r/macos", "/r/nextjs", "/r/reactjs", "/r/typescript",
        "/r/postgresql", "/r/supabase", "/r/programming", "/r/experienceddevs",
        "/r/computerscience", "/r/learnprogramming", "/r/learnmath", "/r/math",
        "/r/calculus", "/r/ged", "/r/studytips", "/r/obsidianmd", "/r/fitness", "/r/whoop"
    ]

    private static let unreadPrefixRegex = try! NSRegularExpression(pattern: "^(?:\\(\\d+\\+?\\)\\s*)+")

    public static func stripUnreadPrefix(_ rawTitle: String?) -> String? {
        guard let rawTitle else { return nil }
        let trimmed = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let range = NSRange(trimmed.startIndex..<trimmed.endIndex, in: trimmed)
        let stripped = unreadPrefixRegex.stringByReplacingMatches(in: trimmed, options: [], range: range, withTemplate: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return stripped.isEmpty ? nil : stripped
    }

    public static func isTier0OSUtility(appName: String, bundleId: String?) -> Bool {
        if let bundle = bundleId?.lowercased(), tier0UtilityBundles.contains(bundle) {
            return true
        }
        return tier0UtilityApps.contains(appName.lowercased())
    }

    public static func workingSphere(for category: DesktopActivityCategory) -> WorkingSphere {
        switch category {
        case .deepWork: return .deepCreation
        case .comms: return .comms
        case .distraction: return .distraction
        case .shallow: return .utility
        case .call: return .call
        case .private: return .private
        case .idle: return .idle
        }
    }

    public static func classify(
        appName: String,
        bundleId: String?,
        domain: String?,
        isCall: Bool,
        isIdle: Bool,
        isPrivate: Bool,
        customRules: [CustomCategoryRule] = []
    ) -> DesktopActivityCategory {
        classifyWithContext(
            appName: appName,
            bundleId: bundleId,
            domain: domain,
            windowTitle: nil,
            rawURL: nil,
            isCall: isCall,
            isIdle: isIdle,
            isPrivate: isPrivate,
            customRules: customRules,
            recentDeepWorkCompanion: false,
            rapidVideoHops: 0
        )
    }

    /// Enhanced local-only intent classification: evaluates `windowTitle` and `rawURL` strictly in-memory
    /// (for YouTube Study vs. Doomscroll & technical Reddit), never persisting raw titles or URLs.
    public static func classifyWithContext(
        appName: String,
        bundleId: String?,
        domain: String?,
        windowTitle: String?,
        rawURL: String?,
        isCall: Bool,
        isIdle: Bool,
        isPrivate: Bool,
        customRules: [CustomCategoryRule] = [],
        recentDeepWorkCompanion: Bool = false,
        rapidVideoHops: Int = 0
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

        // Local-only YouTube disambiguation (Study Lecture vs. Shorts/Doomscroll)
        if domainMatches(host, ["youtube.com", "youtu.be"]) {
            return classifyYouTubeLocally(
                windowTitle: stripUnreadPrefix(windowTitle),
                rawURL: rawURL,
                recentDeepWorkCompanion: recentDeepWorkCompanion,
                rapidVideoHops: rapidVideoHops
            )
        }

        // Local-only Reddit disambiguation (Technical/Study subreddits vs. Feed doomscroll)
        if domainMatches(host, ["reddit.com", "old.reddit.com"]) {
            if let path = rawURL?.lowercased(),
               technicalRedditSubreddits.contains(where: { path.contains($0) })
            {
                return .deepWork
            }
            return .distraction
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

    public static func classifyYouTubeLocally(
        windowTitle: String?,
        rawURL: String?,
        recentDeepWorkCompanion: Bool,
        rapidVideoHops: Int
    ) -> DesktopActivityCategory {
        let lowerURL = (rawURL ?? "").lowercased()
        let lowerTitle = (windowTitle ?? "").lowercased()

        // Hard distraction signals: YouTube Shorts, home/feed browsing, or rapid hopping (>= 4 videos/5m).
        if lowerURL.contains("/shorts/") || lowerURL.contains("/feed/") || rapidVideoHops >= 4 {
            return .distraction
        }

        if youtubeDistractionKeywords.contains(where: { lowerTitle.contains($0) }) {
            return .distraction
        }

        if youtubeStudyKeywords.contains(where: { lowerTitle.contains($0) }) {
            return .deepWork
        }

        // Behavioral disambiguation: watching a single non-short watch page alongside active deep work tools.
        if recentDeepWorkCompanion && (lowerURL.contains("/watch") || lowerURL.contains("youtu.be/")) && rapidVideoHops <= 1 {
            return .deepWork
        }

        return .distraction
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
