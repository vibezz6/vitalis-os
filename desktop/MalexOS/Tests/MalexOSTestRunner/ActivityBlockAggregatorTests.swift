import Foundation
import MalexOSCore

enum ActivityBlockAggregatorTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("5s samples produce a valid 300s TelemetryBlock") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                let sample = ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: .deepWork,
                    appName: "Cursor",
                    domain: nil,
                    isCall: false,
                    isIdle: false
                )
                closed.append(contentsOf: aggregator.ingest(sample))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            let block = closed[0]
            try t.expectEqual(block.duration_sec, 300)
            try t.expectEqual(block.category, .deepWork)
            try t.expectEqual(block.app_name, "Cursor")
            try t.expect(block.duration_sec >= 1 && block.duration_sec <= 300)
            try t.expect(!block.started_at.isEmpty)
            try t.expect(!block.ended_at.isEmpty)
        }

        t.test("context_switches counts frontmost app and domain changes") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                let useSlack = index >= 30
                let sample = ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: useSlack ? .comms : .deepWork,
                    appName: useSlack ? "Slack" : "Cursor",
                    domain: useSlack ? nil : "github.com",
                    isCall: false,
                    isIdle: false
                )
                closed.append(contentsOf: aggregator.ingest(sample))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].context_switches, 1)
        }

        t.test("active call overrides idle") {
            let category = ActivityClassifier.classify(
                appName: "zoom.us",
                bundleId: "us.zoom.xos",
                domain: nil,
                isCall: true,
                isIdle: true,
                isPrivate: false
            )
            try t.expectEqual(category, .call)

            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: category,
                    appName: "zoom.us",
                    domain: nil,
                    isCall: true,
                    isIdle: true
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].category, .call)
        }

        t.test("late-night flag is true at 22:30 and 04:30, false at 14:00") {
            try t.expect(block(atHour: 22, minute: 30).is_late_night)
            try t.expect(block(atHour: 4, minute: 30).is_late_night)
            try t.expect(!block(atHour: 14, minute: 0).is_late_night)
        }

        t.test("private blocks emit app_name Private and nil domain") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: .private,
                    appName: "1Password",
                    domain: "chase.com",
                    isCall: false,
                    isIdle: false
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].category, .private)
            try t.expectEqual(closed[0].app_name, "Private")
            try t.expectEqual(closed[0].domain, nil)
        }

        t.test("encoded telemetry JSON never contains title, url, screenshot, or windowTitle") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: .deepWork,
                    appName: "Cursor",
                    domain: "github.com",
                    isCall: false,
                    isIdle: false
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)

            let encoder = JSONEncoder()
            let blockJSON = String(data: try encoder.encode(closed[0]), encoding: .utf8) ?? ""
            let requestJSON = String(
                data: try encoder.encode(TelemetryRequest(deviceId: nil, sentAt: closed[0].ended_at, blocks: closed)),
                encoding: .utf8
            ) ?? ""
            for json in [blockJSON, requestJSON] {
                let lowered = json.lowercased()
                try t.expect(!lowered.contains("\"title\""), "encoded JSON contained title")
                try t.expect(!lowered.contains("\"url\""), "encoded JSON contained url")
                try t.expect(!lowered.contains("screenshot"), "encoded JSON contained screenshot")
                try t.expect(!lowered.contains("windowtitle"), "encoded JSON contained windowTitle")
                try t.expect(!lowered.contains("window_title"), "encoded JSON contained window_title")
            }
        }

        t.test("MalexOS classifies as deepWork by default") {
            let category = ActivityClassifier.classify(
                appName: "MalexOS",
                bundleId: nil,
                domain: nil,
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(category, .deepWork)
        }

        t.test("custom app and domain rules override default classification") {
            let blender = ActivityClassifier.classify(
                appName: "Blender",
                bundleId: nil,
                domain: nil,
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(blender, .shallow)

            let blenderRuled = ActivityClassifier.classify(
                appName: "Blender",
                bundleId: nil,
                domain: nil,
                isCall: false,
                isIdle: false,
                isPrivate: false,
                customRules: [CustomCategoryRule(pattern: "blender", category: .deepWork)]
            )
            try t.expectEqual(blenderRuled, .deepWork)

            let hnDefault = ActivityClassifier.classify(
                appName: "Safari",
                bundleId: "com.apple.Safari",
                domain: "news.ycombinator.com",
                isCall: false,
                isIdle: false,
                isPrivate: false
            )
            try t.expectEqual(hnDefault, .shallow)

            let hnRuled = ActivityClassifier.classify(
                appName: "Safari",
                bundleId: "com.apple.Safari",
                domain: "news.ycombinator.com",
                isCall: false,
                isIdle: false,
                isPrivate: false,
                customRules: [CustomCategoryRule(pattern: "news.ycombinator.com", category: .distraction)]
            )
            try t.expectEqual(hnRuled, .distraction)
        }

        t.test("privacy blacklist still wins over custom category rules") {
            let category = ActivityClassifier.classify(
                appName: "1Password",
                bundleId: "com.1password.1password",
                domain: "chase.com",
                isCall: false,
                isIdle: false,
                isPrivate: true,
                customRules: [CustomCategoryRule(pattern: "1password", category: .deepWork)]
            )
            try t.expectEqual(category, .private)

            let customPrivate = ActivityClassifier.classify(
                appName: "Cursor",
                bundleId: nil,
                domain: "github.com",
                isCall: false,
                isIdle: false,
                isPrivate: false,
                customRules: [CustomCategoryRule(pattern: "cursor", category: .private)]
            )
            try t.expectEqual(customPrivate, .private)
        }

        t.test("partial bucket sample at 15:09:55 emits exact sample window timestamps") {
            let aggregator = ActivityBlockAggregator()
            var components = DateComponents()
            components.calendar = Calendar(identifier: .gregorian)
            components.timeZone = TimeZone(secondsFromGMT: 0)
            components.year = 2026
            components.month = 12
            components.day = 31
            components.hour = 15
            components.minute = 9
            components.second = 55
            let sampleAt = components.date ?? Date()
            let bucketStart = ActivityBlockAggregator.alignedBucketStart(for: sampleAt)
            try t.expectEqual(sampleAt.timeIntervalSince(bucketStart), 295.0)

            _ = aggregator.ingest(ActivitySample(
                timestamp: sampleAt,
                category: .deepWork,
                appName: "MalexOS",
                domain: nil,
                isCall: false,
                isIdle: false
            ))
            let closed = aggregator.flush(at: sampleAt.addingTimeInterval(5))
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].duration_sec, 5)

            let started = parseISO(closed[0].started_at)
            let ended = parseISO(closed[0].ended_at)
            try t.expect(started != nil, "started_at was not ISO-8601")
            try t.expect(ended != nil, "ended_at was not ISO-8601")
            try t.expectEqual(started, Optional(sampleAt))
            try t.expectEqual(ended, Optional(sampleAt.addingTimeInterval(5)))
            try t.expect(closed[0].started_at.contains("15:09:55"), "started_at should be 15:09:55, got \(closed[0].started_at)")
            try t.expect(closed[0].ended_at.contains("15:10:00"), "ended_at should be 15:10:00, got \(closed[0].ended_at)")
            try t.expect(!closed[0].started_at.contains("15:05:00"), "started_at must not use the aligned bucket start")
            try t.expect(!closed[0].ended_at.contains("15:05:05"), "ended_at must not be bucketStart + duration")
        }

        t.test("dominant Antigravity does not inherit minority Safari domain") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                let safari = index >= 40
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: safari ? .shallow : .deepWork,
                    appName: safari ? "Safari" : "Antigravity",
                    domain: safari ? "vitalis-hud.vercel.app" : nil,
                    isCall: false,
                    isIdle: false
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].app_name, "Antigravity")
            try t.expectEqual(closed[0].domain, nil)
        }

        t.test("dominant Safari keeps github.com") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                let safari = index < 40
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: safari ? .shallow : .deepWork,
                    appName: safari ? "Safari" : "Cursor",
                    domain: safari ? "github.com" : nil,
                    isCall: false,
                    isIdle: false
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].app_name, "Safari")
            try t.expectEqual(closed[0].domain, "github.com")
        }

        t.test("dominant Cursor keeps github.com from its own samples") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                let cursor = index < 40
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: .deepWork,
                    appName: cursor ? "Cursor" : "Antigravity",
                    domain: cursor ? "github.com" : nil,
                    isCall: false,
                    isIdle: false
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].app_name, "Cursor")
            try t.expectEqual(closed[0].domain, "github.com")
        }

        t.test("private dominant block keeps nil domain even with mixed samples") {
            let aggregator = ActivityBlockAggregator()
            let start = alignedDate(hour: 14, minute: 0)
            var closed: [TelemetryBlock] = []
            for index in 0..<60 {
                let isPrivate = index < 40
                closed.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                    category: isPrivate ? .private : .shallow,
                    appName: isPrivate ? "1Password" : "Safari",
                    domain: isPrivate ? "chase.com" : "github.com",
                    isCall: false,
                    isIdle: false
                )))
            }
            if closed.isEmpty {
                closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
            }
            try t.expectEqual(closed.count, 1)
            try t.expectEqual(closed[0].app_name, "Private")
            try t.expectEqual(closed[0].domain, nil)
        }
    }

    private static func block(atHour hour: Int, minute: Int) -> TelemetryBlock {
        let aggregator = ActivityBlockAggregator()
        let start = alignedDate(hour: hour, minute: minute)
        var closed: [TelemetryBlock] = []
        for index in 0..<60 {
            closed.append(contentsOf: aggregator.ingest(ActivitySample(
                timestamp: start.addingTimeInterval(TimeInterval(index * 5)),
                category: .shallow,
                appName: "Safari",
                domain: nil,
                isCall: false,
                isIdle: false
            )))
        }
        if closed.isEmpty {
            closed.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(300)))
        }
        return closed[0]
    }

    private static func alignedDate(hour: Int, minute: Int) -> Date {
        let calendar = Calendar.current
        var components = calendar.dateComponents([.year, .month, .day], from: Date())
        components.hour = hour
        components.minute = minute
        components.second = 0
        components.nanosecond = 0
        let date = calendar.date(from: components) ?? Date()
        return ActivityBlockAggregator.alignedBucketStart(for: date)
    }

    private static func parseISO(_ value: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        return formatter.date(from: value)
    }
}
