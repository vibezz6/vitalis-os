import Foundation
import MalexOSCore
import ScreenCaptureKit

enum V212PermissionsAndCaptureTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("ScreenOCRService classifies SCStreamError userDeclined as permissionDenied vs staleGrantNeedsRelaunch") {
            let declined = NSError(
                domain: SCStreamErrorDomain,
                code: SCStreamError.userDeclined.rawValue,
                userInfo: [NSLocalizedDescriptionKey: "The user declined TCCs for application, window, display capture"]
            )
            let deniedFailure = ScreenOCRService.classifyCaptureError(declined, preflightGranted: false)
            if case .permissionDenied(let detail) = deniedFailure {
                try t.expect(deniedFailure.isPermissionIssue)
                try t.expect(detail.contains(SCStreamErrorDomain))
            } else {
                throw TestFailure(message: "Expected .permissionDenied, got \(deniedFailure)")
            }

            let staleFailure = ScreenOCRService.classifyCaptureError(declined, preflightGranted: true)
            if case .staleGrantNeedsRelaunch(let detail) = staleFailure {
                try t.expect(staleFailure.isPermissionIssue)
                try t.expect(detail.contains(String(SCStreamError.userDeclined.rawValue)))
            } else {
                throw TestFailure(message: "Expected .staleGrantNeedsRelaunch, got \(staleFailure)")
            }
        }

        t.test("ScreenOCRService classifies occluded window and unknown NSError accurately") {
            let noSource = NSError(
                domain: SCStreamErrorDomain,
                code: SCStreamError.noCaptureSource.rawValue,
                userInfo: [NSLocalizedDescriptionKey: "No capture source available"]
            )
            let occluded = ScreenOCRService.classifyCaptureError(noSource, preflightGranted: true)
            if case .windowOccludedOrUnavailable = occluded {
                try t.expect(!occluded.isPermissionIssue)
            } else {
                throw TestFailure(message: "Expected .windowOccludedOrUnavailable, got \(occluded)")
            }

            let generic = NSError(
                domain: "app.malexos.test",
                code: 77,
                userInfo: [NSLocalizedDescriptionKey: "Transient compositor timeout"]
            )
            let sysErr = ScreenOCRService.classifyCaptureError(generic, preflightGranted: true)
            try t.expectEqual(
                sysErr,
                .systemError(domain: "app.malexos.test", code: 77, description: "Transient compositor timeout")
            )
            try t.expect(!sysErr.isPermissionIssue)
        }

        t.test("ScreenOCRService detects user-cancelled capture errors without conflating TCC denial") {
            let stopped = NSError(domain: SCStreamErrorDomain, code: SCStreamError.userStopped.rawValue)
            let declined = NSError(domain: SCStreamErrorDomain, code: SCStreamError.userDeclined.rawValue)
            let cancelledText = NSError(
                domain: "TestDomain",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "User cancelled picker"]
            )
            try t.expect(ScreenOCRService.isUserCancelledCaptureError(stopped))
            try t.expect(ScreenOCRService.isUserCancelledCaptureError(cancelledText))
            try t.expect(!ScreenOCRService.isUserCancelledCaptureError(declined))
        }

        t.test("ScreenOCRService userFacingMessage gives actionable recovery guidance for each failure kind") {
            let deniedMsg = ScreenOCRService.userFacingMessage(
                for: .permissionDenied(detail: "declined"),
                mode: .window
            )
            try t.expect(deniedMsg.contains("/Applications/MalexOS.app"))
            try t.expect(deniedMsg.contains("Quit & Relaunch"))

            let staleMsg = ScreenOCRService.userFacingMessage(
                for: .staleGrantNeedsRelaunch(detail: "cached grant"),
                mode: .region
            )
            try t.expect(staleMsg.contains("Quit & Relaunch MalexOS"))

            let occludedMsg = ScreenOCRService.userFacingMessage(
                for: .windowOccludedOrUnavailable(detail: "minimized"),
                mode: .region
            )
            try t.expect(occludedMsg.contains("selected region"))

            let systemMsg = ScreenOCRService.userFacingMessage(
                for: .systemError(domain: "SCStreamErrorDomain", code: -3899, description: "Internal error"),
                mode: .window
            )
            try t.expect(systemMsg.contains("-3899"))
        }

        t.test("ScreenOCRService.containsRedactedApplication protects PrivacyBlacklist apps in picker fallback") {
            try t.expect(
                ScreenOCRService.containsRedactedApplication(apps: [
                    (appName: "1Password", bundleId: "com.1password.1password")
                ])
            )
            try t.expect(
                !ScreenOCRService.containsRedactedApplication(apps: [
                    (appName: "Cursor", bundleId: "com.todesktop.230313mzl4w4u92")
                ])
            )
        }

        t.test("PermissionCenter.evaluateScreenRecordingState models macOS 15/26 preflight caching and stale grants") {
            try t.expectEqual(
                PermissionCenter.evaluateScreenRecordingState(
                    preflightGranted: false,
                    openedSettingsInSession: false,
                    lastCaptureFailure: nil
                ),
                .missing
            )
            try t.expectEqual(
                PermissionCenter.evaluateScreenRecordingState(
                    preflightGranted: false,
                    openedSettingsInSession: true,
                    lastCaptureFailure: nil
                ),
                .needsRelaunchAfterGrant
            )
            try t.expectEqual(
                PermissionCenter.evaluateScreenRecordingState(
                    preflightGranted: true,
                    openedSettingsInSession: false,
                    lastCaptureFailure: .staleGrantNeedsRelaunch(detail: "tccd cdhash mismatch")
                ),
                .needsRelaunchAfterGrant
            )
            try t.expectEqual(
                PermissionCenter.evaluateScreenRecordingState(
                    preflightGranted: true,
                    openedSettingsInSession: true,
                    lastCaptureFailure: nil
                ),
                .granted
            )
        }

        t.test("PermissionCenter.relaunchShellCommand waits for PID and safely quotes bundle path") {
            let cmd = PermissionCenter.relaunchShellCommand(
                bundlePath: "/Applications/Malex's App/MalexOS.app",
                pid: 4242
            )
            try t.expect(cmd.contains("kill -0 4242"))
            try t.expect(cmd.contains("open '/Applications/Malex'\\''s App/MalexOS.app'"))
        }

        t.test("OnboardingWindowController rows and signingCaption surface relaunch + local signing guidance") {
            let missingSnapshot = PermissionSnapshot(
                notificationsGranted: true,
                screenRecordingGranted: false,
                accessibilityGranted: false,
                launchAtLoginEnabled: false,
                screenRecordingState: .missing,
                signingStatus: .adHoc
            )
            let missingRows = OnboardingWindowController.rows(from: missingSnapshot)
            let missingScreen = missingRows.first { $0.id == "screen" }
            try t.expectEqual(missingScreen?.status, .missing)
            try t.expect(missingScreen?.statusCaption?.contains("/Applications/MalexOS.app") == true)
            let adHocCaption = OnboardingWindowController.signingCaption(for: .adHoc)
            try t.expect(adHocCaption?.contains("setup-local-signing.sh") == true)

            let relaunchSnapshot = PermissionSnapshot(
                notificationsGranted: true,
                screenRecordingGranted: false,
                accessibilityGranted: true,
                launchAtLoginEnabled: true,
                screenRecordingState: .needsRelaunchAfterGrant,
                signingStatus: .signed(authority: "MalexOS Local Signing")
            )
            let relaunchRows = OnboardingWindowController.rows(from: relaunchSnapshot)
            let relaunchScreen = relaunchRows.first { $0.id == "screen" }
            try t.expectEqual(relaunchScreen?.status, .needsRelaunch)
            try t.expect(relaunchScreen?.statusCaption?.contains("Quit & Relaunch MalexOS") == true)
            let signedCaption = OnboardingWindowController.signingCaption(
                for: .signed(authority: "MalexOS Local Signing")
            )
            try t.expect(signedCaption?.contains("MalexOS Local Signing") == true)
        }

        t.test("ActivityBlockAggregator tags Lock-In samples and TelemetryRequest/QuickActionRequest encode v2.12 fields") {
            let aggregator = ActivityBlockAggregator()
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = TimeZone(identifier: "America/New_York") ?? .current
            let start = cal.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 10, minute: 0))!
            var blocks: [TelemetryBlock] = []
            for idx in 0..<12 {
                blocks.append(contentsOf: aggregator.ingest(ActivitySample(
                    timestamp: start.addingTimeInterval(TimeInterval(idx * 5)),
                    category: .deepWork,
                    appName: "Cursor",
                    domain: "github.com",
                    isCall: false,
                    isIdle: false,
                    isLockIn: true
                )))
            }
            blocks.append(contentsOf: aggregator.flush(at: start.addingTimeInterval(60)))
            try t.expectEqual(blocks.count, 1)
            try t.expectEqual(blocks[0].is_lock_in, true)

            let telemetryPayload = TelemetryRequest(
                deviceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                sentAt: "2027-01-01T15:01:00.000Z",
                blocks: blocks,
                isLockIn: true
            )
            let telemetryJson = String(data: try JSONEncoder().encode(telemetryPayload), encoding: .utf8) ?? ""
            try t.expect(telemetryJson.contains("\"isLockIn\":true"))
            try t.expect(telemetryJson.contains("\"is_lock_in\":true"))

            let quickAction = QuickActionRequest(
                action: "hydrate_bottle",
                id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                idempotencyKey: "mac-hydrate-key-1"
            )
            let actionJson = String(data: try JSONEncoder().encode(quickAction), encoding: .utf8) ?? ""
            try t.expect(actionJson.contains("\"idempotencyKey\":\"mac-hydrate-key-1\""))
        }
 
        t.test("DesktopStatus.TasksInfo decodes openTasks/completedToday and QuickActionRequest encodes promote/delete") {
            let json = """
            {
              "openMitCount": 1,
              "openMitTitles": ["Finish math"],
              "mitPlanned": 1,
              "mitCompleted": 0,
              "openMits": [{"id": "m1", "title": "Finish math", "slot": 1}],
              "openTasks": [{"id": "t1", "title": "Buy groceries", "isPriority": false, "scheduledDate": "2027-01-01"}],
              "completedToday": [{"id": "t2", "title": "Morning walk", "isPriority": false}],
              "openTaskCount": 2,
              "completedTodayCount": 1
            }
            """
            let decoded = try JSONDecoder().decode(DesktopStatus.TasksInfo.self, from: Data(json.utf8))
            try t.expectEqual(decoded.openTaskCount, 2)
            try t.expectEqual(decoded.completedTodayCount, 1)
            try t.expectEqual(decoded.openTasks?.first?.title, "Buy groceries")
            try t.expectEqual(decoded.completedToday?.first?.title, "Morning walk")

            let promoteReq = QuickActionRequest(action: "promote_task_mit", taskId: "t1", isPriority: true)
            let promoteStr = String(data: try JSONEncoder().encode(promoteReq), encoding: .utf8) ?? ""
            try t.expect(promoteStr.contains("\"action\":\"promote_task_mit\""))
            try t.expect(promoteStr.contains("\"isPriority\":true"))

            let deleteReq = QuickActionRequest(action: "delete_task", taskId: "t1")
            let deleteStr = String(data: try JSONEncoder().encode(deleteReq), encoding: .utf8) ?? ""
            try t.expect(deleteStr.contains("\"action\":\"delete_task\""))
        }
    }
}
