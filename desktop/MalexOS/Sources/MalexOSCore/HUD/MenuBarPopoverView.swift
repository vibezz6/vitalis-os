import AppKit
import SwiftUI

public enum MenuBarTab: String, CaseIterable, Equatable, Sendable {
    case now
    case capture
    case body

    public var title: String {
        switch self {
        case .now: return "Now"
        case .capture: return "Capture"
        case .body: return "Body"
        }
    }

    /// `⌘1` Now, `⌘2` Capture, `⌘3` Body. Command is required.
    public static func fromCommandDigit(_ characters: String, commandHeld: Bool) -> MenuBarTab? {
        guard commandHeld else { return nil }
        switch characters {
        case "1": return .now
        case "2": return .capture
        case "3": return .body
        default: return nil
        }
    }
}

enum InlineCaptureMode: String, CaseIterable, Equatable {
    case note
    case task
    case scratch

    var title: String {
        switch self {
        case .note: return "Note"
        case .task: return "Task"
        case .scratch: return "Scratch"
        }
    }

    var successFeedback: String {
        switch self {
        case .note: return "Saved note"
        case .task: return "Saved task"
        case .scratch: return "Appended scratchpad"
        }
    }

    func next() -> InlineCaptureMode {
        switch self {
        case .note: return .task
        case .task: return .scratch
        case .scratch: return .note
        }
    }
}

@MainActor
final class MenuBarPopoverModel: ObservableObject {
    @Published var status: DesktopStatus?
    @Published var offline: Bool = true
    @Published var lastError: String?
    @Published var cachedAt: Date?
    @Published var trackingPaused: Bool = false
    @Published var hologramVisible: Bool = false
    @Published var focusPillEnabled: Bool = true
    @Published var feedback: String?
    @Published var feedbackIsError: Bool = false
    @Published var now: Date = Date()
    @Published var isRitualActionInFlight: Bool = false
    @Published var isHarvestInFlight: Bool = false
    @Published var selectedTab: MenuBarTab = .now
    @Published var recentSnaps: [SnapIndexEntry] = []
    @Published var snapTodayCount: Int = 0
    @Published var popoverIsOpen: Bool = false
    @Published var inlineCaptureClearNonce: Int = 0
    @Published var mitAddClearNonce: Int = 0
    @Published var scratchpadClearNonce: Int = 0
    @Published var lockInIdleAwaySeconds: Int? = nil
    @Published var simpleMode: Bool = false
}

struct MenuBarPopoverView: View {
    @ObservedObject var model: MenuBarPopoverModel

    var onHydrateBottle: () -> Void
    var onHydrateHalf: () -> Void
    var onHydrateUndo: () -> Void
    var onToggleFocus: () -> Void
    var onToggleHabit: (String, Bool) -> Void
    var onStartFocusPreset: (String, String, Int?) -> Void
    var onPauseResumeFocus: () -> Void
    var onStopFocusWithRating: (Int?) -> Void
    var onCompleteTask: (String) -> Void
    var onStartMitFocus: (String, String) -> Void
    var onSyncWhoop: () -> Void
    var onToggleFocusPill: () -> Void
    var onOpenSpotlight: () -> Void
    var onScreenOCR: () -> Void
    var onRegionOCR: () -> Void
    var onLockMorningPlan: (Bool) -> Void
    var onKeepMit1: () -> Void
    var onCloseDay: () -> Void
    var onSaveDayCheckin: (Int?, Int?) -> Void
    var onHarvestUnlogged: () -> Void
    var onTogglePause: () -> Void
    var onToggleHologram: () -> Void
    var onOpenMain: () -> Void
    var onOpenPreferences: () -> Void
    var onQuit: () -> Void
    var onInlineCaptureNote: (String) -> Void
    var onInlineCaptureTask: (String, Bool) -> Void
    var onInlineAppendScratchpad: (String) -> Void
    var onExtendFocus: () -> Void
    var onCopySnapImage: (String) -> Void
    var onCopySnapText: (String) -> Void
    var onRevealSnap: (String) -> Void
    var onDeleteSnap: (String) -> Void
    var onOpenSnapsFolder: () -> Void
    var onLoadSnapThumbnail: (String) -> NSImage?
    var onStartLockInPreset: (LockInPreset) -> Void = { _ in }
    var onEnterSleepMode: () -> Void = {}
    var onTrimIdleAndResume: () -> Void = {}
    var onKeepIdleAndResume: () -> Void = {}

    @State private var showAllHabits = false
    @State private var habitsExpanded = false
    @State private var hoveredMitID: String?
    @State private var captureDraft = ""
    @State private var captureMode: InlineCaptureMode = .note
    @State private var focusSubject = ""
    @State private var mitDraft = ""
    @State private var scratchDraft = ""
    @State private var snapThumbnails: [String: NSImage] = [:]
    @State private var thumbnailGeneration = 0

    var body: some View {
        Group {
            if model.simpleMode {
                simpleModeBody
            } else {
                VStack(spacing: 0) {
                    pinnedChrome
                    Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
                    ScrollView(.vertical, showsIndicators: true) {
                        tabBody
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                    }
                    Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
                    feedbackBar
                    pinnedFooter
                }
                .frame(width: 384)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(ObsidianTokens.surface)
        .onChange(of: model.selectedTab) { _, tab in
            if tab != .capture {
                dropThumbnailCache()
            } else {
                loadThumbnailsIfNeeded()
            }
        }
        .onChange(of: model.popoverIsOpen) { _, open in
            if !open {
                dropThumbnailCache()
            } else if model.selectedTab == .capture {
                loadThumbnailsIfNeeded()
            }
        }
        .onChange(of: model.recentSnaps.map(\.id)) { _, _ in
            if model.selectedTab == .capture, model.popoverIsOpen {
                loadThumbnailsIfNeeded()
            } else {
                dropThumbnailCache()
            }
        }
        .onChange(of: model.inlineCaptureClearNonce) { _, _ in
            captureDraft = ""
        }
        .onChange(of: model.mitAddClearNonce) { _, _ in
            mitDraft = ""
        }
        .onChange(of: model.scratchpadClearNonce) { _, _ in
            scratchDraft = ""
        }
        .onAppear {
            if model.selectedTab == .capture, model.popoverIsOpen {
                loadThumbnailsIfNeeded()
            }
        }
        .onDisappear {
            dropThumbnailCache()
        }
    }

    @ViewBuilder
    private var tabBody: some View {
        switch model.selectedTab {
        case .now:
            nowTab
        case .capture:
            captureTab
        case .body:
            bodyTab
        }
    }

    // MARK: - Simple Mode (Single-Screen Tabless Popover)

    private var simpleModeBody: some View {
        let vitals = model.status?.vitals
        let score = vitals?.recoveryScore
        let zone = vitals?.recoveryZone ?? .unknown
        let sleepText = formatSleep(vitals?.sleepMin)
        let active = model.status?.focus.active
        let mits = Array((model.status?.tasks.resolvedOpenMits ?? []).prefix(3))
        let todayWater = model.status?.hydration.todayBottles
        let goalWater = model.status?.hydration.goalBottles
        let waterLabel: String = {
            guard let todayWater, let goalWater else { return "—/—" }
            return "\(HUDTitleFormatter.formatBottles(todayWater))/\(goalWater)"
        }()

        return VStack(spacing: 0) {
            HStack(spacing: 8) {
                Circle()
                    .fill(score == nil
                          ? Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.mutedGreyHex))
                          : ObsidianTokens.recoveryColor(zone: zone, score: score))
                    .frame(width: 8, height: 8)
                Text(HUDTitleFormatter.recoveryText(score))
                    .font(.system(size: 15, weight: .medium, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.primaryText)
                    .monospacedDigit()
                if vitals?.sleepMin != nil {
                    Text("·")
                        .foregroundStyle(ObsidianTokens.mutedText)
                    Text(sleepText)
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.sleepIndigo)
                        .monospacedDigit()
                }
                Spacer(minLength: 0)
                Button("Sync", action: onSyncWhoop)
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
            .padding(.horizontal, 12)
            .frame(height: 42)

            Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)

            VStack(alignment: .leading, spacing: 8) {
                CompactCard {
                    VStack(alignment: .leading, spacing: 6) {
                        if let active {
                            HStack(spacing: 8) {
                                Text(liveFocusClock(active))
                                    .font(.system(size: 22, weight: .medium, design: .monospaced))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                    .monospacedDigit()
                                Spacer(minLength: 0)
                                Button(active.pausedAt == nil ? "Pause" : "Resume", action: onPauseResumeFocus)
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                                Button("End") { onStopFocusWithRating(nil) }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                            }
                        } else {
                            HStack(spacing: 6) {
                                ForEach(Array(LockInPreset.defaults.prefix(2))) { preset in
                                    Button {
                                        onStartLockInPreset(preset)
                                    } label: {
                                        Text(preset.label)
                                            .font(.system(size: 11, weight: .medium))
                                            .foregroundStyle(ObsidianTokens.primaryText)
                                            .frame(maxWidth: .infinity, minHeight: 26)
                                    }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 26))
                                }
                            }
                        }
                        if let away = model.lockInIdleAwaySeconds {
                            HStack(spacing: 6) {
                                Circle().fill(ObsidianTokens.recoveryAmber).frame(width: 6, height: 6)
                                Text(TopLockInBarFormatter.formatAwayBanner(awaySeconds: away))
                                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                Spacer(minLength: 0)
                                Button("Trim", action: onTrimIdleAndResume)
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                                Button("Keep", action: onKeepIdleAndResume)
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                            }
                        }
                    }
                }

                if !mits.isEmpty {
                    CompactCard {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Top Priorities")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(ObsidianTokens.mutedText)
                            ForEach(Array(mits.enumerated()), id: \.offset) { index, mit in
                                mitRow(mit, index: index)
                            }
                        }
                    }
                }

                CompactCard {
                    HStack(spacing: 8) {
                        Text("Water")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        Text(waterLabel)
                            .font(.system(size: 12, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.waterCyan)
                            .monospacedDigit()
                        Spacer(minLength: 0)
                        Button("+1", action: onHydrateBottle)
                            .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                    }
                }
            }
            .padding(12)

            Spacer(minLength: 0)
            Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
            feedbackBar
            HStack(spacing: 12) {
                footerButton("Snap", action: onRegionOCR)
                footerButton("Sleep", action: onEnterSleepMode)
                footerButton("Open", action: onOpenMain)
                Spacer(minLength: 0)
                footerButton("Prefs", action: onOpenPreferences)
            }
            .padding(.horizontal, 12)
            .frame(height: 34)
        }
        .frame(width: 320)
    }

    // MARK: - Chrome

    private var pinnedChrome: some View {
        VStack(spacing: 0) {
            recoveryRow
                .padding(.horizontal, 12)
                .frame(height: 44)
            tabSwitcher
                .padding(.horizontal, 12)
                .frame(height: 36)
        }
        .padding(.top, 4)
        .padding(.bottom, 2)
        .frame(height: 86)
    }

    private var recoveryRow: some View {
        let vitals = model.status?.vitals
        let score = vitals?.recoveryScore
        let zone = vitals?.recoveryZone ?? .unknown
        let dots = HUDTitleFormatter.sparklineDots(from: model.status?.recentRecoveries)
        let freshness = HUDTitleFormatter.whoopFreshnessLabel(
            lastSyncedAt: model.status?.whoop.lastSyncedAt,
            isStale: model.status?.whoop.isStale ?? false,
            lastSyncErrorCode: model.status?.whoop.lastSyncErrorCode,
            offline: model.offline,
            cachedAt: model.cachedAt,
            now: model.now
        )

        return HStack(spacing: 8) {
            Circle()
                .fill(score == nil
                      ? Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.mutedGreyHex))
                      : ObsidianTokens.recoveryColor(zone: zone, score: score))
                .frame(width: 8, height: 8)
            Text(HUDTitleFormatter.recoveryText(score))
                .font(.system(size: 15, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.primaryText)
                .monospacedDigit()
            HStack(spacing: 4) {
                ForEach(Array(dots.enumerated()), id: \.offset) { _, recovery in
                    Circle()
                        .fill(Color(nsColor: HUDTitleFormatter.color(
                            hex: HUDTitleFormatter.dotHex(zone: recovery.zone, score: recovery.score)
                        )))
                        .frame(width: 6, height: 6)
                        .help(sparklineTooltip(recovery))
                }
            }
            Spacer(minLength: 0)
            Text(freshness)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
                .lineLimit(1)
            Button("Sync", action: onSyncWhoop)
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        }
    }

    private var tabSwitcher: some View {
        let openMitCount = model.status?.tasks.openMitCount ?? 0
        return HStack(spacing: 4) {
            tabButton(.now, badge: openMitCount)
            tabButton(.capture, badge: model.snapTodayCount)
        }
    }

    private func tabButton(_ tab: MenuBarTab, badge: Int) -> some View {
        let selected = model.selectedTab == tab
        return Button {
            model.selectedTab = tab
        } label: {
            HStack(spacing: 4) {
                Text(tab.title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(selected ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                if badge > 0 {
                    Text("\(badge)")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText)
                        .monospacedDigit()
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
            .background(selected ? ObsidianTokens.surfaceContainer : Color.clear)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(selected ? ObsidianTokens.hairline : ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Now

    private var nowTab: some View {
        VStack(alignment: .leading, spacing: 6) {
            inlineQuickCapture
            focusPowerCard
            mitCard
            compactHabitsCard
            compactHydrationBar
            snapActionStrip
        }
    }

    private var inlineQuickCapture: some View {
        HStack(spacing: 6) {
            TextField("Quick note, task, or scratch…", text: $captureDraft)
                .textFieldStyle(.plain)
                .font(.system(size: 12))
                .foregroundStyle(ObsidianTokens.primaryText)
                .onSubmit(submitInlineCapture)
                .onKeyPress(.tab) {
                    captureMode = captureMode.next()
                    return .handled
                }
            HStack(spacing: 3) {
                ForEach(InlineCaptureMode.allCases, id: \.self) { mode in
                    Button(mode.title) {
                        captureMode = mode
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(captureMode == mode ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(captureMode == mode ? ObsidianTokens.surfaceContainer : Color.clear)
                    .clipShape(Capsule())
                }
            }
            Button("↵", action: submitInlineCapture)
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        }
        .padding(.horizontal, 8)
        .frame(height: 32)
        .background(ObsidianTokens.surfaceLow)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private func submitInlineCapture() {
        let trimmed = captureDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        switch captureMode {
        case .note:
            onInlineCaptureNote(trimmed)
        case .task:
            onInlineCaptureTask(trimmed, false)
        case .scratch:
            onInlineAppendScratchpad(trimmed)
        }
    }

    private var focusPowerCard: some View {
        let active = model.status?.focus.active
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                if let active {
                    HStack(spacing: 8) {
                        Circle()
                            .fill(ObsidianTokens.primaryText)
                            .frame(width: 6, height: 6)
                            .opacity(active.pausedAt == nil ? 0.95 : 0.35)
                        Text(active.subject)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    HStack(spacing: 8) {
                        Text(liveFocusClock(active))
                            .font(.system(size: 28, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .monospacedDigit()
                        Spacer(minLength: 0)
                        if active.mode == "pomodoro" || active.mode == "countdown" {
                            Button("+5m", action: onExtendFocus)
                                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                        }
                        Button(active.pausedAt == nil ? "Pause" : "Resume", action: onPauseResumeFocus)
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                        Button("Stop") {
                            onStopFocusWithRating(nil)
                        }
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    }
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                        ForEach(Array(LockInPreset.defaults.prefix(4))) { preset in
                            Button {
                                onStartLockInPreset(preset)
                            } label: {
                                Text(preset.label)
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity, minHeight: 24)
                            }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 24))
                        }
                    }

                }
                if let away = model.lockInIdleAwaySeconds {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(ObsidianTokens.recoveryAmber)
                            .frame(width: 6, height: 6)
                        Text(TopLockInBarFormatter.formatAwayBanner(awaySeconds: away))
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                        Spacer(minLength: 0)
                        Button("Trim", action: onTrimIdleAndResume)
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                        Button("Keep", action: onKeepIdleAndResume)
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                    }
                    .padding(.top, 2)
                }
            }
        }
    }

    private func startIdleFocus(mode: String, plannedMin: Int?) {
        let trimmed = String(focusSubject.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        onStartFocusPreset(trimmed.isEmpty ? "Deep work" : trimmed, mode, plannedMin)
    }

    private func focusChip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
    }

    private var ratingRow: some View {
        HStack(spacing: 4) {
            ForEach(1...5, id: \.self) { rating in
                Button {
                    onStopFocusWithRating(rating)
                } label: {
                    Text("\(rating)")
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
            Button("Skip") {
                onStopFocusWithRating(nil)
            }
            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        }
    }

    private var mitCard: some View {
        let mits = Array((model.status?.tasks.resolvedOpenMits ?? []).prefix(3))
        let completed = model.status?.tasks.mitCompleted ?? 0
        let planned = model.status?.tasks.mitPlanned ?? 0
        let canAdd = planned < 3 && mits.count < 3
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("MITs")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    Spacer()
                    Text("\(completed)/3")
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText)
                        .monospacedDigit()
                }
                ForEach(Array(mits.enumerated()), id: \.offset) { index, mit in
                    mitRow(mit, index: index)
                }
                if canAdd {
                    HStack(spacing: 6) {
                        TextField("+ Add MIT", text: $mitDraft)
                            .textFieldStyle(.plain)
                            .font(.system(size: 12))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .onSubmit(submitMit)
                        Button("Add", action: submitMit)
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    }
                    .frame(height: 26)
                }
            }
        }
    }

    private func submitMit() {
        let trimmed = mitDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onInlineCaptureTask(trimmed, true)
    }

    private func mitRow(_ mit: DesktopStatus.OpenMitItem, index: Int) -> some View {
        let slot = mit.slot ?? (index + 1)
        let hoverKey = mit.id.isEmpty ? mit.title : mit.id
        return HStack(spacing: 8) {
            Text(String(format: "%02d", slot))
                .font(.system(size: 10, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.mutedText)
                .frame(width: 18, alignment: .leading)
            if !mit.id.isEmpty {
                Button {
                    onCompleteTask(mit.id)
                } label: {
                    Circle()
                        .stroke(ObsidianTokens.hairline, lineWidth: 1)
                        .frame(width: 14, height: 14)
                }
                .buttonStyle(.plain)
                .help("Complete MIT")
            } else {
                Circle()
                    .stroke(ObsidianTokens.hairline, lineWidth: 1)
                    .frame(width: 14, height: 14)
            }
            Text(mit.title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(ObsidianTokens.primaryText)
                .lineLimit(1)
            Spacer(minLength: 0)
            if !mit.id.isEmpty, hoveredMitID == hoverKey {
                Button("Focus") {
                    onStartMitFocus(mit.title, mit.id)
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
        }
        .padding(.horizontal, 6)
        .frame(height: 30)
        .background(hoveredMitID == hoverKey ? ObsidianTokens.surfaceContainer : Color.clear)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .onHover { hovering in
            hoveredMitID = hovering ? hoverKey : (hoveredMitID == hoverKey ? nil : hoveredMitID)
        }
    }

    @ViewBuilder
    private var compactHabitsCard: some View {
        let items = model.status?.habits.items ?? []
        let hour = model.status?.circadian.localHour ?? Calendar.current.component(.hour, from: model.now)
        let window = HUDTitleFormatter.habitWindow(forHour: hour)
        let currentItems = items.filter { HUDTitleFormatter.resolvedHabitWindow($0.timeOfDay) == window }
        let remaining = currentItems.filter { !$0.isSettled }.count
        let visibleCurrent = habitsExpanded ? currentItems : Array(currentItems.prefix(3))
        let hiddenCount = max(0, currentItems.count - 3)
        let otherGroups = HUDTitleFormatter.groupedHabits(items, localHour: hour).filter { $0.window != window }

        if !items.isEmpty {
            CompactCard {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        Text("\(window.title) · \(remaining) left")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        Spacer(minLength: 0)
                        habitScopePill("Now", selected: !showAllHabits) {
                            showAllHabits = false
                        }
                        habitScopePill("All", selected: showAllHabits) {
                            showAllHabits = true
                        }
                    }
                    if showAllHabits {
                        ForEach(HUDTitleFormatter.groupedHabits(items, localHour: hour), id: \.window) { group in
                            Text(group.window.title)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .padding(.top, 2)
                            ForEach(group.items) { habit in
                                compactHabitRow(habit)
                            }
                        }
                    } else {
                        ForEach(visibleCurrent) { habit in
                            compactHabitRow(habit)
                        }
                        if hiddenCount > 0 {
                            Button(habitsExpanded ? "Show less" : "+\(hiddenCount) more") {
                                habitsExpanded.toggle()
                            }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                        }
                    }
                    if showAllHabits, otherGroups.isEmpty, currentItems.isEmpty {
                        EmptyView()
                    }
                }
            }
        }
    }

    private func habitScopePill(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.plain)
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(selected ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(selected ? ObsidianTokens.surfaceContainer : Color.clear)
            .clipShape(Capsule())
    }

    private func compactHabitRow(_ habit: DesktopStatus.HabitItem) -> some View {
        let settled = habit.isSettled
        return Button {
            onToggleHabit(habit.id, !habit.completed)
        } label: {
            HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 3)
                    .stroke(settled ? ObsidianTokens.mutedText : ObsidianTokens.hairline, lineWidth: 1)
                    .background(
                        RoundedRectangle(cornerRadius: 3)
                            .fill(settled ? ObsidianTokens.mutedText.opacity(0.35) : Color.clear)
                    )
                    .frame(width: 12, height: 12)
                Text(habit.name)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(settled ? ObsidianTokens.mutedText : ObsidianTokens.primaryText)
                    .strikethrough(settled, color: ObsidianTokens.mutedText)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .frame(height: 24)
            .padding(.horizontal, 4)
        }
        .buttonStyle(ObsidianRowButtonStyle())
    }

    private var compactHydrationBar: some View {
        let today = model.status?.hydration.todayBottles
        let goal = model.status?.hydration.goalBottles
        let label: String = {
            guard let today, let goal else { return "—/—" }
            return "\(HUDTitleFormatter.formatBottles(today))/\(goal)"
        }()
        let segments = max(goal ?? 8, 1)
        let progress: Double = {
            guard let today, let goal, goal > 0 else { return 0 }
            return min(1, today / Double(goal))
        }()
        let canUndo = (today ?? 0) > 0

        return CompactCard {
            HStack(spacing: 8) {
                Text("Hydration")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                Text(label)
                    .font(.system(size: 12, weight: .medium, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.waterCyan)
                    .monospacedDigit()
                ObsidianSegmentedBar(
                    progress: progress,
                    segments: segments,
                    fill: ObsidianTokens.waterCyan
                )
                .frame(maxWidth: .infinity)
                Button("+½", action: onHydrateHalf)
                    .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                Button("+1", action: onHydrateBottle)
                    .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                if canUndo {
                    Button("Undo", action: onHydrateUndo)
                        .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                }
            }
            .frame(minHeight: 28)
        }
    }

    private var snapActionStrip: some View {
        VStack(spacing: 6) {
            HStack(spacing: 6) {
                capturePill("Snap Region", keycap: "⌘⇧R", action: onRegionOCR)
                capturePill("Snap Window", keycap: "⌘⇧V", action: onScreenOCR)
            }
            HStack(spacing: 10) {
                Button("Spotlight ⌥Space", action: onOpenSpotlight)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                Spacer(minLength: 0)
                Button("Close Day", action: onCloseDay)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }
            .padding(.horizontal, 2)
        }
    }

    private func capturePill(_ title: String, keycap: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(ObsidianTokens.primaryText)
                Spacer(minLength: 0)
                if let keycap {
                    ObsidianKeycap(keycap)
                }
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, minHeight: 32)
        }
        .buttonStyle(ObsidianRowButtonStyle())
    }

    // MARK: - Capture

    private var captureTab: some View {
        VStack(alignment: .leading, spacing: 8) {
            snapLauncherCards
            recentSnapsSection
            todaysQuickNotesSection
            scratchpadSection
        }
    }

    private var snapLauncherCards: some View {
        HStack(spacing: 8) {
            snapLauncherCard(
                title: "Snap Region",
                keycap: "⌘⇧R",
                detail: "Screenshot + quick note + local OCR",
                action: onRegionOCR
            )
            snapLauncherCard(
                title: "Snap Window",
                keycap: "⌘⇧V",
                detail: "Front window + quick note + local OCR",
                action: onScreenOCR
            )
        }
    }

    private func snapLauncherCard(
        title: String,
        keycap: String,
        detail: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(ObsidianTokens.primaryText)
                    Spacer(minLength: 0)
                    ObsidianKeycap(keycap)
                }
                Text(detail)
                    .font(.system(size: 11))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(10)
            .frame(maxWidth: .infinity, minHeight: 72, alignment: .topLeading)
        }
        .buttonStyle(ObsidianRowButtonStyle())
    }

    private var recentSnapsSection: some View {
        let snaps = Array(model.recentSnaps.prefix(8))
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("Recent Snaps")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                if snaps.isEmpty {
                    Text("No snaps yet. ⌘⇧R captures a region.")
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                } else {
                    ForEach(snaps) { snap in
                        recentSnapRow(snap)
                    }
                }
                Button("Open Snaps Folder", action: onOpenSnapsFolder)
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
            }
        }
    }

    private func recentSnapRow(_ snap: SnapIndexEntry) -> some View {
        let excerpt = snapExcerpt(snap)
        return HStack(alignment: .center, spacing: 8) {
            thumbnailView(for: snap.id)
            VStack(alignment: .leading, spacing: 2) {
                Text(excerpt)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(ObsidianTokens.primaryText)
                    .lineLimit(1)
                Text("\(snap.sourceApp) · \(snapTimeLabel(snap.createdAt))")
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            snapAction("Copy Img") { onCopySnapImage(snap.id) }
            snapAction("Copy Text") { onCopySnapText(snap.id) }
            snapAction("Reveal") { onRevealSnap(snap.id) }
            snapAction("×") { onDeleteSnap(snap.id) }
        }
        .frame(minHeight: 40)
    }

    private func thumbnailView(for id: String) -> some View {
        Group {
            if let image = snapThumbnails[id] {
                Image(nsImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
            } else {
                ObsidianTokens.surfaceContainer
            }
        }
        .frame(width: 56, height: 36)
        .clipShape(RoundedRectangle(cornerRadius: 4))
        .overlay(
            RoundedRectangle(cornerRadius: 4)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
    }

    private func snapAction(_ title: String, action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .buttonStyle(.plain)
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(ObsidianTokens.mutedText)
    }

    private func snapExcerpt(_ snap: SnapIndexEntry) -> String {
        let note = snap.note.trimmingCharacters(in: .whitespacesAndNewlines)
        if !note.isEmpty { return note }
        if let ocr = snap.ocrExcerpt?.trimmingCharacters(in: .whitespacesAndNewlines), !ocr.isEmpty {
            return ocr
        }
        return "Snap"
    }

    private func snapTimeLabel(_ date: Date) -> String {
        MalexFormatters.formatCompactTime(date)
    }

    @ViewBuilder
    private var todaysQuickNotesSection: some View {
        let notes = Array((model.status?.recentNotes ?? []).prefix(5))
        if !notes.isEmpty {
            CompactCard {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Today’s Quick Notes")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    ForEach(notes) { note in
                        HStack(alignment: .top, spacing: 8) {
                            Text(noteTimeLabel(note.createdAt))
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .frame(width: 36, alignment: .leading)
                            Text(note.text)
                                .font(.system(size: 12))
                                .foregroundStyle(ObsidianTokens.primaryText)
                                .lineLimit(2)
                            Spacer(minLength: 0)
                            Button("Copy") {
                                copyToPasteboard(note.text)
                            }
                            .buttonStyle(.plain)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        }
                    }
                }
            }
        }
    }

    private func noteTimeLabel(_ raw: String) -> String {
        guard let date = HUDTitleFormatter.parseTimestamp(raw) else { return "—" }
        return snapTimeLabel(date)
    }

    private var scratchpadSection: some View {
        let preview = model.status?.scratchpadPreview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("Today’s Scratchpad")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                if !preview.isEmpty {
                    Text(preview)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                        .lineLimit(3)
                }
                TextField("Append to Today Scratchpad…", text: $scratchDraft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12))
                    .foregroundStyle(ObsidianTokens.primaryText)
                    .onSubmit(submitScratchpad)
            }
        }
    }

    private func submitScratchpad() {
        let trimmed = scratchDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onInlineAppendScratchpad(trimmed)
    }

    // MARK: - Body

    private var bodyTab: some View {
        VStack(alignment: .leading, spacing: 10) {
            whoopHero
            if model.status?.vitals.illnessActive == true {
                illnessCallout
            }
            macTodayCard
            ritualCard
        }
    }

    private var whoopHero: some View {
        let vitals = model.status?.vitals
        let score = vitals?.recoveryScore
        let zone = vitals?.recoveryZone ?? .unknown
        let zoneColor = ObsidianTokens.recoveryColor(zone: zone, score: score)
        let progress = CGFloat(min(100, max(0, score ?? 0)) / 100)

        return ObsidianSectionCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .center, spacing: 10) {
                    ZStack {
                        Circle()
                            .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 4)
                        Circle()
                            .trim(from: 0, to: score == nil ? 0 : progress)
                            .stroke(zoneColor, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                    }
                    .frame(width: 44, height: 44)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(HUDTitleFormatter.recoveryText(score))
                            .font(.system(size: 28, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .monospacedDigit()
                        if let budget = HUDTitleFormatter.recoveryBlockBudgetCopy(zone: zone) {
                            HStack(spacing: 8) {
                                Text(budget)
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(ObsidianTokens.mutedText)
                                if zone == .red, (model.status?.tasks.openMitCount ?? 0) > 1 {
                                    Button("Keep MIT 1") {
                                        guard !model.isRitualActionInFlight else { return }
                                        onKeepMit1()
                                    }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                                    .disabled(model.isRitualActionInFlight)
                                }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                    Button("Sync WHOOP", action: onSyncWhoop)
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                }

                recoverySparkline

                VStack(spacing: 8) {
                    HStack(spacing: 10) {
                        metric(label: "HRV", value: formatHRV(vitals?.hrvMs))
                        metric(label: "RHR", value: formatRHR(vitals?.rhrBpm))
                        metric(label: "Sleep", value: formatSleep(vitals?.sleepMin))
                    }
                    HStack(spacing: 10) {
                        metric(label: "Deep", value: formatSleep(vitals?.deepMin))
                        metric(label: "Need", value: formatSleep(vitals?.sleepNeedMin ?? model.status?.circadian.sleepNeedMin))
                        metric(label: "Debt", value: formatSleep(vitals?.sleepDebtMin))
                    }
                }

                if let strain = strainProgress {
                    Text(strain.label)
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .monospacedDigit()
                    ObsidianSegmentedBar(
                        progress: strain.progress,
                        segments: 10,
                        fill: zoneColor
                    )
                }

                if let sleepLine = sleepNeedLine {
                    Text(sleepLine)
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.sleepIndigo)
                        .monospacedDigit()
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(ObsidianTokens.sleepIndigo.opacity(0.10))
                        .overlay(
                            Capsule().stroke(ObsidianTokens.sleepIndigo.opacity(0.55), lineWidth: 1)
                        )
                        .clipShape(Capsule())
                }

                if model.status?.whoop.lastSyncErrorCode == "partial_sync" {
                    Text("Partial sync")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                }
            }
        }
    }

    private var strainProgress: (label: String, progress: Double)? {
        guard let vitals = model.status?.vitals else { return nil }
        let live = vitals.strainLive ?? vitals.strain
        guard let live else { return nil }
        let locked = vitals.strainTargetState == "locked" || vitals.strainTarget == nil
        if locked {
            return ("\(HUDTitleFormatter.formatStrain(live)) / 21", min(1, live / 21))
        }
        let target = vitals.strainTarget ?? 21
        var line = "\(HUDTitleFormatter.formatStrain(live)) / \(HUDTitleFormatter.formatStrain(target))"
        if let remaining = vitals.strainRemaining {
            line += " · \(HUDTitleFormatter.formatStrain(remaining)) left"
        }
        let progress = target > 0 ? min(1, live / target) : 0
        return (line, progress)
    }

    private var sleepNeedLine: String? {
        guard let status = model.status else { return nil }
        var parts: [String] = []
        let bedtimeUnlocked = status.circadian.targetBedtimeState != "locked"
        if bedtimeUnlocked,
           let raw = status.circadian.targetBedtimeAt,
           let date = HUDTitleFormatter.parseTimestamp(raw) {
            parts.append("Bed \(HUDTitleFormatter.formatHourMinuteClock(date))")
        }
        if let raw = status.circadian.suggestedWindDownAt,
           let date = HUDTitleFormatter.parseTimestamp(raw) {
            parts.append("Wind \(HUDTitleFormatter.formatHourMinuteClock(date))")
        }
        if let payoff = status.circadian.sleepDebtPayoff, payoff.nights > 0 {
            parts.append("Payoff +\(payoff.extraPerNight)m × \(payoff.nights)n")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var recoverySparkline: some View {
        let dots = HUDTitleFormatter.sparklineDots(from: model.status?.recentRecoveries)
        return HStack(spacing: 6) {
            ForEach(Array(dots.enumerated()), id: \.offset) { _, recovery in
                Circle()
                    .fill(Color(nsColor: HUDTitleFormatter.color(
                        hex: HUDTitleFormatter.dotHex(zone: recovery.zone, score: recovery.score)
                    )))
                    .frame(width: 7, height: 7)
                    .help(sparklineTooltip(recovery))
            }
        }
        .accessibilityLabel("7-day WHOOP recovery")
    }

    private func sparklineTooltip(_ recovery: RecentRecovery) -> String {
        guard let score = recovery.score else { return "No score" }
        let day = sparklineDayLabel(recovery.dayDate)
        return "\(day) · \(HUDTitleFormatter.recoveryText(score))"
    }

    private func sparklineDayLabel(_ dayDate: String) -> String {
        if let label = MalexFormatters.formatShortMonthDay(fromDayDate: dayDate) {
            return label
        }
        return dayDate.isEmpty ? "No score" : dayDate
    }

    @ViewBuilder
    private var macTodayCard: some View {
        if let status = model.status, let mac = status.todayMac {
            let unlogged = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
            let topApps = Array((mac.topApps ?? []).prefix(3))
            let maxMinutes = max(topApps.map(\.minutes).max() ?? 1, 1)
            ObsidianSectionCard {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Mac Today")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    HStack(spacing: 10) {
                        metric(label: "Deep work", value: HUDTitleFormatter.formatMacDuration(minutes: mac.deepWorkMin))
                        metric(label: "Active", value: HUDTitleFormatter.formatMacDuration(minutes: mac.activeMin))
                        metric(label: "Late-night", value: HUDTitleFormatter.formatMacDuration(minutes: mac.lateNightScreenMin))
                    }
                    ForEach(Array(topApps.enumerated()), id: \.offset) { _, app in
                        VStack(alignment: .leading, spacing: 3) {
                            HStack {
                                Text(app.appName)
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                    .lineLimit(1)
                                Spacer()
                                Text("\(app.minutes)m")
                                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                                    .foregroundStyle(ObsidianTokens.mutedText)
                                    .monospacedDigit()
                            }
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    RoundedRectangle(cornerRadius: 2)
                                        .fill(ObsidianTokens.hairlineSubtle)
                                    RoundedRectangle(cornerRadius: 2)
                                        .fill(ObsidianTokens.secondaryText)
                                        .frame(width: geo.size.width * CGFloat(app.minutes) / CGFloat(maxMinutes))
                                }
                            }
                            .frame(height: 4)
                        }
                    }
                    HStack(spacing: 8) {
                        if unlogged >= 25 {
                            Button("Unlogged +\(unlogged)m · Save") {
                                guard !model.isHarvestInFlight else { return }
                                onHarvestUnlogged()
                            }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                            .disabled(model.isHarvestInFlight)
                        }
                        Spacer(minLength: 0)
                        Button(model.trackingPaused ? "Resume Tracking" : "Pause Tracking", action: onTogglePause)
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    }
                }
            }
        } else {
            ObsidianSectionCard {
                HStack {
                    Text("Mac Today")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    Spacer()
                    Button(model.trackingPaused ? "Resume Tracking" : "Pause Tracking", action: onTogglePause)
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                }
            }
        }
    }

    @ViewBuilder
    private var ritualCard: some View {
        let hour = model.status?.circadian.localHour ?? Calendar.current.component(.hour, from: model.now)
        if model.status != nil, hour < 13, model.status?.rituals?.morningDoneAt == nil {
            morningBanner
        } else if model.status != nil, hour >= 18, model.status?.rituals?.eveningDoneAt == nil {
            eveningBanner
        }
    }

    private var morningBanner: some View {
        let drafts = model.status?.rituals?.yesterdayTomorrowMitDrafts ?? []
        return ObsidianSectionCard {
            VStack(alignment: .leading, spacing: 8) {
                Text("Morning plan unlocked")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(ObsidianTokens.primaryText)
                HStack(spacing: 8) {
                    Button("Lock Plan") {
                        guard !model.isRitualActionInFlight else { return }
                        onLockMorningPlan(false)
                    }
                    .buttonStyle(ObsidianPrimaryButtonStyle())
                    .disabled(model.isRitualActionInFlight)
                    if !drafts.isEmpty {
                        Button("Promote \(drafts.count) drafts") {
                            guard !model.isRitualActionInFlight else { return }
                            onLockMorningPlan(true)
                        }
                        .buttonStyle(ObsidianPillButtonStyle())
                        .disabled(model.isRitualActionInFlight)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private var eveningBanner: some View {
        ObsidianSectionCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Evening shutdown")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(ObsidianTokens.primaryText)
                    Spacer(minLength: 0)
                    Button("Close the Day", action: onCloseDay)
                        .buttonStyle(ObsidianPrimaryButtonStyle())
                }
                if model.status?.rituals?.dayRating == nil {
                    inlineRating(title: "Day") { rating in
                        onSaveDayCheckin(rating, nil)
                    }
                }
                if model.status?.rituals?.energyLevel == nil {
                    inlineRating(title: "Energy") { rating in
                        onSaveDayCheckin(nil, rating)
                    }
                }
            }
        }
    }

    private func inlineRating(title: String, onSelect: @escaping (Int) -> Void) -> some View {
        HStack(spacing: 4) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
                .frame(width: 48, alignment: .leading)
            ForEach(1...5, id: \.self) { rating in
                Button {
                    guard !model.isRitualActionInFlight else { return }
                    onSelect(rating)
                } label: {
                    Text("\(rating)")
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                .disabled(model.isRitualActionInFlight)
            }
        }
    }

    private var illnessCallout: some View {
        Text("Illness signal is active. Keep today lighter.")
            .font(.system(size: 12))
            .foregroundStyle(ObsidianTokens.recoveryAmber)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ObsidianTokens.recoveryAmber.opacity(0.12))
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(ObsidianTokens.recoveryAmber.opacity(0.45), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    // MARK: - Footer

    @ViewBuilder
    private var feedbackBar: some View {
        if let line = chromeStripText {
            Text(line.text)
                .font(.system(size: 11))
                .foregroundStyle(line.isError ? ObsidianTokens.recoveryAmber : ObsidianTokens.mutedText)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .frame(height: 20)
        }
    }

    private var chromeStripText: (text: String, isError: Bool)? {
        if let feedback = model.feedback, !feedback.isEmpty {
            return (feedback, model.feedbackIsError)
        }
        if model.offline {
            return (HUDTitleFormatter.cachedOfflineLabel(cachedAt: model.cachedAt), false)
        }
        if let error = model.lastError, !error.isEmpty {
            return (error, false)
        }
        return nil
    }

    private var pinnedFooter: some View {
        HStack(spacing: 10) {
            footerButton("Sleep", action: onEnterSleepMode)
                .help("Enter Sleep Mode — Night Sanctuary")
            footerButton("Open", action: onOpenMain)
            footerButton("Prefs", action: onOpenPreferences)
            footerButton("Bar", action: onToggleFocusPill)
                .help(model.focusPillEnabled ? "Top Lock-In Bar on" : "Top Lock-In Bar off")
            Spacer(minLength: 0)
            footerButton("Quit", action: onQuit)
        }
        .padding(.horizontal, 12)
        .frame(height: 36)
    }

    private func liveFocusClock(_ active: DesktopStatus.ActiveFocus) -> String {
        HUDTitleFormatter.formatFocusDisplayClock(focus: active, now: model.now).clock
    }

    private func metric(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
            Text(value)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.primaryText)
                .monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func footerButton(_ title: String, action: @escaping () -> Void) -> some View {
        FooterHoverButton(title: title, action: action)
    }

    private func formatHRV(_ value: Double?) -> String {
        guard let value else { return "—" }
        return "\(Int(value.rounded())) ms"
    }

    private func formatRHR(_ value: Double?) -> String {
        guard let value else { return "—" }
        return "\(Int(value.rounded())) bpm"
    }

    private func formatSleep(_ minutes: Double?) -> String {
        guard let minutes else { return "—" }
        let total = max(0, Int(minutes.rounded()))
        let hours = total / 60
        let mins = total % 60
        if hours > 0 { return "\(hours)h \(mins)m" }
        return "\(mins)m"
    }

    private func copyToPasteboard(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    private func dropThumbnailCache() {
        thumbnailGeneration += 1
        snapThumbnails = [:]
    }

    private func loadThumbnailsIfNeeded() {
        guard model.popoverIsOpen, model.selectedTab == .capture else {
            dropThumbnailCache()
            return
        }
        let ids = Array(model.recentSnaps.prefix(8).map(\.id))
        let generation = thumbnailGeneration
        let loader = onLoadSnapThumbnail
        for id in ids where snapThumbnails[id] == nil {
            Task.detached(priority: .userInitiated) {
                let image = loader(id)
                await MainActor.run {
                    guard generation == thumbnailGeneration else { return }
                    guard model.popoverIsOpen, model.selectedTab == .capture else { return }
                    if let image {
                        snapThumbnails[id] = image
                    }
                }
            }
        }
    }
}

private struct CompactCard<Content: View>: View {
    private let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .padding(8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ObsidianTokens.surfaceLow)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }
}

private struct FooterHoverButton: View {
    let title: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(hovering ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
    }
}
