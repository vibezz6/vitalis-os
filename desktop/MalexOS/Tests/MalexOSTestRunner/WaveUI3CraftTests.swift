import CoreGraphics
import Foundation
import MalexOSCore

enum WaveUI3CraftTests {
    static func run(_ t: TestSuiteRunner) {
        t.test("SingleInstanceGuard returns the first live MalexOS peer and ignores self or terminated apps") {
            let peers: [(pid: pid_t, bundleID: String?, name: String?, terminated: Bool)] = [
                (pid: 11, bundleID: "com.apple.Safari", name: "Safari", terminated: false),
                (pid: 22, bundleID: "app.malexos.desktop", name: "MalexOS", terminated: true),
                (pid: 33, bundleID: "app.malexos.desktop", name: "MalexOS", terminated: false),
                (pid: 44, bundleID: nil, name: "MalexOS", terminated: false),
                (pid: 55, bundleID: "app.malexos.desktop", name: "MalexOS", terminated: false)
            ]
            try t.expectEqual(SingleInstanceGuard.peer(running: peers, selfPID: 55), 33)
            try t.expectEqual(SingleInstanceGuard.bundleID, "app.malexos.desktop")

            let unpackaged: [(pid: pid_t, bundleID: String?, name: String?, terminated: Bool)] = [
                (pid: 70, bundleID: nil, name: "MalexOS", terminated: false),
                (pid: 71, bundleID: nil, name: "Terminal", terminated: false)
            ]
            try t.expectEqual(SingleInstanceGuard.peer(running: unpackaged, selfPID: 99), 70)
            try t.expect(SingleInstanceGuard.peer(running: unpackaged, selfPID: 70) == nil)
        }

        t.test("SingleInstanceLock acquire is exclusive, writes the owner PID, and can be reacquired after release") {
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("malexos-instance-\(UUID().uuidString).lock")
            defer { try? FileManager.default.removeItem(at: url) }

            let firstPID = ProcessInfo.processInfo.processIdentifier
            let firstLock: SingleInstanceLock
            switch SingleInstanceLock.acquire(at: url) {
            case .acquired(let lock):
                firstLock = lock
            case .alreadyRunning(let ownerPID):
                throw TestFailure(message: "first acquire should succeed, alreadyRunning(\(ownerPID))")
            }

            let written = try String(contentsOf: url, encoding: .utf8)
            try t.expectEqual(written, "\(firstPID)\n")
            try t.expectEqual(firstLock.ownerPID, firstPID)

            switch SingleInstanceLock.acquire(at: url) {
            case .alreadyRunning(let ownerPID):
                try t.expectEqual(ownerPID, firstPID)
            case .acquired:
                throw TestFailure(message: "second concurrent acquire must fail with alreadyRunning")
            }

            firstLock.release()

            switch SingleInstanceLock.acquire(at: url) {
            case .acquired(let secondLock):
                let rewritten = try String(contentsOf: url, encoding: .utf8)
                try t.expectEqual(rewritten, "\(firstPID)\n")
                secondLock.release()
            case .alreadyRunning(let ownerPID):
                throw TestFailure(message: "acquire after release should succeed, alreadyRunning(\(ownerPID))")
            }
        }

        t.test("ScreenRegionSelector instruction pill sits below a 38pt notch band") {
            let y = ScreenRegionSelector.instructionPillOriginY(
                boundsHeight: 982,
                topSafeInset: 38,
                pillHeight: 28
            )
            try t.expectEqual(y, 904)
            try t.expect(y >= 12)
            try t.expect(y + 28 <= 982 - 38, "pill must sit fully below the 38pt notch band")
        }

        t.test("ObsidianTokens hex lock matches the native Obsidian craft palette") {
            try t.expectEqual(ObsidianTokens.backgroundHex, "#0E0E0E")
            try t.expectEqual(ObsidianTokens.surfaceHex, "#141313")
            try t.expectEqual(ObsidianTokens.surfaceLowHex, "#1C1B1C")
            try t.expectEqual(ObsidianTokens.surfaceContainerHex, "#201F20")
            try t.expectEqual(ObsidianTokens.hairlineSubtleHex, "#2A292D")
            try t.expectEqual(ObsidianTokens.hairlineHex, "#47464B")
            try t.expectEqual(ObsidianTokens.primaryTextHex, "#E5E2E1")
            try t.expectEqual(ObsidianTokens.secondaryTextHex, "#C8C5CB")
            try t.expectEqual(ObsidianTokens.mutedTextHex, "#9A9695")
            try t.expectEqual(ObsidianTokens.recoveryGreenHex, "#1FD66C")
            try t.expectEqual(ObsidianTokens.recoveryAmberHex, "#F59E0B")
            try t.expectEqual(ObsidianTokens.recoveryRedHex, "#EF4444")
            try t.expectEqual(ObsidianTokens.sleepIndigoHex, "#818CF8")
            try t.expectEqual(ObsidianTokens.waterCyanHex, "#22D3EE")
            try t.expectEqual(HUDTitleFormatter.mutedGreyHex, "#919095")
            try t.expectEqual(ObsidianTokens.menuBarUnknownDotHex, "#919095")
        }

        t.test("HUDToastController classifies water, recovery, and mono toast kinds from copy") {
            try t.expectEqual(HUDToastController.classifiedKind(for: "+1 Bottle · 4/7"), .water)
            try t.expectEqual(HUDToastController.classifiedKind(for: "+½ Bottle · 3.5/7"), .water)
            try t.expectEqual(HUDToastController.classifiedKind(for: "Undo · 3/7"), .water)
            try t.expectEqual(HUDToastController.classifiedKind(for: "Focus started · Deep work"), .mono)
            try t.expectEqual(HUDToastController.classifiedKind(for: "Saved OCR snap to Vault"), .mono)
            try t.expectEqual(HUDToastController.classifiedKind(for: "Pair this Mac first"), .mono)
            try t.expectEqual(HUDToastController.classifiedKind(for: "Illness signal is active"), .recovery)
            try t.expectEqual(
                HUDToastCopy.bottle(todayBottles: 4, goalBottles: 7, half: false),
                "+1 Bottle · 4/7"
            )
            try t.expectEqual(HUDToastCopy.focusStarted(subject: "Deep work"), "Focus started · Deep work")
        }

        t.test("SpotlightHUDMode cycles with Tab and maps ⌘1…⌘6") {
            try t.expectEqual(SpotlightHUDMode.cycled(from: .note, reverse: false), .task)
            try t.expectEqual(SpotlightHUDMode.cycled(from: .scratch, reverse: false), .note)
            try t.expectEqual(SpotlightHUDMode.cycled(from: .note, reverse: true), .scratch)
            try t.expectEqual(SpotlightHUDMode.mode(forCommandDigit: 1), .note)
            try t.expectEqual(SpotlightHUDMode.mode(forCommandDigit: 2), .task)
            try t.expectEqual(SpotlightHUDMode.mode(forCommandDigit: 3), .link)
            try t.expectEqual(SpotlightHUDMode.mode(forCommandDigit: 4), .focus)
            try t.expectEqual(SpotlightHUDMode.mode(forCommandDigit: 5), .search)
            try t.expectEqual(SpotlightHUDMode.mode(forCommandDigit: 6), .scratch)
            try t.expect(SpotlightHUDMode.mode(forCommandDigit: 7) == nil)
        }
    }
}
