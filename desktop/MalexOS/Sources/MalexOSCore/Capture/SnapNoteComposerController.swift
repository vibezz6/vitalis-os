import AppKit
import SwiftUI

public enum SnapNoteDestination: String, Sendable, CaseIterable, Equatable {
    case journal
    case vault
    case task
    case scratchpad
    case localOnly

    public init(_ destination: OCRDestination) {
        switch destination {
        case .journal: self = .journal
        case .vault: self = .vault
        case .task: self = .task
        }
    }

    public var ocrDestination: OCRDestination? {
        switch self {
        case .journal: return .journal
        case .vault: return .vault
        case .task: return .task
        case .scratchpad, .localOnly: return nil
        }
    }

    public var pillTitle: String {
        switch self {
        case .journal: return "⌘1 Journal"
        case .vault: return "⌘2 Vault"
        case .task: return "⌘3 Task"
        case .scratchpad: return "⌘4 Scratch"
        case .localOnly: return "⌘5 Local"
        }
    }
}

public struct SnapNoteDraft: Equatable, Sendable {
    public var note: String
    public var tags: [String]
    public var includeOCR: Bool
    public var ocrText: String?
    public var destination: SnapNoteDestination
    public var sourceApp: String
    public var domain: String?
    public var pixelWidth: Int
    public var pixelHeight: Int

    public init(
        note: String,
        tags: [String] = [],
        includeOCR: Bool,
        ocrText: String?,
        destination: SnapNoteDestination,
        sourceApp: String,
        domain: String? = nil,
        pixelWidth: Int,
        pixelHeight: Int
    ) {
        self.note = note
        self.tags = tags
        self.includeOCR = includeOCR
        self.ocrText = ocrText
        self.destination = destination
        self.sourceApp = sourceApp
        self.domain = domain
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
    }
}

public struct SnapNotePayload: Equatable, Sendable {
    public var request: QuickActionRequest?
    public var indexNote: String
    public var indexOCRExcerpt: String?

    public init(request: QuickActionRequest?, indexNote: String, indexOCRExcerpt: String?) {
        self.request = request
        self.indexNote = indexNote
        self.indexOCRExcerpt = indexOCRExcerpt
    }
}

public enum SnapNoteComposer {
    public static let journalLimit = 600
    public static let vaultNotesLimit = 4000
    public static let vaultTitleLimit = 200
    public static let taskTitleLimit = 200
    public static let scratchpadLimit = 2000
    public static let sourceAppLimit = 64
    public static let tagChips = ["#work", "#idea", "#bug", "#ref", "#whoop"]

    public static func appendTag(_ tag: String, to note: String) -> String {
        let normalized = normalizedTag(tag)
        guard !normalized.isEmpty else { return note }
        let tokens = note.split(whereSeparator: { $0.isWhitespace }).map(String.init)
        if tokens.contains(where: { $0.caseInsensitiveCompare(normalized) == .orderedSame }) {
            return note
        }
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return normalized
        }
        return trimmed + " " + normalized
    }

    public static func compose(_ draft: SnapNoteDraft) -> SnapNotePayload? {
        let sourceApp = capUTF16(
            draft.sourceApp.trimmingCharacters(in: .whitespacesAndNewlines),
            limit: sourceAppLimit
        )
        let resolvedApp = sourceApp.isEmpty ? "Mac" : sourceApp
        let note = mergedNote(draft)
        let ocr = includedOCR(draft)
        let fallback = "Snap from \(resolvedApp) · \(draft.pixelWidth)×\(draft.pixelHeight)"
        let indexNote = note.isEmpty ? (ocr ?? fallback) : note
        let excerpt = ocr.map { capUTF16($0, limit: SnapArchiveStore.ocrExcerptLimit) }

        switch draft.destination {
        case .localOnly:
            return SnapNotePayload(request: nil, indexNote: indexNote, indexOCRExcerpt: excerpt)
        case .journal:
            let text = journalText(note: note, ocr: ocr, fallback: fallback, sourceApp: resolvedApp)
            guard !text.isEmpty else { return nil }
            return SnapNotePayload(
                request: QuickActionRequest(
                    action: "journal_ocr",
                    text: text,
                    source_app: resolvedApp
                ),
                indexNote: indexNote,
                indexOCRExcerpt: excerpt
            )
        case .vault:
            let title = vaultTitle(note: note, ocr: ocr, fallback: fallback)
            let notes = vaultNotes(note: note, ocr: ocr, fallback: fallback, sourceApp: resolvedApp)
            guard !title.isEmpty else { return nil }
            let url = draft.domain.flatMap { domain -> String? in
                let trimmed = domain.trimmingCharacters(in: .whitespacesAndNewlines)
                return trimmed.isEmpty ? nil : "https://\(trimmed)"
            }
            return SnapNotePayload(
                request: QuickActionRequest(
                    action: "vault_ocr",
                    kind: "reference",
                    title: title,
                    notes: notes,
                    url: url,
                    source_app: resolvedApp
                ),
                indexNote: indexNote,
                indexOCRExcerpt: excerpt
            )
        case .task:
            let title = taskTitle(note: note, ocr: ocr, fallback: fallback)
            guard !title.isEmpty else { return nil }
            return SnapNotePayload(
                request: QuickActionRequest(action: "capture_task", title: title),
                indexNote: indexNote,
                indexOCRExcerpt: excerpt
            )
        case .scratchpad:
            let text = scratchpadText(note: note, ocr: ocr, fallback: fallback)
            guard !text.isEmpty else { return nil }
            return SnapNotePayload(
                request: QuickActionRequest(action: "append_scratchpad", text: text),
                indexNote: indexNote,
                indexOCRExcerpt: excerpt
            )
        }
    }

    public static func capUTF16(_ text: String, limit: Int) -> String {
        guard limit > 0 else { return "" }
        guard text.utf16.count > limit else { return text }
        var utf16Count = 0
        var end = text.startIndex
        for index in text.indices {
            let next = text.index(after: index)
            let unitCount = text[index..<next].utf16.count
            if utf16Count + unitCount > limit { break }
            utf16Count += unitCount
            end = next
        }
        return String(text[..<end]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func mergedNote(_ draft: SnapNoteDraft) -> String {
        var note = draft.note.trimmingCharacters(in: .whitespacesAndNewlines)
        for tag in draft.tags {
            note = appendTag(tag, to: note)
        }
        return note
    }

    private static func includedOCR(_ draft: SnapNoteDraft) -> String? {
        guard draft.includeOCR else { return nil }
        guard let raw = draft.ocrText else { return nil }
        return OCRTextSanitizer.sanitize(raw)
    }

    private static func journalText(note: String, ocr: String?, fallback: String, sourceApp: String) -> String {
        var parts: [String] = []
        let noteLine = singleLine(note)
        if !noteLine.isEmpty { parts.append(noteLine) }
        if let ocr {
            let ocrLine = singleLine(ocr)
            if !ocrLine.isEmpty { parts.append(ocrLine) }
        }
        var text = parts.joined(separator: " · ")
        if text.isEmpty { text = fallback }
        let reserved = reservedSourceSuffix(text: text, sourceApp: sourceApp, limit: journalLimit)
        return capUTF16(text, limit: reserved)
    }

    private static func vaultTitle(note: String, ocr: String?, fallback: String) -> String {
        let first = firstLine(note) ?? firstLine(ocr ?? "") ?? fallback
        return capUTF16(first, limit: vaultTitleLimit)
    }

    private static func vaultNotes(note: String, ocr: String?, fallback: String, sourceApp: String) -> String {
        var chunks: [String] = []
        if !note.isEmpty { chunks.append(note) }
        if let ocr, !ocr.isEmpty { chunks.append(ocr) }
        var notes = chunks.joined(separator: "\n\n")
        if notes.isEmpty { notes = fallback }
        let reserved = reservedSourceSuffix(text: notes, sourceApp: sourceApp, limit: vaultNotesLimit)
        return capUTF16(notes, limit: reserved)
    }

    private static func taskTitle(note: String, ocr: String?, fallback: String) -> String {
        let title: String
        if !note.isEmpty, let ocr, !ocr.isEmpty {
            title = "\(singleLine(note)) · \(singleLine(ocr))"
        } else if !note.isEmpty {
            title = singleLine(note)
        } else if let ocr, !ocr.isEmpty {
            title = firstLine(ocr) ?? fallback
        } else {
            title = fallback
        }
        return capUTF16(title, limit: taskTitleLimit)
    }

    private static func scratchpadText(note: String, ocr: String?, fallback: String) -> String {
        var chunks: [String] = []
        if !note.isEmpty { chunks.append(note) }
        if let ocr, !ocr.isEmpty { chunks.append(ocr) }
        let text = chunks.isEmpty ? fallback : chunks.joined(separator: "\n")
        return capUTF16(text, limit: scratchpadLimit)
    }

    /// Zod `.max()` counts UTF-16 units. Reserve the server-side ` · sourceApp` suffix when it will be appended.
    private static func reservedSourceSuffix(text: String, sourceApp: String, limit: Int) -> Int {
        guard !sourceApp.isEmpty else { return limit }
        if text.contains(sourceApp) { return limit }
        let suffix = " · \(sourceApp)"
        return max(1, limit - suffix.utf16.count)
    }

    private static func singleLine(_ text: String) -> String {
        text
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func firstLine(_ text: String) -> String? {
        text
            .split(separator: "\n", omittingEmptySubsequences: true)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
    }

    private static func normalizedTag(_ tag: String) -> String {
        let trimmed = tag.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        return trimmed.hasPrefix("#") ? trimmed : "#\(trimmed)"
    }
}

public struct SnapNoteComposerSession {
    public var thumbnail: NSImage
    public var pngData: Data
    public var pixelWidth: Int
    public var pixelHeight: Int
    public var sourceApp: String
    public var domain: String?
    public var initialDestination: SnapNoteDestination
    public var savePNG: Bool
    public var ocrSkipped: Bool

    public init(
        thumbnail: NSImage,
        pngData: Data,
        pixelWidth: Int,
        pixelHeight: Int,
        sourceApp: String,
        domain: String?,
        initialDestination: SnapNoteDestination = .journal,
        savePNG: Bool = true,
        ocrSkipped: Bool = false
    ) {
        self.thumbnail = thumbnail
        self.pngData = pngData
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
        self.sourceApp = sourceApp
        self.domain = domain
        self.initialDestination = initialDestination
        self.savePNG = savePNG
        self.ocrSkipped = ocrSkipped
    }
}

public struct SnapNoteComposerResult {
    public var draft: SnapNoteDraft
    public var payload: SnapNotePayload
    public var savePNG: Bool
    public var pngData: Data

    public init(draft: SnapNoteDraft, payload: SnapNotePayload, savePNG: Bool, pngData: Data) {
        self.draft = draft
        self.payload = payload
        self.savePNG = savePNG
        self.pngData = pngData
    }
}

public final class KeyableSnapComposerPanel: NSPanel {
    var onCancelOperation: (() -> Void)?

    public override var canBecomeKey: Bool { true }
    public override var canBecomeMain: Bool { false }

    public override func cancelOperation(_ sender: Any?) {
        onCancelOperation?()
    }
}

@MainActor
final class SnapNoteComposerModel: ObservableObject {
    @Published var note: String = ""
    @Published var destination: SnapNoteDestination = .journal
    @Published var includeOCR: Bool = false
    @Published var ocrText: String?
    @Published var ocrInFlight: Bool = true
    @Published var savePNG: Bool = true
    @Published var fillThumbnail: Bool = false
    @Published var ocrExpanded: Bool = true
    @Published var thumbnail: NSImage?
    @Published var copiedImage: Bool = false
    @Published var copiedOCR: Bool = false

    var pngData: Data?
    var pixelWidth: Int = 0
    var pixelHeight: Int = 0
    var sourceApp: String = "Mac"
    var domain: String?

    var sourceBadge: String {
        if let domain, !domain.isEmpty {
            return "\(sourceApp) · \(domain)"
        }
        return sourceApp
    }

    var pixelBadge: String {
        "\(pixelWidth)×\(pixelHeight) px"
    }

    var draft: SnapNoteDraft {
        SnapNoteDraft(
            note: note,
            tags: [],
            includeOCR: includeOCR,
            ocrText: ocrText,
            destination: destination,
            sourceApp: sourceApp,
            domain: domain,
            pixelWidth: pixelWidth,
            pixelHeight: pixelHeight
        )
    }

    var canSave: Bool {
        SnapNoteComposer.compose(draft) != nil
    }

    func applyOCR(_ text: String?) {
        ocrInFlight = false
        let sanitized = text.flatMap { OCRTextSanitizer.sanitize($0) }
        ocrText = sanitized
        includeOCR = sanitized != nil
        if sanitized == nil {
            ocrExpanded = false
        }
    }

    func dropPixels() {
        thumbnail = nil
        pngData = nil
    }
}

/// Floating 480pt Obsidian Snap & Quick Note composer.
@MainActor
public final class SnapNoteComposerController {
    private var panel: KeyableSnapComposerPanel?
    private var keyMonitor: Any?
    private var continuation: CheckedContinuation<SnapNoteComposerResult?, Never>?
    private let model = SnapNoteComposerModel()
    private var pendingOCR: (finished: Bool, text: String?)?

    public init() {}

    nonisolated public static func composerSize(visibleFrame: CGRect) -> CGSize {
        let width: CGFloat = 480
        let height = min(620, max(520, visibleFrame.height - 24))
        return CGSize(width: width, height: min(height, visibleFrame.height))
    }

    nonisolated public static func composerOrigin(size: CGSize, visibleFrame: CGRect) -> CGPoint {
        let x = visibleFrame.midX - size.width / 2
        let y = visibleFrame.midY - size.height / 2
        let clampedX = min(max(x, visibleFrame.minX), visibleFrame.maxX - size.width)
        let clampedY = min(max(y, visibleFrame.minY), visibleFrame.maxY - size.height)
        return CGPoint(x: clampedX, y: clampedY)
    }

    public func present(session: SnapNoteComposerSession) async -> SnapNoteComposerResult? {
        dismiss(result: nil)
        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            self.presentPanel(session: session)
        }
    }

    public func updateOCR(text: String?) {
        if panel == nil {
            pendingOCR = (true, text)
            return
        }
        model.applyOCR(text)
    }

    public func dismiss(result: SnapNoteComposerResult?) {
        removeMonitor()
        panel?.orderOut(nil)
        panel = nil
        pendingOCR = nil
        model.dropPixels()
        if let continuation {
            self.continuation = nil
            continuation.resume(returning: result)
        }
    }

    private func presentPanel(session: SnapNoteComposerSession) {
        model.note = ""
        model.destination = session.initialDestination
        model.includeOCR = false
        model.ocrText = nil
        model.ocrInFlight = !session.ocrSkipped
        model.savePNG = session.savePNG
        model.fillThumbnail = false
        model.ocrExpanded = !session.ocrSkipped
        if session.ocrSkipped {
            model.applyOCR(nil)
        } else if let pendingOCR, pendingOCR.finished {
            model.applyOCR(pendingOCR.text)
            self.pendingOCR = nil
        }
        model.thumbnail = session.thumbnail
        model.pngData = session.pngData
        model.pixelWidth = session.pixelWidth
        model.pixelHeight = session.pixelHeight
        model.sourceApp = session.sourceApp
        model.domain = session.domain
        model.copiedImage = false
        model.copiedOCR = false

        let screen = screenContainingMouse() ?? NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let size = Self.composerSize(visibleFrame: visible)
        let origin = Self.composerOrigin(size: size, visibleFrame: visible)

        let panel = KeyableSnapComposerPanel(
            contentRect: NSRect(origin: origin, size: size),
            styleMask: [.borderless, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        panel.isReleasedWhenClosed = false
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.onCancelOperation = { [weak self] in
            self?.dismiss(result: nil)
        }

        let root = SnapNoteComposerView(
            model: model,
            onCopyImage: { [weak self] in
                self?.copyImage()
            },
            onCopyOCR: { [weak self] in
                self?.copyOCR()
            },
            onSave: { [weak self] in
                self?.save()
            },
            onCancel: { [weak self] in
                self?.dismiss(result: nil)
            }
        )
        let hosting = NSHostingView(rootView: root)
        hosting.frame = NSRect(origin: .zero, size: size)
        panel.contentView = hosting
        panel.setFrame(NSRect(origin: origin, size: size), display: true)

        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
        self.panel = panel
        observeKeys()
    }

    private func save() {
        guard let payload = SnapNoteComposer.compose(model.draft),
              let pngData = model.pngData
        else { return }
        let result = SnapNoteComposerResult(
            draft: model.draft,
            payload: payload,
            savePNG: model.savePNG,
            pngData: pngData
        )
        dismiss(result: result)
    }

    private func copyImage() {
        guard let pngData = model.pngData else { return }
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setData(pngData, forType: .png)
        if let image = model.thumbnail {
            pasteboard.writeObjects([image])
        }
        model.copiedImage = true
    }

    private func copyOCR() {
        guard let text = model.ocrText, !text.isEmpty else { return }
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
        model.copiedOCR = true
    }

    private func removeMonitor() {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
    }

    private func observeKeys() {
        removeMonitor()
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, self.panel?.isKeyWindow == true else { return event }
            if event.keyCode == 53 {
                self.dismiss(result: nil)
                return nil
            }
            let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            guard modifiers.contains(.command) else { return event }
            if event.keyCode == 36 || event.keyCode == 76 {
                self.save()
                return nil
            }
            switch event.charactersIgnoringModifiers {
            case "1":
                self.model.destination = .journal
                return nil
            case "2":
                self.model.destination = .vault
                return nil
            case "3":
                self.model.destination = .task
                return nil
            case "4":
                self.model.destination = .scratchpad
                return nil
            case "5":
                self.model.destination = .localOnly
                return nil
            default:
                return event
            }
        }
    }

    private func screenContainingMouse() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { screen in
            NSMouseInRect(mouse, screen.frame, false)
        }
    }
}

private struct SnapNoteComposerView: View {
    @ObservedObject var model: SnapNoteComposerModel
    var onCopyImage: () -> Void
    var onCopyOCR: () -> Void
    var onSave: () -> Void
    var onCancel: () -> Void

    @FocusState private var noteFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            thumbnailWell
            sourceRow
            noteField
            tagRow
            ocrSection
            destinationRow
            actionRow
        }
        .padding(14)
        .frame(width: 480, alignment: .topLeading)
        .background(ObsidianTokens.surface)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(ObsidianTokens.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .onAppear {
            noteFocused = true
        }
    }

    private var thumbnailWell: some View {
        ZStack {
            ObsidianTokens.surfaceLow
            if let thumbnail = model.thumbnail {
                Image(nsImage: thumbnail)
                    .resizable()
                    .aspectRatio(contentMode: model.fillThumbnail ? .fill : .fit)
                    .frame(maxWidth: 452, maxHeight: 156)
                    .clipped()
            }
        }
        .frame(width: 452, height: 156)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
        .contentShape(Rectangle())
        .onTapGesture {
            model.fillThumbnail.toggle()
        }
    }

    private var sourceRow: some View {
        HStack(spacing: 8) {
            Text(model.sourceBadge)
                .font(.system(size: 11))
                .foregroundStyle(ObsidianTokens.mutedText)
                .lineLimit(1)
            Text(model.pixelBadge)
                .font(.system(size: 11, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.mutedText)
            Spacer(minLength: 0)
            Button(model.copiedImage ? "Copied" : "Copy Image", action: onCopyImage)
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            Toggle("Save PNG", isOn: $model.savePNG)
                .toggleStyle(.switch)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.secondaryText)
                .controlSize(.mini)
        }
    }

    private var noteField: some View {
        ZStack(alignment: .topLeading) {
            if model.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text("Add a quick note…")
                    .font(.system(size: 14))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 8)
                    .allowsHitTesting(false)
            }
            TextEditor(text: $model.note)
                .font(.system(size: 14))
                .foregroundStyle(ObsidianTokens.primaryText)
                .scrollContentBackground(.hidden)
                .focused($noteFocused)
                .frame(minHeight: 64, maxHeight: 96)
        }
        .padding(4)
        .background(ObsidianTokens.surfaceLow)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var tagRow: some View {
        HStack(spacing: 6) {
            ForEach(SnapNoteComposer.tagChips, id: \.self) { tag in
                Button(tag) {
                    model.note = SnapNoteComposer.appendTag(tag, to: model.note)
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
            Spacer(minLength: 0)
        }
    }

    private var ocrSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                model.ocrExpanded.toggle()
            } label: {
                HStack(spacing: 6) {
                    Text(model.ocrExpanded ? "▾" : "▸")
                        .font(.system(size: 11, weight: .medium))
                    Text("Detected OCR text")
                        .font(.system(size: 12, weight: .medium))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(ObsidianTokens.mutedText)
            }
            .buttonStyle(.plain)

            if model.ocrExpanded {
                if model.ocrInFlight {
                    Text("Reading text…")
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                } else if let ocr = model.ocrText, !ocr.isEmpty {
                    Text(ocr)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                        .lineLimit(4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    HStack(spacing: 8) {
                        Toggle("Include OCR", isOn: $model.includeOCR)
                            .toggleStyle(.switch)
                            .font(.system(size: 11, weight: .medium))
                            .controlSize(.mini)
                        Spacer(minLength: 0)
                        Button(model.copiedOCR ? "Copied" : "Copy OCR", action: onCopyOCR)
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    }
                } else {
                    Text("No readable text")
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    Toggle("Include OCR", isOn: $model.includeOCR)
                        .toggleStyle(.switch)
                        .font(.system(size: 11, weight: .medium))
                        .controlSize(.mini)
                        .disabled(true)
                }
            }
        }
    }

    private var destinationRow: some View {
        ObsidianSegmentedPills(
            options: SnapNoteDestination.allCases.map { ($0, $0.pillTitle) },
            selection: $model.destination
        )
    }

    private var actionRow: some View {
        HStack(spacing: 8) {
            Button("Save ⌘↩", action: onSave)
                .buttonStyle(SnapSaveButtonStyle())
                .disabled(!model.canSave)
            Spacer(minLength: 0)
            ObsidianKeycap("Esc")
            Button("Cancel", action: onCancel)
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        }
    }
}

private struct SnapSaveButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(ObsidianTokens.surface)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(configuration.isPressed ? ObsidianTokens.secondaryText : ObsidianTokens.primaryText)
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }
}
