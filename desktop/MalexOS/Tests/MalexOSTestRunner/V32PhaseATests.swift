import CoreGraphics
import Foundation
import MalexOSCore

enum V32PhaseATests {
    static func run(_ runner: TestSuiteRunner) {
        runner.test("v3.2 Flowmodoro earned-break ladder scales proportionally without breaking flow") {
            try runner.expectEqual(LockInSessionEngine.earnedBreakMinutes(forVerifiedSec: 10 * 60), 5)
            try runner.expectEqual(LockInSessionEngine.earnedBreakMinutes(forVerifiedSec: 25 * 60), 8)
            try runner.expectEqual(LockInSessionEngine.earnedBreakMinutes(forVerifiedSec: 50 * 60), 10)
            try runner.expectEqual(LockInSessionEngine.earnedBreakMinutes(forVerifiedSec: 95 * 60), 15)
        }

        runner.test("v3.2 LockInSessionEngine parks intrusive thoughts cleanly and resets on finish") {
            let group = DispatchGroup()
            group.enter()
            var capturedCount = 0
            var afterFinishCount = -1
            Task { @MainActor in
                let engine = LockInSessionEngine()
                _ = engine.start(customSubject: "Deep coding")
                _ = engine.parkThought("   Check PR #42   ")
                _ = engine.parkThought("   ")
                capturedCount = engine.parkingLotNotes.count
                _ = engine.finish()
                afterFinishCount = engine.parkingLotNotes.count
                group.leave()
            }
            group.wait()
            try runner.expectEqual(capturedCount, 1)
            try runner.expectEqual(afterFinishCount, 0)
        }

        runner.test("v3.2 HUDTitleFormatter strips U+FFFC and control chars from titles") {
            let dirty = "Cursor\u{FFFC} — \u{0007}main.swift\u{FFFC}  "
            try runner.expectEqual(HUDTitleFormatter.sanitizeDisplayTitle(dirty), "Cursor — main.swift")
        }

        runner.test("v3.2 DesktopJSBridge.spaNavigateScript normalizes path for zero-reload SPA jump") {
            let script = DesktopJSBridge.spaNavigateScript(path: "tasks?highlight=1")
            try runner.expect(script.contains("__malexosNavigate"))
            try runner.expect(script.contains("/tasks?highlight=1"))
        }

        runner.test("v3.3 PerceptualDHash distinguishes identical vs contrasting images and classifies clusters") {
            func makePatternImage(leftBright: Bool) -> CGImage {
                let w = 32, h = 16
                var pixels = [UInt8](repeating: 0, count: w * h)
                for y in 0..<h {
                    for x in 0..<w {
                        let bright = leftBright ? (x < w / 2) : (x >= w / 2)
                        pixels[y * w + x] = bright ? 240 : 15
                    }
                }
                let cs = CGColorSpace(name: CGColorSpace.linearGray)!
                let ctx = CGContext(data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: cs, bitmapInfo: CGImageAlphaInfo.none.rawValue)!
                return ctx.makeImage()!
            }
            let imgA = makePatternImage(leftBright: true)
            let imgA2 = makePatternImage(leftBright: true)
            let imgB = makePatternImage(leftBright: false)
            let hA = PerceptualDHash.compute(of: imgA)!
            let hA2 = PerceptualDHash.compute(of: imgA2)!
            let hB = PerceptualDHash.compute(of: imgB)!

            try runner.expectEqual(PerceptualDHash.hammingDistance(hA, hA2), 0)
            try runner.expect(PerceptualDHash.hammingDistance(hA, hB) > 10)
            if case .duplicate(let d) = PerceptualDHash.classify(previous: hA, current: hA2, sameApp: true, elapsedSec: 20) {
                try runner.expectEqual(d, 0)
            } else {
                throw TestFailure(message: "Expected duplicate classification")
            }
        }

        runner.test("v3.3 SnapPrivacyRedactor merges overlapping matches, validates Luhn, and keeps timestamps intact") {
            let jwtWithEmail = "Bearer eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImFAYi5jb20ifQ.sig1234567890"
            let res1 = SnapPrivacyRedactor.redactTextOnly(jwtWithEmail)
            try runner.expectEqual(res1.text, "[REDACTED:SECRET]")
            try runner.expectEqual(res1.redactionCount, 1)

            let apiKey = "OPENAI_KEY=sk-test1234567890abcdefghij1234"
            let res2 = SnapPrivacyRedactor.redactTextOnly(apiKey)
            try runner.expect(res2.text.contains("[REDACTED:SECRET]"))
            try runner.expect(!res2.text.contains("sk-test"))

            // Non-Luhn 14-digit timestamp must NOT be redacted
            let safeLine = "Build ID 20270102014511 succeeded"
            let res3 = SnapPrivacyRedactor.redactTextOnly(safeLine)
            try runner.expectEqual(res3.text, safeLine)
            try runner.expectEqual(res3.redactionCount, 0)

            // Valid Luhn card MUST be redacted
            let cardLine = "Card 4111 1111 1111 1111 ok"
            let res4 = SnapPrivacyRedactor.redactTextOnly(cardLine)
            try runner.expect(res4.text.contains("[REDACTED:PII]"))
            try runner.expect(!res4.text.contains("4111"))
        }
    }
}
