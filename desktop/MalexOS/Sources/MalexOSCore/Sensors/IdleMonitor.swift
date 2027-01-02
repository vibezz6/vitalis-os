import CoreGraphics
import Foundation

public struct HIDModalityCounters: Equatable, Sendable {
    public let keyDown: UInt32
    public let scrollWheel: UInt32
    public let leftMouseDown: UInt32
    public let rightMouseDown: UInt32
    public let mouseMoved: UInt32

    public init(
        keyDown: UInt32,
        scrollWheel: UInt32,
        leftMouseDown: UInt32,
        rightMouseDown: UInt32,
        mouseMoved: UInt32
    ) {
        self.keyDown = keyDown
        self.scrollWheel = scrollWheel
        self.leftMouseDown = leftMouseDown
        self.rightMouseDown = rightMouseDown
        self.mouseMoved = mouseMoved
    }

    public static let zero = HIDModalityCounters(
        keyDown: 0,
        scrollWheel: 0,
        leftMouseDown: 0,
        rightMouseDown: 0,
        mouseMoved: 0
    )
}

public struct HIDModalitySnapshot: Equatable, Sendable {
    public let timestamp: Date
    public let counters: HIDModalityCounters
    public let secondsSinceKey: TimeInterval
    public let secondsSinceScroll: TimeInterval
    public let secondsSinceClick: TimeInterval
    public let secondsSinceMouseMove: TimeInterval
    public let secondsSinceAnyInput: TimeInterval

    public init(
        timestamp: Date,
        counters: HIDModalityCounters,
        secondsSinceKey: TimeInterval,
        secondsSinceScroll: TimeInterval,
        secondsSinceClick: TimeInterval,
        secondsSinceMouseMove: TimeInterval,
        secondsSinceAnyInput: TimeInterval
    ) {
        self.timestamp = timestamp
        self.counters = counters
        self.secondsSinceKey = secondsSinceKey
        self.secondsSinceScroll = secondsSinceScroll
        self.secondsSinceClick = secondsSinceClick
        self.secondsSinceMouseMove = secondsSinceMouseMove
        self.secondsSinceAnyInput = secondsSinceAnyInput
    }
}

public struct HIDModalityDelta: Equatable, Sendable {
    public let keys: Int
    public let scrolls: Int
    public let clicks: Int
    public let mouseMoves: Int
    public let elapsedSec: TimeInterval
    /// Privacy-safe aggregate engagement intensity (0...100); never stores raw keystroke content or timings.
    public let inputCadenceScore: Int

    public init(
        keys: Int,
        scrolls: Int,
        clicks: Int,
        mouseMoves: Int,
        elapsedSec: TimeInterval,
        inputCadenceScore: Int? = nil
    ) {
        self.keys = max(0, keys)
        self.scrolls = max(0, scrolls)
        self.clicks = max(0, clicks)
        self.mouseMoves = max(0, mouseMoves)
        self.elapsedSec = max(0.1, elapsedSec)
        self.inputCadenceScore = inputCadenceScore ?? Self.computeCadenceScore(
            keys: self.keys,
            scrolls: self.scrolls,
            clicks: self.clicks,
            mouseMoves: self.mouseMoves,
            elapsedSec: self.elapsedSec
        )
    }

    public var hasDeliberateInput: Bool {
        keys > 0 || clicks > 0 || scrolls > 0
    }

    public static let zero = HIDModalityDelta(
        keys: 0,
        scrolls: 0,
        clicks: 0,
        mouseMoves: 0,
        elapsedSec: 5.0,
        inputCadenceScore: 0
    )

    public static func between(previous: HIDModalitySnapshot?, current: HIDModalitySnapshot) -> HIDModalityDelta {
        guard let previous else { return .zero }
        let elapsed = max(0.5, current.timestamp.timeIntervalSince(previous.timestamp))
        let keyDelta = wrappingDelta(current.counters.keyDown, previous.counters.keyDown)
        let scrollDelta = wrappingDelta(current.counters.scrollWheel, previous.counters.scrollWheel)
        let leftDelta = wrappingDelta(current.counters.leftMouseDown, previous.counters.leftMouseDown)
        let rightDelta = wrappingDelta(current.counters.rightMouseDown, previous.counters.rightMouseDown)
        let moveDelta = wrappingDelta(current.counters.mouseMoved, previous.counters.mouseMoved)
        return HIDModalityDelta(
            keys: keyDelta,
            scrolls: scrollDelta,
            clicks: leftDelta + rightDelta,
            mouseMoves: moveDelta,
            elapsedSec: elapsed
        )
    }

    private static func wrappingDelta(_ current: UInt32, _ previous: UInt32) -> Int {
        if current >= previous {
            return Int(min(current - previous, 50_000))
        }
        return Int(min(current, 50_000))
    }

    /// Normalizes per-minute aggregate HID activity into 0...100 (FlowLight-inspired saturation).
    public static func computeCadenceScore(
        keys: Int,
        scrolls: Int,
        clicks: Int,
        mouseMoves: Int,
        elapsedSec: TimeInterval
    ) -> Int {
        let minutes = max(elapsedSec / 60.0, 1.0 / 60.0)
        let keysPerMin = Double(keys) / minutes
        let clicksPerMin = Double(clicks) / minutes
        let scrollsPerMin = Double(scrolls) / minutes
        let movesPerMin = Double(mouseMoves) / minutes

        // Weighted intensity: typing (up to 160 kpm) + clicks (up to 25 cpm) + scrolls (up to 40 spm) + light mouse motion.
        let weighted =
            min(1.0, keysPerMin / 160.0) * 60.0 +
            min(1.0, clicksPerMin / 25.0) * 20.0 +
            min(1.0, scrollsPerMin / 40.0) * 15.0 +
            min(1.0, movesPerMin / 120.0) * 5.0
        return min(100, max(0, Int(weighted.rounded())))
    }
}

public struct EngagementDecision: Equatable, Sendable {
    public let mode: EngagementMode
    public let isIdle: Bool
    public let effectiveIdleThresholdSec: Int
    public let lastRealActivityAt: Date
    public let inputCadenceScore: Int

    public init(
        mode: EngagementMode,
        isIdle: Bool,
        effectiveIdleThresholdSec: Int,
        lastRealActivityAt: Date,
        inputCadenceScore: Int
    ) {
        self.mode = mode
        self.isIdle = isIdle
        self.effectiveIdleThresholdSec = effectiveIdleThresholdSec
        self.lastRealActivityAt = lastRealActivityAt
        self.inputCadenceScore = inputCadenceScore
    }
}

public enum EngagementClassifier {
    public static let readingIdleThresholdSec = 360
    public static let maxUncorroboratedPassiveMediaSec: TimeInterval = 45 * 60

    private static let readingApps: Set<String> = [
        "preview", "books", "kindle", "safari", "google chrome", "arc", "brave browser",
        "firefox", "zen", "obsidian", "notion", "bear", "craft", "skim", "pdf expert",
        "reeder", "netnewswire", "goodnotes", "notability"
    ]

    private static let readingDomainTokens: [String] = [
        "docs.", "developer.apple.com", "developer.mozilla.org", "stackoverflow.com",
        "github.com", "wikipedia.org", "arxiv.org", "paulsonlinemathnotes.com",
        "openstax.org", "khanacademy.org", "mit.edu", "nextjs.org", "react.dev",
        "swift.org", "supabase.com", "vercel.com", "notion.so", "substack.com",
        "medium.com", "malex-app.vercel.app"
    ]

    public static func isReadingContext(appName: String, domain: String?) -> Bool {
        let app = appName.lowercased()
        if readingApps.contains(app) {
            if let domain, !domain.isEmpty {
                let host = domain.lowercased()
                if host.contains("youtube.com") || host.contains("netflix.com") || host.contains("twitch.tv") {
                    return false
                }
            }
            return true
        }
        if let domain, !domain.isEmpty {
            let host = domain.lowercased()
            return readingDomainTokens.contains { host.contains($0) }
        }
        return false
    }

    /// Classifies live engagement mode using per-modality HID counters + zero-TCC media/call state.
    public static func classify(
        now: Date,
        snapshot: HIDModalitySnapshot,
        delta: HIDModalityDelta,
        appName: String,
        domain: String?,
        baseIdleThresholdSec: Int,
        isScreenLocked: Bool,
        isCallActive: Bool,
        isPassiveMediaActive: Bool,
        passiveMediaContinuousSec: TimeInterval = 0
    ) -> EngagementDecision {
        let clampedBase = max(30, baseIdleThresholdSec)
        let lastRealAt = now.addingTimeInterval(-max(0, snapshot.secondsSinceAnyInput))

        if isScreenLocked {
            return EngagementDecision(
                mode: .locked,
                isIdle: true,
                effectiveIdleThresholdSec: clampedBase,
                lastRealActivityAt: lastRealAt,
                inputCadenceScore: 0
            )
        }

        if isCallActive {
            return EngagementDecision(
                mode: .activeCall,
                isIdle: false,
                effectiveIdleThresholdSec: clampedBase,
                lastRealActivityAt: now,
                inputCadenceScore: delta.inputCadenceScore
            )
        }

        let readingContext = isReadingContext(appName: appName, domain: domain)
        let hadRecentScroll = snapshot.secondsSinceScroll < 180 || delta.scrolls > 0
        let hadRecentTyping = snapshot.secondsSinceKey < 30 || delta.keys > 0

        // Context-adaptive idle cutoff: reading docs/PDFs/notes extends idle from 180s to 360s.
        let effectiveThreshold = (readingContext && !hadRecentTyping)
            ? max(clampedBase, readingIdleThresholdSec)
            : clampedBase

        // Active creation: typing or steady clicking/editing
        if delta.keys >= 1 || (delta.clicks >= 2 && !readingContext) || (snapshot.secondsSinceKey < 12 && !readingContext) {
            return EngagementDecision(
                mode: .activeCreation,
                isIdle: false,
                effectiveIdleThresholdSec: effectiveThreshold,
                lastRealActivityAt: lastRealAt,
                inputCadenceScore: delta.inputCadenceScore
            )
        }

        // Passive media (video lecture / audio playback / display-sleep assertion) when user isn't typing
        if isPassiveMediaActive && passiveMediaContinuousSec < maxUncorroboratedPassiveMediaSec {
            // If user is actively typing/taking notes alongside media, treat as creation; otherwise passive_media.
            if delta.keys > 0 {
                return EngagementDecision(
                    mode: .activeCreation,
                    isIdle: false,
                    effectiveIdleThresholdSec: effectiveThreshold,
                    lastRealActivityAt: lastRealAt,
                    inputCadenceScore: delta.inputCadenceScore
                )
            }
            return EngagementDecision(
                mode: .passiveMedia,
                isIdle: false,
                effectiveIdleThresholdSec: Int(maxUncorroboratedPassiveMediaSec),
                lastRealActivityAt: now,
                inputCadenceScore: delta.inputCadenceScore
            )
        }

        // True AFK check against effective threshold
        if snapshot.secondsSinceAnyInput >= TimeInterval(effectiveThreshold) {
            return EngagementDecision(
                mode: .trueAFK,
                isIdle: true,
                effectiveIdleThresholdSec: effectiveThreshold,
                lastRealActivityAt: lastRealAt,
                inputCadenceScore: 0
            )
        }

        // Active reading: scrolling or dwelling on a reading surface without heavy typing
        if readingContext || (hadRecentScroll && delta.keys == 0) {
            return EngagementDecision(
                mode: .activeReading,
                isIdle: false,
                effectiveIdleThresholdSec: effectiveThreshold,
                lastRealActivityAt: lastRealAt,
                inputCadenceScore: delta.inputCadenceScore
            )
        }

        return EngagementDecision(
            mode: .activeCreation,
            isIdle: false,
            effectiveIdleThresholdSec: effectiveThreshold,
            lastRealActivityAt: lastRealAt,
            inputCadenceScore: delta.inputCadenceScore
        )
    }
}

public enum IdleMonitor {
    /// Seconds since the last HID event (uses `.hidSystemState`, zero Input Monitoring TCC).
    public static func secondsSinceLastInput() -> TimeInterval {
        let anyEvent = CGEventType(rawValue: ~0)!
        let hid = safeSeconds(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: anyEvent))
        let combined = safeSeconds(CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyEvent))
        return min(hid, combined)
    }

    /// Per-modality hardware counter + idle-age snapshot using strictly public, zero-TCC `.hidSystemState` APIs.
    public static func modalitySnapshot(now: Date = Date()) -> HIDModalitySnapshot {
        let keyCount = CGEventSource.counterForEventType(.hidSystemState, eventType: .keyDown)
        let scrollCount = CGEventSource.counterForEventType(.hidSystemState, eventType: .scrollWheel)
        let leftClickCount = CGEventSource.counterForEventType(.hidSystemState, eventType: .leftMouseDown)
        let rightClickCount = CGEventSource.counterForEventType(.hidSystemState, eventType: .rightMouseDown)
        let moveCount = CGEventSource.counterForEventType(.hidSystemState, eventType: .mouseMoved)

        let secKey = safeSeconds(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .keyDown))
        let secScroll = safeSeconds(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .scrollWheel))
        let secLeft = safeSeconds(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .leftMouseDown))
        let secRight = safeSeconds(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .rightMouseDown))
        let secMove = safeSeconds(CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: .mouseMoved))
        let secClick = min(secLeft, secRight)
        let secAny = min(secondsSinceLastInput(), min(secKey, min(secScroll, min(secClick, secMove))))

        return HIDModalitySnapshot(
            timestamp: now,
            counters: HIDModalityCounters(
                keyDown: keyCount,
                scrollWheel: scrollCount,
                leftMouseDown: leftClickCount,
                rightMouseDown: rightClickCount,
                mouseMoved: moveCount
            ),
            secondsSinceKey: secKey,
            secondsSinceScroll: secScroll,
            secondsSinceClick: secClick,
            secondsSinceMouseMove: secMove,
            secondsSinceAnyInput: secAny
        )
    }

    public static func isIdle(thresholdSec: Int) -> Bool {
        secondsSinceLastInput() >= TimeInterval(max(1, thresholdSec))
    }

    /// HID snap-back: recent input means the sensor loop should return to active cadence.
    public static func hadRecentInput(within seconds: TimeInterval = 1.0) -> Bool {
        secondsSinceLastInput() < seconds
    }

    private static func safeSeconds(_ value: CFTimeInterval) -> TimeInterval {
        guard value.isFinite, value >= 0 else { return 0 }
        return value
    }
}
