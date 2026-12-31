import AppKit
import Foundation
import WebKit

@MainActor
public final class WebDownloadDelegate: NSObject, WKDownloadDelegate {
    public override init() {
        super.init()
    }

    public func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Downloads")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let destination = uniqueURL(in: folder, suggestedFilename: suggestedFilename)
        completionHandler(destination)
    }

    public func downloadDidFinish(_ download: WKDownload) {}

    public func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {}

    private func uniqueURL(in folder: URL, suggestedFilename: String) -> URL {
        let sanitized = sanitize(suggestedFilename)
        let base = folder.appendingPathComponent(sanitized)
        if !FileManager.default.fileExists(atPath: base.path) {
            return base
        }

        let ext = base.pathExtension
        let stem = base.deletingPathExtension().lastPathComponent
        var index = 2
        while true {
            let name = ext.isEmpty ? "\(stem) \(index)" : "\(stem) \(index).\(ext)"
            let candidate = folder.appendingPathComponent(name)
            if !FileManager.default.fileExists(atPath: candidate.path) {
                return candidate
            }
            index += 1
        }
    }

    private func sanitize(_ filename: String) -> String {
        let trimmed = filename.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = trimmed.isEmpty ? "MalexOS-download" : trimmed
        let invalid = CharacterSet(charactersIn: "/:\\?%*|\"<>")
        let cleaned = fallback.components(separatedBy: invalid).joined(separator: "-")
        return cleaned.isEmpty ? "MalexOS-download" : cleaned
    }
}
