import Foundation

public enum OCRTextSanitizer {
    public static let vaultNotesLimit = 4000
    public static let journalBulletLimit = 600
    public static let titleLimit = 120

    /// Trims whitespace, collapses excessive blank lines, and drops empty output.
    public static func sanitize(_ raw: String) -> String? {
        let unifiedNewlines = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")

        let trimmedLines = unifiedNewlines
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line in
                line.replacingOccurrences(of: "[ \\t]+", with: " ", options: .regularExpression)
                    .trimmingCharacters(in: .whitespaces)
            }

        var collapsed: [String] = []
        var previousWasBlank = false
        for line in trimmedLines {
            if line.isEmpty {
                if !collapsed.isEmpty && !previousWasBlank {
                    collapsed.append("")
                    previousWasBlank = true
                }
            } else {
                collapsed.append(line)
                previousWasBlank = false
            }
        }

        while collapsed.last?.isEmpty == true {
            collapsed.removeLast()
        }

        let joined = collapsed.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return joined.isEmpty ? nil : joined
    }

    public static func vaultNotes(from raw: String) -> String? {
        guard let sanitized = sanitize(raw) else { return nil }
        return cap(sanitized, limit: vaultNotesLimit)
    }

    public static func journalBullet(from raw: String) -> String? {
        guard let sanitized = sanitize(raw) else { return nil }
        let singleLine = sanitized
            .replacingOccurrences(of: "\n+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !singleLine.isEmpty else { return nil }
        return cap(singleLine, limit: journalBulletLimit)
    }

    public static func title(from raw: String, sourceApp: String?) -> String {
        let sanitized = sanitize(raw) ?? ""
        let firstLine = sanitized
            .split(separator: "\n", omittingEmptySubsequences: true)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty } ?? "OCR snap"

        let app = (sourceApp ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let combined: String
        if app.isEmpty {
            combined = firstLine
        } else if firstLine.localizedCaseInsensitiveContains(app) {
            combined = firstLine
        } else {
            combined = "\(firstLine) · \(app)"
        }

        let cleaned = combined
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cap(cleaned.isEmpty ? "OCR snap" : cleaned, limit: titleLimit)
    }

    private static func cap(_ text: String, limit: Int) -> String {
        guard text.count > limit else { return text }
        let end = text.index(text.startIndex, offsetBy: limit)
        return String(text[..<end]).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
