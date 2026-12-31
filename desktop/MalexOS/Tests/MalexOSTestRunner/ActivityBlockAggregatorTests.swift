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
}
