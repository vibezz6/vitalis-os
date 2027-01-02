import CoreGraphics
import Foundation
import Vision

public struct NormalizedOCRBox: Codable, Equatable, Sendable {
    public let t: String
    public let x: Double
    public let y: Double // Top-left origin (0..1) for HTML/CSS Live-Text overlay
    public let w: Double
    public let h: Double

    public init(t: String, x: Double, y: Double, w: Double, h: Double) {
        self.t = t
        self.x = x
        self.y = y
        self.w = w
        self.h = h
    }
}

public enum SnapSimilarityDisposition: Equatable, Sendable {
    case duplicate(distance: Int)
    case sameCluster(distance: Int)
    case newScene(distance: Int)
}

/// 64-bit 9x8 CoreGraphics grayscale difference hash (~1-2ms on Intel x86_64 CPU, zero ML cost).
public enum PerceptualDHash {
    public static func compute(of image: CGImage) -> UInt64? {
        let width = 9
        let height = 8
        var pixels = [UInt8](repeating: 0, count: width * height)

        guard let colorSpace = CGColorSpace(name: CGColorSpace.linearGray),
              let ctx = CGContext(
                data: &pixels,
                width: width,
                height: height,
                bitsPerComponent: 8,
                bytesPerRow: width,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.none.rawValue
              ) else {
            return nil
        }

        ctx.interpolationQuality = .low
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))

        var hash: UInt64 = 0
        var bit: UInt64 = 1
        for y in 0..<height {
            let row = y * width
            for x in 0..<(width - 1) {
                if pixels[row + x] > pixels[row + x + 1] {
                    hash |= bit
                }
                bit <<= 1
            }
        }
        return hash
    }

    @inlinable
    public static func hexString(_ hash: UInt64) -> String {
        String(format: "%016llx", hash)
    }

    @inlinable
    public static func hammingDistance(_ a: UInt64, _ b: UInt64) -> Int {
        (a ^ b).nonzeroBitCount
    }

    public static func classify(
        previous: UInt64,
        current: UInt64,
        sameApp: Bool,
        elapsedSec: TimeInterval
    ) -> SnapSimilarityDisposition {
        let dist = hammingDistance(previous, current)
        if dist <= 3 {
            return .duplicate(distance: dist)
        }
        if sameApp && elapsedSec <= 900 && dist <= 10 {
            return .sameCluster(distance: dist)
        }
        return .newScene(distance: dist)
    }
}

public struct SnapRedactionOutput: @unchecked Sendable {
    public let image: CGImage
    public let redactedText: String
    public let boxes: [NormalizedOCRBox]
    public let redactionCount: Int
}

/// On-device PII & secret redactor: Gitleaks-inspired clean-room keyword pre-filters,
/// regex patterns, Shannon entropy (> 4.2 bits/char on >= 24 chars), Luhn card validation,
/// NSDataDetector phone/email, and solid opaque #0D0F12 box fills (+6px pad) before JPEG encode.
public enum SnapPrivacyRedactor {
    public static let secretTokenPlaceholder = "[REDACTED:SECRET]"
    public static let piiTokenPlaceholder = "[REDACTED:PII]"

    /// Clean-room pre-filter prefixes for rapid secret scanning
    public static let secretKeywordPrefixes: [String] = [
        "sk-", "sk-ant-", "sk_live_", "sk_test_", "pk_live_",
        "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_",
        "AKIA", "ASIA", "sbp_", "sb_secret_", "eyJ",
        "xoxb-", "xoxp-", "xoxa-", "AIza", "sq0atp-", "sq0csp-",
        "Bearer ", "PRIVATE KEY", "postgres://", "postgresql://",
        "gsk_", "dg_", "vercel_", "npm_"
    ]

    private static let secretRegexes: [NSRegularExpression] = [
        #"\b(?:sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|xox[bpa]-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{30,}|gsk_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{24,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,})\b"#,
        #"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{16,}"#,
        #"(?i)(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^\s'"`]{8,}"#,
        #"-----BEGIN [A-Z ]*PRIVATE KEY-----"#,
    ].compactMap { try? NSRegularExpression(pattern: $0) }

    private static let emailRegex = try? NSRegularExpression(
        pattern: #"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"#
    )
    private static let cardCandidateRegex = try? NSRegularExpression(
        pattern: #"\b(?:\d[ -]*?){13,19}\b"#
    )
    private static let highEntropyCandidateRegex = try? NSRegularExpression(
        pattern: #"\b[A-Za-z0-9_+/=-]{24,128}\b"#
    )

    public static func shannonEntropy(_ value: String) -> Double {
        guard !value.isEmpty else { return 0 }
        var counts: [Character: Int] = [:]
        for ch in value { counts[ch, default: 0] += 1 }
        let len = Double(value.count)
        var entropy = 0.0
        for count in counts.values {
            let p = Double(count) / len
            entropy -= p * log2(p)
        }
        return entropy
    }

    public static func passesLuhn(_ input: String) -> Bool {
        let digits = input.compactMap { $0.wholeNumberValue }
        guard (13...19).contains(digits.count) else { return false }
        var sum = 0
        for (idx, digit) in digits.reversed().enumerated() {
            if idx % 2 == 1 {
                let doubled = digit * 2
                sum += doubled > 9 ? doubled - 9 : doubled
            } else {
                sum += digit
            }
        }
        return sum % 10 == 0
    }

    public static func mergeOverlapping(_ ranges: [NSRange]) -> [NSRange] {
        guard ranges.count > 1 else { return ranges }
        let sorted = ranges.sorted {
            $0.location != $1.location ? $0.location < $1.location : $0.length > $1.length
        }
        var merged: [NSRange] = [sorted[0]]
        for current in sorted.dropFirst() {
            let last = merged[merged.count - 1]
            if current.location <= last.upperBound {
                let end = max(last.upperBound, current.upperBound)
                merged[merged.count - 1] = NSRange(location: last.location, length: end - last.location)
            } else {
                merged.append(current)
            }
        }
        return merged
    }

    public static func findSensitiveRanges(in line: String) -> [(range: NSRange, isSecret: Bool)] {
        let nsRange = NSRange(line.startIndex..<line.endIndex, in: line)
        var secretRanges: [NSRange] = []
        var piiRanges: [NSRange] = []

        let hasKeywordHint = secretKeywordPrefixes.contains { line.contains($0) }
        if hasKeywordHint {
            for regex in secretRegexes {
                for m in regex.matches(in: line, range: nsRange) {
                    secretRanges.append(m.range)
                }
            }
        }

        // High-entropy token scan (>= 24 chars, Shannon entropy > 4.2, mixed char classes, not a path/URL)
        if let entropyRegex = highEntropyCandidateRegex {
            for m in entropyRegex.matches(in: line, range: nsRange) {
                guard let sr = Range(m.range, in: line) else { continue }
                let token = String(line[sr])
                let hasUpper = token.contains { $0.isUppercase }
                let hasLower = token.contains { $0.isLowercase }
                let hasDigit = token.contains { $0.isNumber }
                let looksLikeHexOrMixed = (hasUpper && hasLower && hasDigit) || (hasDigit && (hasUpper || hasLower) && token.count >= 32)
                if looksLikeHexOrMixed && !token.contains("/") && shannonEntropy(token) > 4.2 {
                    secretRanges.append(m.range)
                }
            }
        }

        // Email & Luhn-verified credit cards
        if let emailRegex {
            for m in emailRegex.matches(in: line, range: nsRange) {
                piiRanges.append(m.range)
            }
        }
        if let cardRegex = cardCandidateRegex {
            for m in cardRegex.matches(in: line, range: nsRange) {
                guard let sr = Range(m.range, in: line) else { continue }
                let token = String(line[sr])
                if passesLuhn(token) {
                    piiRanges.append(m.range)
                }
            }
        }
        if let phoneDetector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.phoneNumber.rawValue) {
            for m in phoneDetector.matches(in: line, range: nsRange) {
                piiRanges.append(m.range)
            }
        }

        let mergedAll = mergeOverlapping(secretRanges + piiRanges)
        return mergedAll.map { range in
            let isSecret = secretRanges.contains { NSIntersectionRange($0, range).length > 0 }
            return (range, isSecret)
        }
    }

    public static func redactTextOnly(_ text: String) -> (text: String, redactionCount: Int) {
        var total = 0
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let cleaned = lines.map { line -> String in
            let hits = findSensitiveRanges(in: line)
            guard !hits.isEmpty else { return line }
            var out = line
            for hit in hits.reversed() {
                if let r = Range(hit.range, in: out) {
                    out.replaceSubrange(r, with: hit.isSecret ? secretTokenPlaceholder : piiTokenPlaceholder)
                    total += 1
                }
            }
            return out
        }
        return (cleaned.joined(separator: "\n"), total)
    }

    public static func redact(
        image: CGImage,
        observations: [VNRecognizedTextObservation],
        paddingPx: CGFloat = 6
    ) -> SnapRedactionOutput {
        var bottomLeftRects: [CGRect] = []
        var cleanLines: [String] = []
        var webBoxes: [NormalizedOCRBox] = []
        var totalRedactions = 0

        for obs in observations {
            guard let candidate = obs.topCandidates(1).first else { continue }
            let rawLine = candidate.string
            let hits = findSensitiveRanges(in: rawLine)
            var sanitizedLine = rawLine

            for hit in hits.reversed() {
                if let rawRange = Range(hit.range, in: rawLine),
                   let boxObs = try? candidate.boundingBox(for: rawRange) {
                    let px = VNImageRectForNormalizedRect(boxObs.boundingBox, image.width, image.height)
                    bottomLeftRects.append(px.insetBy(dx: -paddingPx, dy: -paddingPx))
                }
                if let sanitizeRange = Range(hit.range, in: sanitizedLine) {
                    sanitizedLine.replaceSubrange(
                        sanitizeRange,
                        with: hit.isSecret ? secretTokenPlaceholder : piiTokenPlaceholder
                    )
                    totalRedactions += 1
                }
            }

            cleanLines.append(sanitizedLine)
            let b = obs.boundingBox
            // Convert Vision bottom-left origin to top-left origin for web CSS overlay
            webBoxes.append(NormalizedOCRBox(
                t: sanitizedLine,
                x: (b.origin.x * 10_000).rounded() / 10_000,
                y: ((1.0 - b.origin.y - b.height) * 10_000).rounded() / 10_000,
                w: (b.width * 10_000).rounded() / 10_000,
                h: (b.height * 10_000).rounded() / 10_000
            ))
        }

        let finalImage = bottomLeftRects.isEmpty
            ? image
            : (paintOpaqueObsidian(on: image, bottomLeftRects: bottomLeftRects) ?? image)

        return SnapRedactionOutput(
            image: finalImage,
            redactedText: cleanLines.joined(separator: "\n"),
            boxes: webBoxes,
            redactionCount: totalRedactions
        )
    }

    private static func paintOpaqueObsidian(on image: CGImage, bottomLeftRects: [CGRect]) -> CGImage? {
        guard let cs = image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(
                data: nil,
                width: image.width,
                height: image.height,
                bitsPerComponent: 8,
                bytesPerRow: 0,
                space: cs,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return nil }

        // Standard unflipped CGContext uses bottom-left origin matching VNImageRectForNormalizedRect
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        ctx.setFillColor(CGColor(red: 13.0 / 255.0, green: 15.0 / 255.0, blue: 18.0 / 255.0, alpha: 1.0)) // #0D0F12
        for rect in bottomLeftRects {
            ctx.fill(rect)
        }
        return ctx.makeImage()
    }
}
