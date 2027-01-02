import AppKit
import CoreGraphics
import Foundation
import os
import ScreenCaptureKit
import Vision

public enum ScreenCaptureFailure: Equatable, Sendable {
    case permissionDenied(detail: String)
    case staleGrantNeedsRelaunch(detail: String)
    case windowOccludedOrUnavailable(detail: String)
    case systemError(domain: String, code: Int, description: String)

    public var isPermissionIssue: Bool {
        switch self {
        case .permissionDenied, .staleGrantNeedsRelaunch:
            return true
        case .windowOccludedOrUnavailable, .systemError:
            return false
        }
    }
}

@MainActor
public final class ScreenOCRService: ScreenOCRControlling {
    private static let logger = Logger(subsystem: "app.malexos.desktop", category: "screen-ocr")

    private let api: DesktopAPIClienting
    private let permissions: PermissionChecking
    private let onSaved: (OCRDestination, String) -> Void
    private let onToast: (String) -> Void
    private let onStatusUpdated: ((DesktopStatus) -> Void)?
    private let archiveStore: SnapArchiveStore
    private let regionSelector: ScreenRegionSelector
    private let composer: SnapNoteComposerController
    private var inFlight = false
    private var ocrJob: SnapOCRJob?
    private var activeOCRResult: SnapOCRResult?
    private var lastSnapHash: UInt64?
    private var lastSnapApp: String?
    private var lastSnapAt: Date?
    private var lastClusterId: String?
    public private(set) var lastCaptureFailure: ScreenCaptureFailure?

    nonisolated public static let syncedSnapDefaultsKey = "malexos.v213.syncedSnapIds"
    private var isBackfillingSnaps = false

    public var onSnapArchiveChanged: (() -> Void)?
    public var onSnapCloudSynced: (() -> Void)?

    public init(
        api: DesktopAPIClienting,
        permissions: PermissionChecking,
        onSaved: @escaping (OCRDestination, String) -> Void = { _, _ in },
        onToast: @escaping (String) -> Void = { _ in },
        onStatusUpdated: ((DesktopStatus) -> Void)? = nil,
        archiveStore: SnapArchiveStore = .live()
    ) {
        self.api = api
        self.permissions = permissions
        self.onSaved = onSaved
        self.onToast = onToast
        self.onStatusUpdated = onStatusUpdated
        self.archiveStore = archiveStore
        self.regionSelector = ScreenRegionSelector()
        self.composer = SnapNoteComposerController()
    }

    nonisolated public static func cappedSourceApp(_ sourceApp: String) -> String {
        String(sourceApp.prefix(64))
    }

    nonisolated public static func encodeUploadJPEG(
        fromPngData pngData: Data,
        maxPixelEdge: Int = 1600,
        quality: CGFloat = 0.82
    ) -> (data: Data, width: Int, height: Int)? {
        SnapArchiveStore.encodeUploadJPEG(fromImageData: pngData, maxPixelEdge: maxPixelEdge, quality: quality)
    }

    nonisolated public static func loadSyncedSnapIDs(defaults: UserDefaults = .standard) -> Set<String> {
        let list = defaults.stringArray(forKey: syncedSnapDefaultsKey) ?? []
        return Set(list.map { $0.lowercased() })
    }

    nonisolated public static func markSnapSynced(_ id: String, defaults: UserDefaults = .standard) {
        let normalized = id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return }
        var existing = defaults.stringArray(forKey: syncedSnapDefaultsKey) ?? []
        if !existing.contains(where: { $0.lowercased() == normalized }) {
            existing.append(normalized)
            if existing.count > 200 {
                existing = Array(existing.suffix(200))
            }
            defaults.set(existing, forKey: syncedSnapDefaultsKey)
        }
    }

    nonisolated public static func unmarkSnapSynced(_ id: String, defaults: UserDefaults = .standard) {
        let normalized = id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return }
        let existing = defaults.stringArray(forKey: syncedSnapDefaultsKey) ?? []
        let filtered = existing.filter { $0.lowercased() != normalized }
        if filtered.count != existing.count {
            defaults.set(filtered, forKey: syncedSnapDefaultsKey)
        }
    }

    nonisolated public static func roundedPixelDimension(points: CGFloat, scale: CGFloat) -> Int {
        max(1, Int((points * scale).rounded()))
    }

    /// Region captures pass `captureRect` in the same top-left screen space as `SCWindow.frame`.
    /// Window captures pass `captureRect: nil` and inspect the target window only.
    nonisolated public static func containsRedactedWindow(
        windows: [(appName: String, bundleId: String?, frame: CGRect)],
        captureRect: CGRect?
    ) -> Bool {
        if let captureRect {
            return windows.contains { window in
                window.frame.intersects(captureRect)
                    && PrivacyBlacklist.isRedacted(appName: window.appName, bundleId: window.bundleId)
            }
        }
        return windows.contains { window in
            PrivacyBlacklist.isRedacted(appName: window.appName, bundleId: window.bundleId)
        }
    }

    /// Checks applications included in an `SCContentFilter` (such as from `SCContentSharingPicker`)
    /// against `PrivacyBlacklist` so one-shot picker captures keep identical privacy guarantees.
    nonisolated public static func containsRedactedApplication(
        apps: [(appName: String, bundleId: String?)]
    ) -> Bool {
        apps.contains { app in
            PrivacyBlacklist.isRedacted(appName: app.appName, bundleId: app.bundleId)
        }
    }

    /// Converts a display-local top-left `sourceRect` into the global top-left space used by `SCWindow.frame`.
    nonisolated public static func screenCaptureTopLeftRect(sourceRect: CGRect, displayFrame: CGRect) -> CGRect {
        CGRect(
            x: displayFrame.origin.x + sourceRect.origin.x,
            y: displayFrame.origin.y + sourceRect.origin.y,
            width: sourceRect.width,
            height: sourceRect.height
        )
    }

    nonisolated public static func isUserCancelledCaptureError(_ error: Error) -> Bool {
        let nsError = error as NSError
        if nsError.domain == SCStreamErrorDomain, nsError.code == SCStreamError.userStopped.rawValue {
            return true
        }
        let lower = nsError.localizedDescription.lowercased()
        return lower.contains("user cancelled") || lower.contains("user canceled")
    }

    /// Classifies ScreenCaptureKit / CoreGraphics capture errors into actionable causes
    /// instead of collapsing everything into an opaque `.failed` state.
    nonisolated public static func classifyCaptureError(
        _ error: Error,
        preflightGranted: Bool
    ) -> ScreenCaptureFailure {
        let nsError = error as NSError
        let description = nsError.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        let detail = description.isEmpty ? "\(nsError.domain) (\(nsError.code))" : "\(description) [\(nsError.domain) \(nsError.code)]"
        let lower = description.lowercased()

        if nsError.domain == SCStreamErrorDomain {
            switch nsError.code {
            case SCStreamError.userDeclined.rawValue, SCStreamError.missingEntitlements.rawValue:
                return preflightGranted
                    ? .staleGrantNeedsRelaunch(detail: detail)
                    : .permissionDenied(detail: detail)
            case SCStreamError.noCaptureSource.rawValue,
                 SCStreamError.failedToStart.rawValue,
                 SCStreamError.attemptToStartStreamState.rawValue,
                 SCStreamError.failedApplicationConnectionInvalid.rawValue,
                 SCStreamError.failedApplicationConnectionInterrupted.rawValue,
                 SCStreamError.failedNoMatchingApplicationContext.rawValue:
                return .windowOccludedOrUnavailable(detail: detail)
            default:
                break
            }
        }

        let looksLikePermission = lower.contains("declined")
            || lower.contains("not permitted")
            || lower.contains("permission")
            || lower.contains("screen recording")
            || lower.contains("tcc")
            || lower.contains("authorized")
            || lower.contains("entitlement")
        if looksLikePermission {
            return preflightGranted
                ? .staleGrantNeedsRelaunch(detail: detail)
                : .permissionDenied(detail: detail)
        }

        let looksLikeWindowIssue = lower.contains("no capture source")
            || lower.contains("occluded")
            || lower.contains("off-screen")
            || lower.contains("minimized")
            || lower.contains("window not found")
            || lower.contains("display not found")
        if looksLikeWindowIssue {
            return .windowOccludedOrUnavailable(detail: detail)
        }

        return .systemError(
            domain: nsError.domain,
            code: nsError.code,
            description: description.isEmpty ? "Unknown ScreenCaptureKit error" : description
        )
    }

    nonisolated public static func userFacingMessage(
        for failure: ScreenCaptureFailure,
        mode: SnapCaptureMode
    ) -> String {
        let target = mode == .region ? "selected region" : "frontmost window"
        switch failure {
        case .permissionDenied(let detail):
            return "Screen Recording denied (\(detail)). Enable MalexOS in System Settings → Privacy & Security → Screen & System Audio Recording (click + → /Applications/MalexOS.app if missing), then Quit & Relaunch."
        case .staleGrantNeedsRelaunch(let detail):
            return "Screen Recording permission changed or went stale (\(detail)). Click Quit & Relaunch MalexOS so macOS refreshes access."
        case .windowOccludedOrUnavailable(let detail):
            return "Could not capture the \(target) — window may be minimized, hidden, or occluded (\(detail))."
        case .systemError(let domain, let code, let description):
            return "Screen capture failed (\(domain) #\(code)): \(description)"
        }
    }

    public func captureAndOCR(destination: OCRDestination) {
        captureAndOCR(destination: destination, targetAppPID: nil)
    }

    public func captureAndOCR(destination: OCRDestination, targetAppPID: pid_t?) {
        startSnap(
            mode: .window,
            targetAppPID: targetAppPID,
            forcedDestination: SnapNoteDestination(destination)
        )
    }

    public func captureUsingDefaultDestination(targetAppPID: pid_t?) {
        captureSnap(mode: .window, targetAppPID: targetAppPID)
    }

    public func captureRegionOCR(targetAppPID: pid_t?) {
        captureSnap(mode: .region, targetAppPID: targetAppPID)
    }

    public func captureSnap(mode: SnapCaptureMode, targetAppPID: pid_t?) {
        startSnap(mode: mode, targetAppPID: targetAppPID, forcedDestination: nil)
    }

    private func startSnap(
        mode: SnapCaptureMode,
        targetAppPID: pid_t?,
        forcedDestination: SnapNoteDestination?
    ) {
        guard !inFlight else { return }
        inFlight = true
        Task { @MainActor in
            defer { self.inFlight = false }
            await ActivityScope.withUserInitiatedActivity(reason: "MalexOS Snap") {
                await self.performSnap(
                    mode: mode,
                    targetAppPID: targetAppPID,
                    forcedDestination: forcedDestination
                )
            }
        }
    }

    private func performSnap(
        mode: SnapCaptureMode,
        targetAppPID: pid_t?,
        forcedDestination: SnapNoteDestination?
    ) async {
        let preflightGranted = CGPreflightScreenCaptureAccess()

        let resolved = resolveCaptureTarget(targetAppPID: targetAppPID)
        var sourceApp = Self.cappedSourceApp(resolved.sourceApp)
        var bundleId = resolved.bundleId
        if preflightGranted, mode == .window,
           isRedactedCaptureTarget(pid: resolved.pid, appName: sourceApp, bundleId: bundleId)
        {
            onToast("Private window — snap skipped")
            return
        }

        let captureOutcome: SnapCaptureResult
        if !preflightGranted {
            // macOS 14+ SCContentSharingPicker offers an Apple-sanctioned one-shot capture
            // for both window and region snaps even before persistent Screen Recording is granted/relaunched.
            Self.logger.notice("CGPreflightScreenCaptureAccess is false; launching macOS SCContentSharingPicker for one-shot capture")
            let picked = await captureViaContentSharingPicker()
            if case .failed(let pickerFailure) = picked {
                if pickerFailure.isPermissionIssue {
                    captureOutcome = .failed(.permissionDenied(
                        detail: "CGPreflightScreenCaptureAccess returned false"
                    ))
                } else {
                    captureOutcome = .failed(pickerFailure)
                }
            } else {
                captureOutcome = picked
            }
        } else {
            let primary = await captureImage(
                mode: mode,
                targetAppPID: resolved.pid,
                preflightGranted: preflightGranted
            )
            if case .failed(let failure) = primary, failure.isPermissionIssue {
                Self.logger.warning("Persistent capture hit permission error; offering SCContentSharingPicker fallback: \(String(describing: failure), privacy: .public)")
                let fallback = await captureViaContentSharingPicker()
                switch fallback {
                case .image, .privateWindow, .cancelled:
                    captureOutcome = fallback
                case .failed:
                    captureOutcome = .failed(failure)
                }
            } else {
                captureOutcome = primary
            }
        }

        let prepared: (pngData: Data, thumbnail: NSImage, pixelWidth: Int, pixelHeight: Int, job: SnapOCRJob, skipOCR: Bool, dhash: String?, clusterId: String?)?
        switch captureOutcome {
        case .cancelled:
            return
        case .privateWindow:
            onToast("Private window — snap skipped")
            return
        case .failed(let failure):
            handleCaptureFailure(failure, mode: mode)
            return
        case .image(let captured, let pickedAppName, let pickedBundleId):
            lastCaptureFailure = nil
            if let pickedAppName, !pickedAppName.isEmpty {
                sourceApp = Self.cappedSourceApp(pickedAppName)
            }
            if let pickedBundleId {
                bundleId = pickedBundleId
            }
            let skipOCR = PrivacyBlacklist.isRedacted(appName: sourceApp, bundleId: bundleId)
            let pixelWidth = captured.width
            let pixelHeight = captured.height
            let scale = NSScreen.main?.backingScaleFactor ?? 2
            let encoded = await Task.detached(priority: .userInitiated) {
                Self.encodeSnapAssets(from: captured, maxHeightPoints: 156, scale: scale)
            }.value
            guard let encoded else {
                let failure = ScreenCaptureFailure.systemError(
                    domain: "app.malexos.desktop.snap",
                    code: -1,
                    description: "Failed to encode captured PNG image."
                )
                handleCaptureFailure(failure, mode: mode)
                return
            }
            let thumbnail = NSImage(cgImage: encoded.thumbnail, size: encoded.thumbnailSize)

            let computedHash = PerceptualDHash.compute(of: captured)
            let dhashHex = computedHash.map { PerceptualDHash.hexString($0) }
            let resolvedClusterId: String?
            if let currentHash = computedHash {
                let now = Date()
                if let prevHash = lastSnapHash,
                   let prevAt = lastSnapAt,
                   let prevCluster = lastClusterId,
                   case .sameCluster = PerceptualDHash.classify(
                       previous: prevHash,
                       current: currentHash,
                       sameApp: lastSnapApp == sourceApp,
                       elapsedSec: now.timeIntervalSince(prevAt)
                   ) {
                    resolvedClusterId = prevCluster
                } else {
                    resolvedClusterId = "cl-\(UUID().uuidString.prefix(8).lowercased())"
                }
                lastSnapHash = currentHash
                lastSnapApp = sourceApp
                lastSnapAt = now
                lastClusterId = resolvedClusterId
            } else {
                resolvedClusterId = nil
            }

            let job = SnapOCRJob()
            ocrJob = job
            activeOCRResult = nil
            if !skipOCR {
                startOCR(image: captured, job: job)
            }
            prepared = (encoded.pngData, thumbnail, pixelWidth, pixelHeight, job, skipOCR, dhashHex, resolvedClusterId)
        }

        guard let prepared else { return }
        let domain = await snapshotBrowserDomain(bundleId: bundleId)
        let pngData = prepared.pngData
        let thumbnail = prepared.thumbnail
        let pixelWidth = prepared.pixelWidth
        let pixelHeight = prepared.pixelHeight
        let job = prepared.job

        let initialDestination = forcedDestination
            ?? AppConfig.shared.ocrDefaultDestination.resolvedDestination.map(SnapNoteDestination.init)
            ?? .journal

        let session = SnapNoteComposerSession(
            thumbnail: thumbnail,
            pngData: pngData,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight,
            sourceApp: sourceApp,
            domain: domain,
            initialDestination: initialDestination,
            savePNG: true,
            ocrSkipped: prepared.skipOCR
        )

        let result = await composer.present(session: session)
        let ocrResult = activeOCRResult
        activeOCRResult = nil
        job.cancel()
        ocrJob = nil

        guard var result else { return }
        if let redactedPng = ocrResult?.redactedPngData, (ocrResult?.redactionCount ?? 0) > 0 {
            result.pngData = redactedPng
        }
        await saveSnap(
            result: result,
            sourceApp: sourceApp,
            domain: domain,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight,
            ocrBoxes: ocrResult?.boxes,
            dhash: prepared.dhash,
            clusterId: prepared.clusterId
        )
    }

    private func handleCaptureFailure(_ failure: ScreenCaptureFailure, mode: SnapCaptureMode) {
        lastCaptureFailure = failure
        permissions.recordScreenCaptureFailure(failure)
        let message = Self.userFacingMessage(for: failure, mode: mode)
        Self.logger.error("Screen capture failed (\(String(describing: failure), privacy: .public)): \(message, privacy: .public)")
        if failure.isPermissionIssue {
            permissions.openOnboarding()
        }
        onToast(message)
        NotificationCenterClient.shared.post(
            title: "MalexOS",
            body: message
        )
    }

    private func saveSnap(
        result: SnapNoteComposerResult,
        sourceApp: String,
        domain: String?,
        pixelWidth: Int,
        pixelHeight: Int,
        ocrBoxes: [NormalizedOCRBox]? = nil,
        dhash: String? = nil,
        clusterId: String? = nil
    ) async {
        var archived = false
        var savedEntry: SnapIndexEntry?
        if result.savePNG || result.draft.destination == .localOnly {
            do {
                let store = archiveStore
                let pngData = result.pngData
                let note = result.payload.indexNote
                let excerpt = result.payload.indexOCRExcerpt
                let destination = result.draft.destination.rawValue
                savedEntry = try await Task.detached(priority: .userInitiated) {
                    try store.savePNG(
                        pngData: pngData,
                        sourceApp: sourceApp,
                        domain: domain,
                        note: note,
                        ocrExcerpt: excerpt,
                        destination: destination,
                        width: pixelWidth,
                        height: pixelHeight
                    )
                }.value
                archived = true
                onSnapArchiveChanged?()
            } catch {
                NotificationCenterClient.shared.post(
                    title: "MalexOS",
                    body: "Could not save the snap on this Mac."
                )
            }
        }

        if result.draft.destination == .localOnly {
            if archived {
                onToast(HUDToastCopy.snapSaved(destination: .localOnly))
            }
            return
        }

        var textSaved = false
        if let request = result.payload.request {
            do {
                let response = try await api.postQuickAction(request)
                if let status = response.status {
                    onStatusUpdated?(status)
                }
                if !response.ok {
                    throw DesktopAPIError.badRequest(response.error ?? "Snap save failed.")
                }
                textSaved = true
                onToast(HUDToastCopy.snapSaved(destination: result.draft.destination))
                if let ocrDestination = result.draft.destination.ocrDestination {
                    let savedText = request.text ?? request.title ?? result.payload.indexNote
                    onSaved(ocrDestination, savedText)
                }
            } catch {
                NotificationCenterClient.shared.post(
                    title: "MalexOS",
                    body: error.localizedDescription
                )
                onToast(error.localizedDescription)
            }
        }

        // Sync screenshot image into MalexOS Day History (/api/desktop/snaps)
        let now = savedEntry?.createdAt ?? Date()
        let snapId = (savedEntry?.id ?? UUID().uuidString).lowercased()
        let dayDate = savedEntry?.dayDate ?? SnapArchiveStore.dayStamp(now)
        let syncedImage = await uploadSnapImageToCloud(
            id: snapId,
            dayDate: dayDate,
            capturedAt: now,
            pngData: result.pngData,
            sourceApp: sourceApp,
            domain: domain,
            note: result.payload.indexNote,
            ocrExcerpt: result.payload.indexOCRExcerpt,
            destination: result.draft.destination.rawValue,
            fallbackWidth: pixelWidth,
            fallbackHeight: pixelHeight,
            ocrBoxes: ocrBoxes,
            dhash: dhash,
            clusterId: clusterId
        )
        if syncedImage {
            onSnapCloudSynced?()
            if !textSaved {
                onToast(HUDToastCopy.snapSaved(destination: result.draft.destination))
            }
        }
    }

    private func uploadSnapImageToCloud(
        id: String,
        dayDate: String,
        capturedAt: Date,
        pngData: Data,
        sourceApp: String,
        domain: String?,
        note: String,
        ocrExcerpt: String?,
        destination: String,
        fallbackWidth: Int,
        fallbackHeight: Int,
        ocrBoxes: [NormalizedOCRBox]? = nil,
        dhash: String? = nil,
        clusterId: String? = nil
    ) async -> Bool {
        guard api.hasCredentials() else { return false }
        guard !PrivacyBlacklist.isRedacted(appName: sourceApp, bundleId: nil, domain: domain) else {
            return false
        }
        let encoded = await Task.detached(priority: .utility) {
            Self.encodeUploadJPEG(fromPngData: pngData)
        }.value
        guard let encoded else { return false }

        let req = DesktopSnapUploadRequest(
            id: id.lowercased(),
            dayDate: dayDate,
            capturedAt: MalexFormatters.formatISO8601UTC(capturedAt),
            sourceApp: Self.cappedSourceApp(sourceApp),
            domain: domain,
            note: String(note.prefix(2000)),
            ocrExcerpt: ocrExcerpt.map { String($0.prefix(2000)) },
            destination: destination,
            width: encoded.width > 0 ? encoded.width : fallbackWidth,
            height: encoded.height > 0 ? encoded.height : fallbackHeight,
            mimeType: "image/jpeg",
            imageBase64: encoded.data.base64EncodedString(),
            ocrBoxes: ocrBoxes?.isEmpty == false ? Array(ocrBoxes!.prefix(250)) : nil,
            dhash: dhash,
            clusterId: clusterId
        )
        do {
            let res = try await api.uploadSnap(req)
            if res.ok {
                Self.markSnapSynced(id)
                return true
            }
            Self.logger.warning("Snap image upload rejected: \(res.error ?? "unknown", privacy: .public)")
            return false
        } catch {
            Self.logger.warning("Snap image upload failed (will retry on backfill): \(error.localizedDescription, privacy: .public)")
            return false
        }
    }

    /// Uploads recent local non-private snaps that haven't been synced into MalexOS Day History yet.
    public func syncUnsyncedLocalSnaps(maxCount: Int = 12) {
        guard api.hasCredentials(), !isBackfillingSnaps else { return }
        isBackfillingSnaps = true
        let store = archiveStore
        let apiClient = api
        Task { @MainActor [weak self] in
            defer { self?.isBackfillingSnaps = false }
            let synced = Self.loadSyncedSnapIDs()
            let candidates = await Task.detached(priority: .utility) {
                store.recentSnaps(limit: max(1, maxCount))
            }.value.filter { entry in
                entry.destination != SnapNoteDestination.localOnly.rawValue
                    && !synced.contains(entry.id.lowercased())
                    && !PrivacyBlacklist.isRedacted(appName: entry.sourceApp, bundleId: nil, domain: entry.domain)
            }
            guard !candidates.isEmpty else { return }
            var uploadedAny = false
            for entry in candidates.reversed() {
                guard apiClient.hasCredentials() else { break }
                let jpeg = await Task.detached(priority: .utility) {
                    store.jpegDataForUpload(id: entry.id)
                }.value
                guard let jpeg else { continue }
                let req = DesktopSnapUploadRequest(
                    id: entry.id.lowercased(),
                    dayDate: entry.dayDate,
                    capturedAt: MalexFormatters.formatISO8601UTC(entry.createdAt),
                    sourceApp: Self.cappedSourceApp(entry.sourceApp),
                    domain: entry.domain,
                    note: String(entry.note.prefix(2000)),
                    ocrExcerpt: entry.ocrExcerpt.map { String($0.prefix(2000)) },
                    destination: entry.destination,
                    width: jpeg.width > 0 ? jpeg.width : entry.width,
                    height: jpeg.height > 0 ? jpeg.height : entry.height,
                    mimeType: "image/jpeg",
                    imageBase64: jpeg.data.base64EncodedString()
                )
                do {
                    let res = try await apiClient.uploadSnap(req)
                    if res.ok {
                        Self.markSnapSynced(entry.id)
                        uploadedAny = true
                    }
                } catch {
                    Self.logger.warning("Local snap backfill failed for \(entry.id, privacy: .public): \(error.localizedDescription, privacy: .public)")
                    break
                }
            }
            if uploadedAny {
                self?.onSnapCloudSynced?()
            }
        }
    }

    private func captureImage(
        mode: SnapCaptureMode,
        targetAppPID: pid_t?,
        preflightGranted: Bool
    ) async -> SnapCaptureResult {
        if mode == .region {
            guard let selection = await regionSelector.selectRegion() else { return .cancelled }
            return await captureRegionImage(selection, preflightGranted: preflightGranted)
        }
        return await captureWindowImage(targetAppPID: targetAppPID, preflightGranted: preflightGranted)
    }

    private func snapshotBrowserDomain(bundleId: String?) async -> String? {
        guard BrowserDomainReader.isSupportedBrowser(bundleId: bundleId), let bundleId else {
            return nil
        }
        let context = await withCheckedContinuation { (continuation: CheckedContinuation<BrowserTelemetryContext, Never>) in
            DispatchQueue.global(qos: .userInitiated).async {
                continuation.resume(returning: BrowserDomainReader.readBrowserInfo(bundleId: bundleId))
            }
        }
        if context.isPrivate { return nil }
        if PrivacyBlacklist.isRedacted(domain: context.domain) { return nil }
        return context.domain
    }

    private func startOCR(image: CGImage, job: SnapOCRJob) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let result = job.recognize(image)
            Task { @MainActor in
                guard let self, self.ocrJob === job, !job.isCancelled else { return }
                self.activeOCRResult = result
                self.composer.updateOCR(text: result?.text)
            }
        }
    }

    /// Captures a dragged region from the selected display. Never substitutes another display.
    private func captureRegionImage(
        _ selection: ScreenRegionSelection,
        preflightGranted: Bool
    ) async -> SnapCaptureResult {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let display = content.displays.first(where: { $0.displayID == selection.displayID }) else {
                return .failed(.windowOccludedOrUnavailable(detail: "Selected display \(selection.displayID) not found"))
            }

            let captureRect = Self.screenCaptureTopLeftRect(
                sourceRect: selection.sourceRect,
                displayFrame: display.frame
            )
            let windowsOnDisplay = content.windows.compactMap { window -> (appName: String, bundleId: String?, frame: CGRect)? in
                guard !isMalexOSWindow(window) else { return nil }
                guard window.frame.width > 0, window.frame.height > 0 else { return nil }
                guard window.windowLayer == 0 else { return nil }
                guard window.frame.intersects(display.frame) else { return nil }
                return (
                    appName: window.owningApplication?.applicationName ?? "",
                    bundleId: window.owningApplication?.bundleIdentifier,
                    frame: window.frame
                )
            }
            if Self.containsRedactedWindow(windows: windowsOnDisplay, captureRect: captureRect) {
                return .privateWindow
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
            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
            return .image(image, appName: nil, bundleId: nil)
        } catch {
            if Self.isUserCancelledCaptureError(error) {
                return .cancelled
            }
            return .failed(Self.classifyCaptureError(error, preflightGranted: preflightGranted))
        }
    }

    /// Captures one in-memory image of the target or frontmost non-MalexOS window.
    private func captureWindowImage(
        targetAppPID: pid_t?,
        preflightGranted: Bool
    ) async -> SnapCaptureResult {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
            guard let window = pickCaptureWindow(from: content.windows, targetAppPID: targetAppPID) else {
                return .failed(.windowOccludedOrUnavailable(detail: "No on-screen non-MalexOS window available"))
            }
            if isRedactedSCWindow(window) {
                return .privateWindow
            }

            let filter = SCContentFilter(desktopIndependentWindow: window)
            let configuration = SCStreamConfiguration()
            let scale = NSScreen.main?.backingScaleFactor ?? 2
            configuration.width = max(1, Int(window.frame.width * scale))
            configuration.height = max(1, Int(window.frame.height * scale))
            configuration.showsCursor = false
            configuration.captureResolution = .best

            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
            return .image(
                image,
                appName: window.owningApplication?.applicationName,
                bundleId: window.owningApplication?.bundleIdentifier
            )
        } catch {
            if Self.isUserCancelledCaptureError(error) {
                return .cancelled
            }
            return .failed(Self.classifyCaptureError(error, preflightGranted: preflightGranted))
        }
    }

    /// macOS 14+ system content-sharing picker fallback when persistent Screen Recording is not yet active.
    /// Excludes MalexOS + running PrivacyBlacklist apps and re-verifies `filter.includedApplications` before capture.
    private func captureViaContentSharingPicker() async -> SnapCaptureResult {
        let excludedBundleIDs = buildPickerExcludedBundleIDs()
        let session = ContentSharingPickerSession(excludedBundleIDs: excludedBundleIDs)
        switch await session.pickFilter() {
        case .cancelled:
            return .cancelled
        case .failed(let error):
            if Self.isUserCancelledCaptureError(error) {
                return .cancelled
            }
            return .failed(Self.classifyCaptureError(error, preflightGranted: false))
        case .selected(let filter):
            var primaryAppName: String?
            var primaryBundleId: String?
            if #available(macOS 15.2, *) {
                let includedApps = filter.includedApplications.map {
                    (appName: $0.applicationName, bundleId: $0.bundleIdentifier as String?)
                }
                if Self.containsRedactedApplication(apps: includedApps) {
                    return .privateWindow
                }
                let primaryApp = filter.includedApplications.first {
                    $0.bundleIdentifier != Bundle.main.bundleIdentifier
                }
                primaryAppName = primaryApp?.applicationName
                primaryBundleId = primaryApp?.bundleIdentifier
            }
            do {
                let configuration = SCStreamConfiguration()
                let scale = CGFloat(max(filter.pointPixelScale, Float(NSScreen.main?.backingScaleFactor ?? 2)))
                let rect = filter.contentRect
                if rect.width >= 1, rect.height >= 1 {
                    configuration.width = Self.roundedPixelDimension(points: rect.width, scale: scale)
                    configuration.height = Self.roundedPixelDimension(points: rect.height, scale: scale)
                }
                configuration.showsCursor = false
                configuration.captureResolution = .best
                let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration)
                return .image(
                    image,
                    appName: primaryAppName,
                    bundleId: primaryBundleId
                )
            } catch {
                if Self.isUserCancelledCaptureError(error) {
                    return .cancelled
                }
                return .failed(Self.classifyCaptureError(error, preflightGranted: false))
            }
        }
    }

    private func buildPickerExcludedBundleIDs() -> [String] {
        var ids = Set<String>()
        if let selfId = Bundle.main.bundleIdentifier {
            ids.insert(selfId)
        }
        for app in NSWorkspace.shared.runningApplications {
            guard let bundleId = app.bundleIdentifier, !bundleId.isEmpty else { continue }
            if PrivacyBlacklist.isRedacted(appName: app.localizedName, bundleId: bundleId) {
                ids.insert(bundleId)
            }
        }
        return Array(ids)
    }

    private func resolveCaptureTarget(targetAppPID: pid_t?) -> (pid: pid_t?, sourceApp: String, bundleId: String?) {
        if let targetAppPID,
           !isMalexPID(targetAppPID),
           let app = NSRunningApplication(processIdentifier: targetAppPID),
           !app.isTerminated
        {
            let name = (app.localizedName ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines)
            return (targetAppPID, name.isEmpty ? "Mac" : name, app.bundleIdentifier)
        }

        if let frontmost = NSWorkspace.shared.frontmostApplication,
           !isMalexPID(frontmost.processIdentifier)
        {
            let name = (frontmost.localizedName ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines)
            return (frontmost.processIdentifier, name.isEmpty ? "Mac" : name, frontmost.bundleIdentifier)
        }

        if let fallbackPID = frontmostNonMalexWindowPID(),
           let app = NSRunningApplication(processIdentifier: fallbackPID)
        {
            let name = (app.localizedName ?? "Mac").trimmingCharacters(in: .whitespacesAndNewlines)
            return (fallbackPID, name.isEmpty ? "Mac" : name, app.bundleIdentifier)
        }

        return (nil, "Mac", nil)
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

        let fallback = candidates.filter { !isRedactedSCWindow($0) }

        if let preferredID = frontmostNonMalexWindowID(),
           let match = fallback.first(where: { $0.windowID == preferredID })
        {
            return match
        }

        if let fallbackPID = frontmostNonMalexWindowPID() {
            let owned = fallback.filter { $0.owningApplication?.processID == fallbackPID }
            if let largest = owned.max(by: { windowArea($0) < windowArea($1) }) {
                return largest
            }
        }

        return fallback.first
    }

    private func isRedactedCaptureTarget(pid: pid_t?, appName: String, bundleId: String?) -> Bool {
        if PrivacyBlacklist.isRedacted(appName: appName, bundleId: bundleId) {
            return true
        }
        guard let pid, !isMalexPID(pid), let app = NSRunningApplication(processIdentifier: pid) else {
            return false
        }
        return PrivacyBlacklist.isRedacted(appName: app.localizedName, bundleId: app.bundleIdentifier)
    }

    private func isRedactedSCWindow(_ window: SCWindow) -> Bool {
        Self.containsRedactedWindow(
            windows: [(
                appName: window.owningApplication?.applicationName ?? "",
                bundleId: window.owningApplication?.bundleIdentifier,
                frame: window.frame
            )],
            captureRect: nil
        )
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

    nonisolated private static func pngData(from image: CGImage) -> Data? {
        let rep = NSBitmapImageRep(cgImage: image)
        return rep.representation(using: .png, properties: [:])
    }

    nonisolated private static func encodeSnapAssets(
        from image: CGImage,
        maxHeightPoints: CGFloat,
        scale: CGFloat
    ) -> EncodedSnapAssets? {
        guard let pngData = pngData(from: image) else { return nil }
        let thumb = downscaledThumbnailImage(from: image, maxHeightPoints: maxHeightPoints, scale: scale)
        return EncodedSnapAssets(pngData: pngData, thumbnail: thumb.image, thumbnailSize: thumb.size)
    }

    nonisolated private static func downscaledThumbnailImage(
        from image: CGImage,
        maxHeightPoints: CGFloat,
        scale: CGFloat
    ) -> (image: CGImage, size: NSSize) {
        let srcW = CGFloat(image.width)
        let srcH = CGFloat(image.height)
        let maxPixelHeight = max(1, maxHeightPoints * max(scale, 1))
        let factor = min(1, maxPixelHeight / max(srcH, 1))
        let dstW = max(1, Int((srcW * factor).rounded()))
        let dstH = max(1, Int((srcH * factor).rounded()))

        let colorSpace = image.colorSpace ?? CGColorSpaceCreateDeviceRGB()
        guard let context = CGContext(
            data: nil,
            width: dstW,
            height: dstH,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return (image, NSSize(width: srcW / max(scale, 1), height: srcH / max(scale, 1)))
        }
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: dstW, height: dstH))
        let scaled = context.makeImage() ?? image
        let pointWidth = CGFloat(dstW) / max(scale, 1)
        let pointHeight = CGFloat(dstH) / max(scale, 1)
        return (scaled, NSSize(width: pointWidth, height: min(maxHeightPoints, pointHeight)))
    }
}

private enum SnapCaptureResult {
    case image(CGImage, appName: String?, bundleId: String?)
    case cancelled
    case privateWindow
    case failed(ScreenCaptureFailure)
}

private enum ContentSharingPickerOutcome {
    case selected(SCContentFilter)
    case cancelled
    case failed(Error)
}

@MainActor
private final class ContentSharingPickerSession: NSObject, SCContentSharingPickerObserver {
    private let excludedBundleIDs: [String]
    private var continuation: CheckedContinuation<ContentSharingPickerOutcome, Never>?

    init(excludedBundleIDs: [String]) {
        self.excludedBundleIDs = excludedBundleIDs
        super.init()
    }

    func pickFilter() async -> ContentSharingPickerOutcome {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            let picker = SCContentSharingPicker.shared
            var config = SCContentSharingPickerConfiguration()
            config.allowedPickerModes = [.singleWindow]
            config.allowsChangingSelectedContent = false
            config.excludedBundleIDs = excludedBundleIDs
            picker.defaultConfiguration = config
            picker.add(self)
            picker.isActive = true
            picker.present(using: .window)
        }
    }

    private func finish(_ outcome: ContentSharingPickerOutcome) {
        guard let continuation else { return }
        self.continuation = nil
        let picker = SCContentSharingPicker.shared
        picker.remove(self)
        picker.isActive = false
        continuation.resume(returning: outcome)
    }

    nonisolated func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didUpdateWith filter: SCContentFilter,
        for stream: SCStream?
    ) {
        Task { @MainActor in
            self.finish(.selected(filter))
        }
    }

    nonisolated func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didCancelFor stream: SCStream?
    ) {
        Task { @MainActor in
            self.finish(.cancelled)
        }
    }

    nonisolated func contentSharingPickerStartDidFailWithError(_ error: Error) {
        Task { @MainActor in
            self.finish(.failed(error))
        }
    }
}

private struct EncodedSnapAssets: @unchecked Sendable {
    let pngData: Data
    let thumbnail: CGImage
    let thumbnailSize: NSSize
}

private final class SnapOCRJob: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    private var request: VNRecognizeTextRequest?

    var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let request = self.request
        lock.unlock()
        request?.cancel()
    }

    func recognize(_ image: CGImage) -> SnapOCRResult? {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        lock.lock()
        if cancelled {
            lock.unlock()
            return nil
        }
        self.request = request
        lock.unlock()

        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        do {
            try handler.perform([request])
            if isCancelled { return nil }
            let results = request.results ?? []
            let redacted = SnapPrivacyRedactor.redact(image: image, observations: results)
            let redactedPng: Data? = redacted.redactionCount > 0
                ? NSBitmapImageRep(cgImage: redacted.image).representation(using: .png, properties: [:])
                : nil
            return SnapOCRResult(
                text: redacted.redactedText.isEmpty ? nil : redacted.redactedText,
                boxes: redacted.boxes,
                redactedPngData: redactedPng,
                redactionCount: redacted.redactionCount
            )
        } catch {
            return nil
        }
    }
}

private struct SnapOCRResult: Sendable {
    let text: String?
    let boxes: [NormalizedOCRBox]
    let redactedPngData: Data?
    let redactionCount: Int
}
