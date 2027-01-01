import AppKit
import SwiftUI

/// Obsidian evening shutdown sheet. The panel is created on first open, never at launch.
@MainActor
public final class EveningShutdownSheetController: NSObject, NSWindowDelegate {
    private let dispatcher: QuickActionDispatcher
    private let onToast: (String) -> Void
    private let model = EveningShutdownModel()

    private var panel: KeyableEveningPanel?
    private var hostingController: NSHostingController<EveningShutdownSheetView>?

    public init(
        dispatcher: QuickActionDispatcher,
        onToast: @escaping (String) -> Void = { _ in }
    ) {
        self.dispatcher = dispatcher
        self.onToast = onToast
        super.init()
    }

    public var isVisible: Bool { panel?.isVisible == true }

    public func present(status: DesktopStatus?) {
        model.apply(status: status)
        let panel = ensurePanel()
        position(panel)
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    public func dismiss() {
        panel?.orderOut(nil)
        model.isSaving = false
    }

    public func windowShouldClose(_ sender: NSWindow) -> Bool {
        dismiss()
        return false
    }

    private func ensurePanel() -> KeyableEveningPanel {
        if let panel { return panel }

        let view = EveningShutdownSheetView(
            model: model,
            onInsertMacSummary: { [weak self] in self?.insertMacSummary() },
            onHarvest: { [weak self] in self?.harvestUnlogged() },
            onCloseDay: { [weak self] in self?.closeDay() },
            onCancel: { [weak self] in self?.dismiss() }
        )
        let hosting = NSHostingController(rootView: view)
        hosting.view.wantsLayer = true
        hosting.view.layer?.backgroundColor = NSColor.clear.cgColor
        hostingController = hosting

        let panel = KeyableEveningPanel(
            contentRect: NSRect(x: 0, y: 0, width: 640, height: 520),
            styleMask: [.borderless, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.isMovableByWindowBackground = true
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isReleasedWhenClosed = false
        panel.contentViewController = hosting
        panel.appearance = NSAppearance(named: .darkAqua)
        panel.delegate = self
        panel.onCancelOperation = { [weak self] in
            self?.dismiss()
        }
        self.panel = panel
        return panel
    }

    private func position(_ panel: NSPanel) {
        let screen = NSScreen.main ?? NSScreen.screens.first
        let visible = screen?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let fitting = hostingController?.view.fittingSize ?? NSSize(width: 640, height: 520)
        let width: CGFloat = 640
        let maxHeight = max(320, visible.height - 48)
        let height = min(max(fitting.height, 420), maxHeight)
        let x = visible.midX - width / 2
        let y = visible.midY - height / 2
        panel.setFrame(NSRect(x: x, y: y, width: width, height: height), display: true)
    }

    private func insertMacSummary() {
        guard let mac = model.todayMac else { return }
        let summary = HUDTitleFormatter.macEveningSummary(todayMac: mac)
        let trimmed = model.wins.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            model.wins = summary
        } else if !trimmed.contains(summary) {
            model.wins = "\(trimmed) \(summary)"
        }
    }

    private func harvestUnlogged() {
        guard model.unloggedDeepWorkMin >= 25, !model.isSaving else { return }
        model.isSaving = true
        Task { [weak self] in
            guard let self else { return }
            let minutes = QuickActionDispatcher.clampedUntrackedFocusMinutes(self.model.unloggedDeepWorkMin)
            let result = await self.dispatcher.logUntrackedFocus(durationMin: minutes)
            self.model.isSaving = false
            switch result {
            case .success(let status):
                if let status {
                    self.model.apply(status: status)
                } else {
                    self.model.unloggedDeepWorkMin = 0
                }
                self.onToast("Harvested +\(minutes)m Mac deep work")
            case .failure(let error):
                self.model.feedback = error.localizedDescription
                self.model.feedbackIsError = true
            }
        }
    }

    private func closeDay() {
        guard !model.isSaving else { return }
        model.isSaving = true
        model.feedback = nil
        Task { [weak self] in
            guard let self else { return }
            let ritual = await self.dispatcher.saveEveningRitual(
                eveningWins: self.model.wins,
                eveningOpenLoops: self.model.loops,
                tomorrowMitDrafts: [self.model.draft1, self.model.draft2, self.model.draft3]
            )
            if case .failure(let error) = ritual {
                self.model.isSaving = false
                self.model.feedbackIsError = true
                self.model.feedback = error.localizedDescription
                return
            }
            if self.model.dayRating != nil || self.model.energyLevel != nil {
                let checkin = await self.dispatcher.saveDayCheckin(
                    dayRating: self.model.dayRating,
                    energyLevel: self.model.energyLevel
                )
                if case .failure(let error) = checkin {
                    self.model.isSaving = false
                    self.model.feedbackIsError = true
                    self.model.feedback = error.localizedDescription
                    return
                }
            }
            self.model.isSaving = false
            self.onToast("Day closed")
            self.dismiss()
        }
    }

    /// Ritual save succeeded; a failed day check-in must keep the sheet open.
    nonisolated public static func shouldDismissAfterCloseDay(
        ritualSucceeded: Bool,
        checkinAttempted: Bool,
        checkinSucceeded: Bool
    ) -> Bool {
        guard ritualSucceeded else { return false }
        if checkinAttempted { return checkinSucceeded }
        return true
    }
}

@MainActor
final class EveningShutdownModel: ObservableObject {
    @Published var wins: String = ""
    @Published var loops: String = ""
    @Published var draft1: String = ""
    @Published var draft2: String = ""
    @Published var draft3: String = ""
    @Published var dayRating: Int?
    @Published var energyLevel: Int?
    @Published var todayMac: DesktopStatus.TodayMacRollup?
    @Published var unloggedDeepWorkMin: Int = 0
    @Published var isSaving: Bool = false
    @Published var feedback: String?
    @Published var feedbackIsError: Bool = false

    func apply(status: DesktopStatus?) {
        wins = status?.rituals?.eveningWins ?? ""
        loops = status?.rituals?.eveningOpenLoops ?? ""
        let drafts = status?.rituals?.tomorrowMitDrafts ?? []
        draft1 = drafts.indices.contains(0) ? drafts[0] : ""
        draft2 = drafts.indices.contains(1) ? drafts[1] : ""
        draft3 = drafts.indices.contains(2) ? drafts[2] : ""
        dayRating = status?.rituals?.dayRating
        energyLevel = status?.rituals?.energyLevel
        todayMac = status?.todayMac
        if let status {
            unloggedDeepWorkMin = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
        } else {
            unloggedDeepWorkMin = 0
        }
        isSaving = false
        feedback = nil
        feedbackIsError = false
    }
}

private final class KeyableEveningPanel: NSPanel {
    var onCancelOperation: (() -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }

    override func cancelOperation(_ sender: Any?) {
        onCancelOperation?()
    }
}

struct EveningShutdownSheetView: View {
    @ObservedObject var model: EveningShutdownModel
    var onInsertMacSummary: () -> Void
    var onHarvest: () -> Void
    var onCloseDay: () -> Void
    var onCancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            header
            HStack(alignment: .top, spacing: 12) {
                leftColumn
                rightColumn
            }
            ratingBlock(title: "Day", value: model.dayRating) { model.dayRating = $0 }
            ratingBlock(title: "Energy", value: model.energyLevel) { model.energyLevel = $0 }

            if let feedback = model.feedback, !feedback.isEmpty {
                Text(feedback)
                    .font(.system(size: 11))
                    .foregroundStyle(model.feedbackIsError ? ObsidianTokens.recoveryAmber : ObsidianTokens.mutedText)
            }

            HStack {
                ObsidianKeycap("Esc")
                Button("Cancel", action: onCancel)
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                Spacer()
                Button("Close the Day", action: onCloseDay)
                    .buttonStyle(ObsidianPrimaryButtonStyle())
                    .disabled(model.isSaving)
            }
        }
        .padding(16)
        .frame(width: 640, alignment: .topLeading)
        .background(ObsidianTokens.surface)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(ObsidianTokens.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .onExitCommand(perform: onCancel)
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Close the Day")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(ObsidianTokens.primaryText)
                if let mac = model.todayMac {
                    Text(HUDTitleFormatter.macEveningSummary(todayMac: mac))
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if model.todayMac != nil {
                Button("Insert Mac summary", action: onInsertMacSummary)
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
            if model.unloggedDeepWorkMin >= 25 {
                Button("+\(model.unloggedDeepWorkMin)m · Save", action: onHarvest)
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    .disabled(model.isSaving)
            }
        }
        .frame(height: 56)
    }

    private var leftColumn: some View {
        VStack(alignment: .leading, spacing: 8) {
            editorCard(placeholder: "Wins", text: $model.wins)
            editorCard(placeholder: "Open loops", text: $model.loops)
        }
        .frame(width: 300, alignment: .topLeading)
    }

    private var rightColumn: some View {
        VStack(alignment: .leading, spacing: 8) {
            mitDraft(slot: "01", text: $model.draft1)
            mitDraft(slot: "02", text: $model.draft2)
            mitDraft(slot: "03", text: $model.draft3)
        }
        .frame(width: 300, alignment: .topLeading)
    }

    private func editorCard(placeholder: String, text: Binding<String>) -> some View {
        TextEditor(text: text)
            .font(.system(size: 13))
            .foregroundStyle(ObsidianTokens.primaryText)
            .scrollContentBackground(.hidden)
            .padding(8)
            .frame(height: 88)
            .background(ObsidianTokens.surfaceLow)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(alignment: .topLeading) {
                if text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Text(placeholder)
                        .font(.system(size: 13))
                        .foregroundStyle(ObsidianTokens.mutedText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 12)
                        .allowsHitTesting(false)
                }
            }
            .disabled(model.isSaving)
    }

    private func mitDraft(slot: String, text: Binding<String>) -> some View {
        HStack(spacing: 8) {
            Text(slot)
                .font(.system(size: 10, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.mutedText)
                .frame(width: 18, alignment: .leading)
            TextField("Tomorrow MIT", text: text)
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .foregroundStyle(ObsidianTokens.primaryText)
        }
        .padding(.horizontal, 10)
        .frame(height: 36)
        .background(ObsidianTokens.surfaceLow)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .disabled(model.isSaving)
    }

    private func ratingBlock(title: String, value: Int?, onSelect: @escaping (Int) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
            HStack(spacing: 4) {
                ForEach(1...5, id: \.self) { rating in
                    Button {
                        onSelect(rating)
                    } label: {
                        Text("\(rating)")
                            .font(.system(size: 12, weight: .medium, design: .monospaced))
                            .foregroundStyle(value == rating ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                            .monospacedDigit()
                            .frame(maxWidth: .infinity)
                            .frame(height: 32)
                            .background(value == rating ? ObsidianTokens.surfaceContainer : Color.clear)
                            .overlay(
                                RoundedRectangle(cornerRadius: 6)
                                    .stroke(value == rating ? ObsidianTokens.hairline : ObsidianTokens.hairlineSubtle, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .modifier(ObsidianHoverFill())
                    .disabled(model.isSaving)
                }
            }
        }
    }
}
