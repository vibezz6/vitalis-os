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
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 520),
            styleMask: [.titled, .closable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        panel.title = "Close the Day"
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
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
        let fitting = hostingController?.view.fittingSize ?? NSSize(width: 420, height: 520)
        let width = max(fitting.width, 420)
        let height = max(fitting.height, 420)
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

    private let surface = Color(nsColor: HUDTitleFormatter.color(hex: "#141313"))
    private let card = Color(nsColor: HUDTitleFormatter.color(hex: "#1C1B1C"))
    private let hairline = Color(nsColor: HUDTitleFormatter.color(hex: "#2A292D"))
    private let outline = Color(nsColor: HUDTitleFormatter.color(hex: "#47464B"))
    private let onSurface = Color(nsColor: HUDTitleFormatter.color(hex: "#E5E2E1"))
    private let muted = Color(nsColor: HUDTitleFormatter.color(hex: "#9A9695"))
    private let amber = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.recoveryAmberHex))

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Close the Day")
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(onSurface)

            field(placeholder: "Wins", text: $model.wins)
            if model.todayMac != nil {
                Button("Insert Mac summary", action: onInsertMacSummary)
                    .buttonStyle(.plain)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(onSurface)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .overlay(Capsule().stroke(hairline, lineWidth: 1))
            }

            field(placeholder: "Open loops", text: $model.loops)

            Text("Tomorrow MIT drafts")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)
            field(placeholder: "Draft 1", text: $model.draft1)
            field(placeholder: "Draft 2", text: $model.draft2)
            field(placeholder: "Draft 3", text: $model.draft3)

            ratingBlock(title: "Day", value: model.dayRating) { model.dayRating = $0 }
            ratingBlock(title: "Energy", value: model.energyLevel) { model.energyLevel = $0 }

            if model.unloggedDeepWorkMin >= 25 {
                Button("Harvest +\(model.unloggedDeepWorkMin)m Mac deep work", action: onHarvest)
                    .buttonStyle(.plain)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(onSurface)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .overlay(Capsule().stroke(outline, lineWidth: 1))
                    .disabled(model.isSaving)
            }

            if let feedback = model.feedback, !feedback.isEmpty {
                Text(feedback)
                    .font(.system(size: 11))
                    .foregroundStyle(model.feedbackIsError ? amber : muted)
            }

            HStack {
                Button("Cancel", action: onCancel)
                    .buttonStyle(.plain)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(muted)
                Spacer()
                Button("Close the Day", action: onCloseDay)
                    .buttonStyle(.plain)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(onSurface)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(outline, lineWidth: 1)
                    )
                    .disabled(model.isSaving)
            }
        }
        .padding(16)
        .frame(width: 420, alignment: .topLeading)
        .background(surface)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(outline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .onExitCommand(perform: onCancel)
    }

    private func field(placeholder: String, text: Binding<String>) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .font(.system(size: 13))
            .foregroundStyle(onSurface)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .disabled(model.isSaving)
    }

    private func ratingBlock(title: String, value: Int?, onSelect: @escaping (Int) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)
            HStack(spacing: 4) {
                ForEach(1...5, id: \.self) { rating in
                    Button {
                        onSelect(rating)
                    } label: {
                        Text("\(rating)")
                            .font(.system(size: 12, weight: .medium, design: .monospaced))
                            .foregroundStyle(onSurface)
                            .monospacedDigit()
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                            .background(value == rating ? card : Color.clear)
                            .overlay(
                                RoundedRectangle(cornerRadius: 6)
                                    .stroke(value == rating ? outline : hairline, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isSaving)
                }
            }
        }
    }
}
