import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit
import Vision

@MainActor
public final class ScreenOCRService: ScreenOCRControlling {
    private let api: DesktopAPIClienting
    private let permissions: PermissionChecking
    private let onSaved: (OCRDestination, String) -> Void
    private let onToast: (String) -> Void
    private let onStatusUpdated: ((DesktopStatus) -> Void)?
    private let destinationPicker: OCRDestinationPickerController
    private let regionSelector: ScreenRegionSelector
    private var inFlight = false

    public init(
        api: DesktopAPIClienting,
        permissions: PermissionChecking,
        onSaved: @escaping (OCRDestination, String) -> Void = { _, _ in },
        onToast: @escaping (String) -> Void = { _ in },
        onStatusUpdated: ((DesktopStatus) -> Void)? = nil
    ) {
        self.api = api
        self.permissions = permissions
        self.onSaved = onSaved
        self.onToast = onToast
        self.onStatusUpdated = onStatusUpdated
        self.destinationPicker = OCRDestinationPickerController()
        self.regionSelector = ScreenRegionSelector()
    }

    nonisolated public static func cappedSourceApp(_ sourceApp: String) -> String {
        String(sourceApp.prefix(64))
    }

    nonisolated public static func roundedPixelDimension(points: CGFloat, scale: CGFloat) -> Int {
        max(1, Int((points * scale).rounded()))
    }

    public func captureAndOCR(destination: OCRDestination) {
        captureAndOCR(destination: destination, targetAppPID: nil)
    }

    public func captureAndOCR(destination: OCRDestination, targetAppPID: pid_t?) {
        startCapture(forcedDestination: destination, region: false, targetAppPID: targetAppPID)
    }

    public func captureUsingDefaultDestination(targetAppPID: pid_t?) {
        startCapture(forcedDestination: nil, region: false, targetAppPID: targetAppPID)
    }

    public func captureRegionOCR(targetAppPID: pid_t?) {
        startCapture(forcedDestination: nil, region: true, targetAppPID: targetAppPID)
    }

    private func startCapture(forcedDestination: OCRDestination?, region: Bool, targetAppPID: pid_t?) {
        guard !inFlight else { return }
        inFlight = true
        Task { @MainActor in
            defer { self.inFlight = false }
            await self.performCapture(
                forcedDestination: forcedDestination,
                region: region,
                targetAppPID: targetAppPID
            )
        }
    }

    private func performCapture(
        forcedDestination: OCRDestination?,
        region: Bool,
        targetAppPID: pid_t?
    ) async {
        if !CGPreflightScreenCaptureAccess() {
            permissions.openOnboarding()
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "Screen Recording is needed to read text locally. Pixels never leave this Mac."
            )
            return
        }

        let resolved = resolveCaptureTarget(targetAppPID: targetAppPID)
        let sourceApp = Self.cappedSourceApp(resolved.sourceApp)

        guard let rawText = await captureAndRecognize(
            region: region,
            targetAppPID: resolved.pid
        ) else {
            return
        }

        guard let sanitized = OCRTextSanitizer.sanitize(rawText) else {
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "No readable text found on screen."
            )
            return
        }

        let destination: OCRDestination
        if let forcedDestination {
            destination = forcedDestination
        } else if let preset = AppConfig.shared.ocrDefaultDestination.resolvedDestination {
            destination = preset
        } else if let picked = await destinationPicker.pick(preview: previewLines(from: sanitized)) {
            destination = picked
        } else {
            return
        }

        do {
            let savedText = try await saveOCR(sanitized: sanitized, sourceApp: sourceApp, destination: destination)
            onSaved(destination, savedText)
        } catch {
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: error.localizedDescription
            )
        }
    }

    private func saveOCR(sanitized: String, sourceApp: String, destination: OCRDestination) async throws -> String {
        switch destination {
        case .vault:
            guard let notes = OCRTextSanitizer.vaultNotes(from: sanitized) else {
                throw DesktopAPIError.badRequest("No readable text found on screen.")
            }
            let title = OCRTextSanitizer.title(from: sanitized, sourceApp: sourceApp)
            let response = try await api.postQuickAction(
                QuickActionRequest(
                    action: "vault_ocr",
                    title: title,
                    notes: notes,
                    source_app: Self.cappedSourceApp(sourceApp)
                )
            )
            if let status = response.status {
                onStatusUpdated?(status)
            }
            if !response.ok {
                throw DesktopAPIError.badRequest(response.error ?? "Vault OCR save failed.")
            }
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "Saved OCR snap from \(sourceApp) to Vault"
            )
            onToast(HUDToastCopy.ocrSaved(destination: .vault))
            return notes
        case .journal:
            guard let bullet = OCRTextSanitizer.journalBullet(from: sanitized) else {
                throw DesktopAPIError.badRequest("No readable text found on screen.")
            }
            let response = try await api.postQuickAction(
                QuickActionRequest(
                    action: "journal_ocr",
                    text: bullet,
                    source_app: Self.cappedSourceApp(sourceApp)
                )
            )
            if let status = response.status {
                onStatusUpdated?(status)
            }
            if !response.ok {
                throw DesktopAPIError.badRequest(response.error ?? "Journal OCR save failed.")
            }
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "Saved OCR snap from \(sourceApp) to Journal"
            )
            onToast(HUDToastCopy.ocrSaved(destination: .journal))
            return bullet
        case .task:
            let title = OCRTextSanitizer.title(from: sanitized, sourceApp: sourceApp)
            let response = try await api.postQuickAction(
                QuickActionRequest(
                    action: "capture_task",
                    title: title
                )
            )
            if let status = response.status {
                onStatusUpdated?(status)
            }
            if !response.ok {
                throw DesktopAPIError.badRequest(response.error ?? "Task OCR save failed.")
            }
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "Saved OCR snap from \(sourceApp) to Tasks"
            )
            onToast(HUDToastCopy.ocrSaved(destination: .task))
            return title
        }
    }

    private func previewLines(from sanitized: String) -> String {
        sanitized
            .split(separator: "\n", omittingEmptySubsequences: true)
            .prefix(2)
            .joined(separator: "\n")
    }

    /// Captures pixels and runs Vision OCR. The `CGImage` is local to this helper and is released
    /// as soon as recognition finishes, before the destination picker or network save.
    private func captureAndRecognize(region: Bool, targetAppPID: pid_t?) async -> String? {
        let image: CGImage?
        if region {
            guard let selection = await regionSelector.selectRegion() else { return nil }
            image = await captureRegionImage(selection)
        } else {
            image = await captureWindowImage(targetAppPID: targetAppPID)
        }

        guard let captured = image else {
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: region ? "Could not capture the selected region." : "Could not capture the frontmost window."
            )
            return nil
        }

        return await recognizeCapturedImage(captured)
    }

    /// Runs Vision, then drops the `CGImage` before returning so picker/save never retain pixels.
    private func recognizeCapturedImage(_ captured: CGImage) async -> String? {
        let recognized = await recognizeText(in: captured)
        guard let recognized else {
            NotificationCenterClient.shared.post(
                title: "MalexOS",
                body: "No readable text found on screen."
            )
            return nil
        }
        return recognized
    }

    /// Captures a dragged region from the selected display. Never substitutes another display.
    private func captureRegionImage(_ selection: ScreenRegionSelection) async -> CGImage? {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first(where: { $0.displayID == selection.displayID }) else {
                return nil
            }

            let malexWindows = content.windows.filter { isMalexOSWindow($0) }
            let filter = SCContentFilter(display: display, excludingWindows: malexWindows)
            let configuration = SCStreamConfiguration()
            let sourceRect = selection.sourceRect
            configuration.sourceRect = sourceRect
            let scale = NSScreen.screens.first(where: {
                ScreenRegionSelector.displayID(for: $0) == selection.displayID
            })?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
            configuration.width = Self.roundedPixelDimension(points: sourceRect.width, scale: scale)
            configuration.height = Self.roundedPixelDimension(points: sourceRect.height, scale: scale)
            configuration.showsCursor = false
            configuration.captureResolution = .best
            return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
        } catch {
            return nil
        }
    }

    /// Captures one in-memory image of the target or frontmost non-MalexOS window. Never writes pixels to disk.
    private func captureWindowImage(targetAppPID: pid_t?) async -> CGImage? {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let window = pickCaptureWindow(from: content.windows, targetAppPID: targetAppPID) else {
                return nil
            }

            let filter = SCContentFilter(desktopIndependentWindow: window)
            let configuration = SCStreamConfiguration()
            let scale = NSScreen.main?.backingScaleFactor ?? 2
            configuration.width = max(1, Int(window.frame.width * scale))
            configuration.height = max(1, Int(window.frame.height * scale))
            configuration.showsCursor = false
            configuration.captureResolution = .best

            return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
        } catch {
            return nil
        }
    }

    private func resolveCaptureTarget(targetAppPID: pid_t?) -> (pid: pid_t?, sourceApp: String) {
        if let targetAppPID,
           !isMalexPID(targetAppPID),
           let app = NSRunningApplication(processIdentifier: targetAppPID),
           !app.isTerminated
        {
            let name = (app.localizedName ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines)
            return (targetAppPID, name.isEmpty ? "Mac" : name)
        }

        if let frontmost = NSWorkspace.shared.frontmostApplication,
           !isMalexPID(frontmost.processIdentifier)
        {
            let name = (frontmost.localizedName ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines)
            return (frontmost.processIdentifier, name.isEmpty ? "Mac" : name)
        }

        if let fallbackPID = frontmostNonMalexWindowPID(),
           let app = NSRunningApplication(processIdentifier: fallbackPID)
        {
            let name = (app.localizedName ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines)
            return (fallbackPID, name.isEmpty ? "Mac" : name)
        }

        return (nil, "Mac")
    }

    private func pickCaptureWindow(from windows: [SCWindow], targetAppPID: pid_t?) -> SCWindow? {
        let candidates = windows.filter { window in
            isCapturable(window) && !isMalexOSWindow(window)
        }

        if let targetAppPID, !isMalexPID(targetAppPID) {
            let owned = candidates.filter { $0.owningApplication?.processID == targetAppPID }
            if let largest = owned.max(by: { windowArea($0) < windowArea($1) }) {
                return largest
            }
        }

        if let preferredID = frontmostNonMalexWindowID(),
           let match = candidates.first(where: { $0.windowID == preferredID })
        {
            return match
        }

        if let fallbackPID = frontmostNonMalexWindowPID() {
            let owned = candidates.filter { $0.owningApplication?.processID == fallbackPID }
            if let largest = owned.max(by: { windowArea($0) < windowArea($1) }) {
                return largest
            }
        }

        return candidates.first
    }

    private func isCapturable(_ window: SCWindow) -> Bool {
        window.isOnScreen && window.windowLayer == 0 && window.frame.width >= 40 && window.frame.height >= 40
    }

    private func windowArea(_ window: SCWindow) -> CGFloat {
        window.frame.width * window.frame.height
    }

    private func isMalexOSWindow(_ window: SCWindow) -> Bool {
        if let pid = window.owningApplication?.processID, isMalexPID(pid) {
            return true
        }
        if let bundleId = window.owningApplication?.bundleIdentifier,
           let selfBundle = Bundle.main.bundleIdentifier,
           bundleId == selfBundle
        {
            return true
        }
        let name = window.owningApplication?.applicationName.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name == "MalexOS"
    }

    private func isMalexPID(_ pid: pid_t) -> Bool {
        pid == ProcessInfo.processInfo.processIdentifier
    }

    private func frontmostNonMalexWindowID() -> CGWindowID? {
        frontmostNonMalexWindow()?.id
    }

    private func frontmostNonMalexWindowPID() -> pid_t? {
        frontmostNonMalexWindow()?.pid
    }

    private func frontmostNonMalexWindow() -> (id: CGWindowID, pid: pid_t)? {
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let info = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        for window in info {
            let layer = (window[kCGWindowLayer as String] as? NSNumber)?.intValue
                ?? (window[kCGWindowLayer as String] as? Int)
                ?? 0
            guard layer == 0 else { continue }

            let ownerPID = (window[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
                ?? (window[kCGWindowOwnerPID as String] as? pid_t)
            guard let ownerPID, !isMalexPID(ownerPID) else { continue }

            let ownerName = (window[kCGWindowOwnerName as String] as? String)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if ownerName == "MalexOS" { continue }

            let windowID: CGWindowID?
            if let number = window[kCGWindowNumber as String] as? CGWindowID {
                windowID = number
            } else if let number = window[kCGWindowNumber as String] as? Int {
                windowID = CGWindowID(number)
            } else if let number = window[kCGWindowNumber as String] as? NSNumber {
                windowID = CGWindowID(number.uint32Value)
            } else {
                windowID = nil
            }
            if let windowID {
                return (windowID, ownerPID)
            }
        }
        return nil
    }

    private func recognizeText(in image: CGImage) async -> String? {
        await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                request.usesLanguageCorrection = true
                let handler = VNImageRequestHandler(cgImage: image, options: [:])
                do {
                    try handler.perform([request])
                    let lines = (request.results ?? []).compactMap { observation in
                        observation.topCandidates(1).first?.string
                    }
                    let joined = lines.joined(separator: "\n")
                    continuation.resume(returning: joined.isEmpty ? nil : joined)
                } catch {
                    continuation.resume(returning: nil)
                }
            }
        }
    }
}
