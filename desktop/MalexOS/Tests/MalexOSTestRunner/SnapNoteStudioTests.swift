import AppKit
import Foundation
import MalexOSCore

enum SnapNoteStudioTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("SnapNoteComposer caps journal, vault, task, and scratchpad to Zod UTF-16 limits") {
            let longNote = String(repeating: "Note line with emoji 🧠 ", count: 80)
            let longOCR = String(repeating: "OCR paragraph 漢字 ", count: 120)
            let sourceApp = "Google Chrome"

            let journal = SnapNoteComposer.compose(SnapNoteDraft(
                note: longNote,
                tags: ["#work", "#idea"],
                includeOCR: true,
                ocrText: longOCR,
                destination: .journal,
                sourceApp: sourceApp,
                pixelWidth: 1440,
                pixelHeight: 900
            ))
            try t.expect(journal?.request != nil)
            let journalText = journal?.request?.text ?? ""
            try t.expect(journalText.utf16.count <= 600 - " · \(sourceApp)".utf16.count)
            try t.expect(journalText.utf16.count + " · \(sourceApp)".utf16.count <= 600)
            try t.expectEqual(journal?.request?.action, "journal_ocr")
            try t.expectEqual(journal?.request?.source_app, sourceApp)
            try assertExistingQuickActionKeys(journal?.request)

            let vault = SnapNoteComposer.compose(SnapNoteDraft(
                note: longNote,
                includeOCR: true,
                ocrText: longOCR,
                destination: .vault,
                sourceApp: sourceApp,
                domain: "linear.app",
                pixelWidth: 800,
                pixelHeight: 600
            ))
            try t.expect((vault?.request?.title ?? "").utf16.count <= 200)
            try t.expect((vault?.request?.notes ?? "").utf16.count <= 4000 - " · \(sourceApp)".utf16.count)
            try t.expectEqual(vault?.request?.action, "vault_ocr")
            try t.expectEqual(vault?.request?.kind, "reference")
            try t.expectEqual(vault?.request?.url, "https://linear.app")
            try assertExistingQuickActionKeys(vault?.request)

            let task = SnapNoteComposer.compose(SnapNoteDraft(
                note: longNote,
                includeOCR: true,
                ocrText: longOCR,
                destination: .task,
                sourceApp: sourceApp,
                pixelWidth: 800,
                pixelHeight: 600
            ))
            try t.expect((task?.request?.title ?? "").utf16.count <= 200)
            try t.expectEqual(task?.request?.action, "capture_task")
            try assertExistingQuickActionKeys(task?.request)

            let scratch = SnapNoteComposer.compose(SnapNoteDraft(
                note: longNote,
                includeOCR: true,
                ocrText: longOCR,
                destination: .scratchpad,
                sourceApp: sourceApp,
                pixelWidth: 800,
                pixelHeight: 600
            ))
            try t.expect((scratch?.request?.text ?? "").utf16.count <= 2000)
            try t.expectEqual(scratch?.request?.action, "append_scratchpad")
            try assertExistingQuickActionKeys(scratch?.request)
        }

        t.test("SnapNoteComposer uses a textless fallback and keeps local-only requests nil") {
            let payload = SnapNoteComposer.compose(SnapNoteDraft(
                note: "   ",
                includeOCR: false,
                ocrText: nil,
                destination: .journal,
                sourceApp: "Cursor",
                pixelWidth: 800,
                pixelHeight: 600
            ))
            try t.expectEqual(payload?.request?.text, "Snap from Cursor · 800×600")
            try t.expectEqual(payload?.request?.action, "journal_ocr")
            try t.expect(payload?.indexOCRExcerpt == nil)

            let local = SnapNoteComposer.compose(SnapNoteDraft(
                note: "",
                includeOCR: false,
                ocrText: nil,
                destination: .localOnly,
                sourceApp: "Cursor",
                pixelWidth: 800,
                pixelHeight: 600
            ))
            try t.expect(local != nil)
            try t.expect(local?.request == nil)
            try t.expectEqual(local?.indexNote, "Snap from Cursor · 800×600")
        }

        t.test("SnapNoteComposer.appendTag adds a missing tag once") {
            let once = SnapNoteComposer.appendTag("#work", to: "Ship picker")
            try t.expectEqual(once, "Ship picker #work")
            let twice = SnapNoteComposer.appendTag("#work", to: once)
            try t.expectEqual(twice, "Ship picker #work")
        }

        t.test("SnapArchiveStore saves, lists, counts, deletes, prunes, and decodes a 160px thumbnail in a temp dir") {
            let root = FileManager.default.temporaryDirectory
                .appendingPathComponent("malexos-snap-tests-\(UUID().uuidString)", isDirectory: true)
            let pictures = root.appendingPathComponent("Pictures", isDirectory: true)
            let indexURL = root.appendingPathComponent("snaps-index.json")
            defer { try? FileManager.default.removeItem(at: root) }

            let store = SnapArchiveStore(picturesRoot: pictures, indexURL: indexURL)
            try t.expect(!FileManager.default.fileExists(atPath: pictures.path), "store must stay lazy until first save")

            let png = try makePNG(width: 800, height: 600)
            var saved: [SnapIndexEntry] = []
            for index in 0..<3 {
                let entry = try store.savePNG(
                    pngData: png,
                    sourceApp: "Cursor",
                    domain: nil,
                    note: "Snap \(index)",
                    ocrExcerpt: "OCR \(index)",
                    destination: "journal",
                    width: 800,
                    height: 600,
                    now: Date().addingTimeInterval(TimeInterval(index))
                )
                saved.append(entry)
            }

            let recent = store.recentSnaps(limit: 8)
            try t.expectEqual(recent.count, 3)
            try t.expectEqual(recent.map(\.note), ["Snap 2", "Snap 1", "Snap 0"])
            try t.expectEqual(store.todayCount(), 3)

            let thumb = store.thumbnail(id: saved[2].id)
            try t.expect(thumb != nil, "ImageIO thumbnail should decode")
            if let thumb {
                let maxDimension = max(thumb.size.width, thumb.size.height)
                try t.expect(maxDimension <= 160, "thumbnail max dimension must be ≤ 160, got \(maxDimension)")
            }

            try store.deleteSnap(id: saved[0].id)
            try t.expectEqual(store.recentSnaps(limit: 8).count, 2)
            try t.expect(!FileManager.default.fileExists(atPath: saved[0].filePath))

            for index in 0..<99 {
                _ = try store.savePNG(
                    pngData: png,
                    sourceApp: "Safari",
                    domain: "example.com",
                    note: "Bulk \(index)",
                    ocrExcerpt: nil,
                    destination: "localOnly",
                    width: 800,
                    height: 600,
                    now: Date().addingTimeInterval(TimeInterval(10 + index))
                )
            }
            let afterPrune = store.recentSnaps(limit: 200)
            try t.expectEqual(afterPrune.count, 100)
            try t.expect(!FileManager.default.fileExists(atPath: saved[1].filePath), "101st insert must delete the oldest PNG")
        }

        t.test("FrontmostAppTracker.nextExternalPID ignores MalexOS activations") {
            let selfPID: pid_t = 11
            try t.expectEqual(
                FrontmostAppTracker.nextExternalPID(activatedPID: selfPID, selfPID: selfPID, previous: 42),
                42
            )
            try t.expectEqual(
                FrontmostAppTracker.nextExternalPID(activatedPID: 99, selfPID: selfPID, previous: 42),
                99
            )
        }

        t.test("DesktopStatus decodes Wave 23 recentNotes and stays compatible when omitted") {
            let wave23 = try JSONDecoder().decode(DesktopStatus.self, from: wave23JSON.data(using: .utf8)!)
            try t.expectEqual(wave23.recentNotes?.count, 2)
            try t.expectEqual(wave23.recentNotes?.first?.id, "note-2")
            try t.expectEqual(wave23.recentNotes?.first?.text, "Newest note")
            try t.expectEqual(wave23.recentNotes?.first?.createdAt, "2026-12-31T18:02:00.000Z")
            try t.expectEqual(wave23.scratchpadPreview, "Call the lab")

            let omitted = try JSONDecoder().decode(DesktopStatus.self, from: wave19JSON.data(using: .utf8)!)
            try t.expect(omitted.recentNotes == nil)
            try t.expect(omitted.scratchpadPreview == nil)
            try t.expectEqual(omitted.vitals.recoveryScore, 84)
        }

        t.test("QuickActionRequest encodes isPriority and minutes only when present") {
            let priority = try encodeObject(QuickActionRequest(
                action: "capture_task",
                title: "MIT",
                isPriority: true
            ))
            try t.expect(priority["isPriority"] as? Bool == true)

            let extend = try encodeObject(QuickActionRequest(action: "focus_extend", minutes: 5))
            try t.expect((extend["minutes"] as? NSNumber)?.intValue == 5 || extend["minutes"] as? Int == 5)

            let omitted = try encodeObject(QuickActionRequest(action: "capture_task", title: "Pair the Mac"))
            try t.expect(omitted["isPriority"] == nil)
            try t.expect(omitted["minutes"] == nil)
        }

        t.test("HUDTitleFormatter.whoopFreshnessLabel reports stale, relative age, and offline cache") {
            try t.expectEqual(
                HUDTitleFormatter.whoopFreshnessLabel(
                    lastSyncedAt: "2026-12-31T18:00:00.000Z",
                    isStale: true,
                    lastSyncErrorCode: nil,
                    offline: false,
                    cachedAt: nil
                ),
                "stale"
            )

            let now = ISO8601DateFormatter().date(from: "2026-12-31T18:02:00Z")!
            try t.expectEqual(
                HUDTitleFormatter.whoopFreshnessLabel(
                    lastSyncedAt: "2026-12-31T18:00:00Z",
                    isStale: false,
                    lastSyncErrorCode: nil,
                    offline: false,
                    cachedAt: nil,
                    now: now
                ),
                "2m"
            )

            let cachedAt = Date(timeIntervalSince1970: 1_704_067_200)
            try t.expectEqual(
                HUDTitleFormatter.whoopFreshnessLabel(
                    lastSyncedAt: nil,
                    isStale: false,
                    lastSyncErrorCode: nil,
                    offline: true,
                    cachedAt: cachedAt
                ),
                HUDTitleFormatter.cachedOfflineLabel(cachedAt: cachedAt)
            )
        }

        t.test("DesktopAPIClient.mapHTTPError maps 409 sync_in_progress separately from mit_slots_full") {
            let sync = Data(#"{"ok":false,"code":"sync_in_progress","error":"WHOOP sync already running"}"#.utf8)
            try t.expectEqual(DesktopAPIClient.mapHTTPError(status: 409, data: sync), .syncInProgress)

            let mit = Data(#"{"ok":false,"code":"mit_slots_full","error":"All 3 MIT slots are taken for today."}"#.utf8)
            try t.expectEqual(
                DesktopAPIClient.mapHTTPError(status: 409, data: mit),
                .badRequest("All 3 MIT slots are taken for today.")
            )
        }

        t.test("HUDToastCopy.snapSaved names Journal, Saved Links, Tasks, Scratchpad, and Mac Snaps") {
            try t.expectEqual(HUDToastCopy.snapSaved(destination: .journal), "Saved snap to Journal")
            try t.expectEqual(HUDToastCopy.snapSaved(destination: .vault), "Saved snap to Saved Links")
            try t.expectEqual(HUDToastCopy.snapSaved(destination: .task), "Saved snap to Tasks")
            try t.expectEqual(HUDToastCopy.snapSaved(destination: .scratchpad), "Saved snap to Scratchpad")
            try t.expectEqual(HUDToastCopy.snapSaved(destination: .localOnly), "Saved snap to Mac Snaps")
        }

        t.test("ScreenOCRService.containsRedactedWindow blocks intersecting 1Password pixels and allows clear regions") {
            let safari = (
                appName: "Safari",
                bundleId: Optional("com.apple.Safari"),
                frame: CGRect(x: 0, y: 0, width: 800, height: 600)
            )
            let password = (
                appName: "1Password",
                bundleId: Optional("com.1password.1password"),
                frame: CGRect(x: 820, y: 40, width: 400, height: 500)
            )
            let cursor = (
                appName: "Cursor",
                bundleId: Optional("com.todesktop.230313mzl4w4u92"),
                frame: CGRect(x: 0, y: 0, width: 900, height: 700)
            )

            let overlappingRegion = CGRect(x: 700, y: 80, width: 200, height: 200)
            try t.expect(
                ScreenOCRService.containsRedactedWindow(
                    windows: [safari, password],
                    captureRect: overlappingRegion
                ),
                "1Password intersecting a Safari region must be blocked"
            )

            let safariOnlyRegion = CGRect(x: 40, y: 40, width: 300, height: 200)
            try t.expect(
                !ScreenOCRService.containsRedactedWindow(
                    windows: [safari, password],
                    captureRect: safariOnlyRegion
                ),
                "1Password outside the dragged region must be allowed"
            )

            try t.expect(
                !ScreenOCRService.containsRedactedWindow(
                    windows: [cursor, safari],
                    captureRect: CGRect(x: 10, y: 10, width: 100, height: 100)
                ),
                "Cursor and Safari windows must stay capturable"
            )
            try t.expect(
                !ScreenOCRService.containsRedactedWindow(windows: [cursor], captureRect: nil),
                "A normal Cursor window capture must stay allowed"
            )
        }
    }

    private static func assertExistingQuickActionKeys(_ request: QuickActionRequest?) throws {
        guard let request else {
            throw TestFailure(message: "compose should return a request")
        }
        let object = try encodeObject(request)
        let allowed: Set<String> = [
            "action", "id", "amount_ml", "kind", "mode", "subject", "plannedMin", "focusRating",
            "text", "title", "notes", "url", "source_app", "day_date", "habitId", "completed",
            "paused", "taskId", "done", "phase", "eveningWins", "eveningOpenLoops",
            "tomorrowMitDrafts", "promoteYesterdayDrafts", "dayRating", "energyLevel", "mood",
            "durationMin", "isPriority", "minutes"
        ]
        for key in object.keys {
            if !allowed.contains(key) {
                throw TestFailure(message: "Unexpected quick-action key \(key)")
            }
        }
        try TestSuiteRunner.expectStatic(!object.keys.contains("screenshot"))
        try TestSuiteRunner.expectStatic(!object.keys.contains("image"))
        try TestSuiteRunner.expectStatic(!object.keys.contains("path"))
    }

    private static func encodeObject(_ request: QuickActionRequest) throws -> [String: Any] {
        let data = try JSONEncoder().encode(request)
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw TestFailure(message: "QuickActionRequest should encode as a JSON object")
        }
        return object
    }

    private static func makePNG(width: Int, height: Int) throws -> Data {
        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: width,
            pixelsHigh: height,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else {
            throw TestFailure(message: "Could not allocate bitmap")
        }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        NSColor.darkGray.setFill()
        NSBezierPath(rect: NSRect(x: 0, y: 0, width: width, height: height)).fill()
        NSGraphicsContext.restoreGraphicsState()
        guard let data = rep.representation(using: .png, properties: [:]) else {
            throw TestFailure(message: "Could not encode PNG")
        }
        return data
    }

    private static let wave19JSON = """
    {
      "ok": true,
      "serverTime": "2026-12-31T18:00:00.000Z",
      "todayDate": "2026-12-31",
      "timezone": "America/New_York",
      "displayName": "Alex",
      "desktop": {
        "connected": true,
        "deviceId": "11111111-1111-4111-8111-111111111111",
        "label": "MacBook",
        "lastSeenAt": "2026-12-31T17:59:00.000Z",
        "activeDeviceCount": 1,
        "trackingPaused": false,
        "presence": "active"
      },
      "whoop": {
        "connected": true,
        "isStale": false,
        "lastSyncedAt": "2026-12-31T12:00:00.000Z",
        "lastSyncErrorCode": null
      },
      "vitals": {
        "dayDate": "2026-12-31",
        "recoveryScore": 84,
        "recoveryZone": "green",
        "hrvMs": 62.5,
        "rhrBpm": 51,
        "sleepMin": 431,
        "sleepNeedMin": 480,
        "sleepDebtMin": 22,
        "deepMin": 88,
        "sleepStart": "2026-12-30T04:10:00.000Z",
        "sleepEnd": "2026-12-30T11:21:00.000Z",
        "strain": 8.4,
        "illnessActive": false,
        "isHistorical": false
      },
      "hydration": {
        "todayMl": 750,
        "goalMl": 3000,
        "bottleSizeMl": 750,
        "todayBottles": 1,
        "goalBottles": 4
      },
      "focus": {
        "active": null,
        "elapsedSec": 0,
        "displayClock": null
      },
      "tasks": {
        "openMitCount": 2,
        "openMitTitles": ["Write sprint notes", "Review recovery"],
        "mitPlanned": 3,
        "mitCompleted": 1
      },
      "habits": {
        "remaining": 1,
        "items": [
          { "id": "habit-1", "name": "Walk", "completed": true },
          { "id": "habit-2", "name": "Read", "completed": false }
        ]
      },
      "todayMac": null,
      "circadian": {
        "localHour": 13,
        "isLateNight": false,
        "sleepNeedMin": 480,
        "suggestedWindDownAt": "2026-12-31T02:30:00.000Z",
        "lateNightScreenMin": 0,
        "guard": "unknown"
      },
      "wakeBriefing": {
        "ready": true,
        "firstMorningSyncNeeded": false
      }
    }
    """

    private static let wave23JSON = """
    {
      "ok": true,
      "serverTime": "2026-12-31T18:00:00.000Z",
      "todayDate": "2026-12-31",
      "timezone": "America/New_York",
      "displayName": "Alex",
      "desktop": {
        "connected": true,
        "deviceId": "11111111-1111-4111-8111-111111111111",
        "label": "MacBook",
        "lastSeenAt": "2026-12-31T17:59:00.000Z",
        "activeDeviceCount": 1,
        "trackingPaused": false,
        "presence": "active"
      },
      "whoop": {
        "connected": true,
        "isStale": false,
        "lastSyncedAt": "2026-12-31T12:00:00.000Z",
        "lastSyncErrorCode": null
      },
      "vitals": {
        "dayDate": "2026-12-31",
        "recoveryScore": 84,
        "recoveryZone": "green",
        "hrvMs": 62.5,
        "rhrBpm": 51,
        "sleepMin": 431,
        "sleepNeedMin": 480,
        "sleepDebtMin": 22,
        "deepMin": 88,
        "sleepStart": "2026-12-30T04:10:00.000Z",
        "sleepEnd": "2026-12-30T11:21:00.000Z",
        "strain": 8.4,
        "illnessActive": false,
        "isHistorical": false
      },
      "hydration": {
        "todayMl": 750,
        "goalMl": 3000,
        "bottleSizeMl": 750,
        "todayBottles": 1,
        "goalBottles": 4
      },
      "focus": {
        "active": null,
        "elapsedSec": 0,
        "displayClock": null
      },
      "tasks": {
        "openMitCount": 2,
        "openMitTitles": ["Write sprint notes", "Review recovery"],
        "mitPlanned": 3,
        "mitCompleted": 1
      },
      "habits": {
        "remaining": 1,
        "items": [
          { "id": "habit-1", "name": "Walk", "completed": true },
          { "id": "habit-2", "name": "Read", "completed": false }
        ]
      },
      "todayMac": null,
      "circadian": {
        "localHour": 13,
        "isLateNight": false,
        "sleepNeedMin": 480,
        "suggestedWindDownAt": "2026-12-31T02:30:00.000Z",
        "lateNightScreenMin": 0,
        "guard": "unknown"
      },
      "wakeBriefing": {
        "ready": true,
        "firstMorningSyncNeeded": false
      },
      "recentNotes": [
        { "id": "note-2", "text": "Newest note", "createdAt": "2026-12-31T18:02:00.000Z" },
        { "id": "note-1", "text": "Older note", "createdAt": "2026-12-31T17:40:00.000Z" }
      ],
      "scratchpadPreview": "Call the lab"
    }
    """
}

private extension TestSuiteRunner {
    static func expectStatic(_ condition: Bool, _ message: String = "Assertion failed") throws {
        if !condition {
            throw TestFailure(message: message)
        }
    }
}
