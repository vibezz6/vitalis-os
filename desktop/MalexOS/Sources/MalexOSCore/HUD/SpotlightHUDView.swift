import AppKit
import SwiftUI

public enum SpotlightHUDMode: String, CaseIterable, Identifiable {
    case note
    case task
    case link
    case focus
    case search
    case scratch

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .note: return "Note"
        case .task: return "Task"
        case .link: return "Link"
        case .focus: return "Focus"
        case .search: return "Search"
        case .scratch: return "Scratch"
        }
    }

    public static func cycled(from current: SpotlightHUDMode, reverse: Bool) -> SpotlightHUDMode {
        let all = Array(allCases)
        guard let index = all.firstIndex(of: current) else { return current }
        let next = reverse ? (index - 1 + all.count) % all.count : (index + 1) % all.count
        return all[next]
    }

    public static func mode(forCommandDigit digit: Int) -> SpotlightHUDMode? {
        let all = Array(allCases)
        guard digit >= 1, digit <= all.count else { return nil }
        return all[digit - 1]
    }
}

public struct SpotlightLockInSelection: Equatable, Sendable {
    public let subject: String
    public let kind: String
    public let mode: String
    public let plannedMin: Int?
    public let taskId: String?
    public let presetKey: String?
    public let launchUrl: String?

    public init(
        subject: String,
        kind: String,
        mode: String,
        plannedMin: Int?,
        taskId: String? = nil,
        presetKey: String? = nil,
        launchUrl: String? = nil
    ) {
        self.subject = subject
        self.kind = kind
        self.mode = mode
        self.plannedMin = plannedMin
        self.taskId = taskId
        self.presetKey = presetKey
        self.launchUrl = launchUrl
    }

    public static func from(preset: LockInPreset) -> SpotlightLockInSelection {
        SpotlightLockInSelection(
            subject: preset.label,
            kind: preset.kind,
            mode: preset.defaultMode,
            plannedMin: preset.defaultMode == "stopwatch" ? nil : preset.defaultPlannedMin,
            taskId: nil,
            presetKey: preset.key,
            launchUrl: preset.launchUrl
        )
    }
}

enum SpotlightFocusPreset: String, CaseIterable, Identifiable {
    case stopwatch
    case twentyFive
    case fifty

    var id: String { rawValue }

    var title: String {
        switch self {
        case .stopwatch: return "Stopwatch"
        case .twentyFive: return "25m"
        case .fifty: return "50m"
        }
    }

    var mode: String {
        switch self {
        case .stopwatch: return "stopwatch"
        case .twentyFive: return "pomodoro"
        case .fifty: return "countdown"
        }
    }

    var plannedMin: Int? {
        switch self {
        case .stopwatch: return nil
        case .twentyFive: return 25
        case .fifty: return 50
        }
    }
}

@MainActor
final class SpotlightHUDModel: ObservableObject {
    @Published var mode: SpotlightHUDMode = .note
    @Published var text: String = ""
    @Published var linkTitle: String = ""
    @Published var linkURL: String = ""
    @Published var linkNotes: String = ""
    @Published var focusSubject: String = "Deep work"
    @Published var focusPreset: SpotlightFocusPreset = .stopwatch
    @Published var selectedKind: String = "deep_work"
    @Published var selectedPresetKey: String?
    @Published var selectedLaunchURL: String?
    @Published var habits: [DesktopStatus.HabitItem] = []
    @Published var openMits: [DesktopStatus.OpenMitItem] = []
    @Published var selectedTaskId: String?
    @Published var localHour: Int = Calendar.current.component(.hour, from: Date())
    @Published var feedback: String?
    @Published var feedbackIsError: Bool = false
    @Published var isSaving: Bool = false
    @Published var contextTitle: String?
    @Published var contextURL: String?
    @Published var searchResults: [DesktopSearchResult] = []
    @Published var selectedSearchIndex: Int = 0
    @Published var isSearching: Bool = false

    var uncheckedHabitChips: [DesktopStatus.HabitItem] {
        HUDTitleFormatter.spotlightHabitChips(habits, localHour: localHour, limit: 3)
    }

    var focusMitChips: [DesktopStatus.OpenMitItem] {
        Array(openMits.filter { !$0.id.isEmpty }.prefix(3))
    }

    func resetForOpen(title: String?, url: String?) {
        mode = .note
        text = ""
        linkTitle = ""
        linkURL = ""
        linkNotes = ""
        focusSubject = "Deep work"
        focusPreset = .stopwatch
        selectedKind = "deep_work"
        selectedPresetKey = nil
        selectedLaunchURL = nil
        selectedTaskId = nil
        feedback = nil
        feedbackIsError = false
        isSaving = false
        contextTitle = title
        contextURL = url
        searchResults = []
        selectedSearchIndex = 0
        isSearching = false
    }

    var selectedSearchResult: DesktopSearchResult? {
        guard searchResults.indices.contains(selectedSearchIndex) else { return searchResults.first }
        return searchResults[selectedSearchIndex]
    }

    func moveSearchSelection(_ delta: Int) {
        guard !searchResults.isEmpty else { return }
        let next = selectedSearchIndex + delta
        selectedSearchIndex = min(searchResults.count - 1, max(0, next))
    }

    func bindMit(_ mit: DesktopStatus.OpenMitItem) {
        focusSubject = mit.title
        selectedTaskId = mit.id.isEmpty ? nil : mit.id
        selectedKind = "deep_work"
        selectedPresetKey = nil
        selectedLaunchURL = nil
    }

    func applyLockInPreset(_ preset: LockInPreset) {
        focusSubject = preset.label
        selectedKind = preset.kind
        selectedPresetKey = preset.key
        selectedLaunchURL = preset.launchUrl
        selectedTaskId = nil
        if preset.defaultMode == "stopwatch" {
            focusPreset = .stopwatch
        } else if (preset.defaultPlannedMin ?? 50) <= 30 {
            focusPreset = .twentyFive
        } else {
            focusPreset = .fifty
        }
    }

    func applyLinkContextIfNeeded() {
        if linkTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let contextTitle, !contextTitle.isEmpty {
            linkTitle = contextTitle
        }
        if linkURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let contextURL, !contextURL.isEmpty {
            linkURL = contextURL
        }
    }
}

struct SpotlightHUDView: View {
    @ObservedObject var model: SpotlightHUDModel
    var onSubmit: () -> Void
    var onHydrate: () -> Void
    var onCancel: () -> Void
    var onModeChange: (SpotlightHUDMode) -> Void
    var onToggleHabit: (String, Bool) -> Void
    var onSearchQueryChange: () -> Void
    var onMoveSearchSelection: (Int) -> Void
    var onOpenSearchResult: (DesktopSearchResult) -> Void

    @FocusState private var focusedField: Field?

    private enum Field: Hashable {
        case primary
        case linkTitle
        case linkURL
        case linkNotes
        case focusSubject
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            modeBar
            promptBlock
            if model.mode == .focus {
                focusExtras
            }
            if model.mode == .search {
                searchResultsList
            }
            if model.mode != .search, !model.uncheckedHabitChips.isEmpty {
                habitChips
            }
            legendBar
        }
        .padding(14)
        .frame(width: 580, alignment: .topLeading)
        .background(ObsidianTokens.surface)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(ObsidianTokens.hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .onAppear {
            focusedField = preferredField(for: model.mode)
        }
        .onChange(of: model.mode) { _, newMode in
            focusedField = preferredField(for: newMode)
        }
        .onChange(of: model.text) { _, _ in
            if model.mode == .search {
                onSearchQueryChange()
            }
        }
        .onExitCommand(perform: onCancel)
        .onKeyPress(.upArrow) {
            guard model.mode == .search else { return .ignored }
            onMoveSearchSelection(-1)
            return .handled
        }
        .onKeyPress(.downArrow) {
            guard model.mode == .search else { return .ignored }
            onMoveSearchSelection(1)
            return .handled
        }
    }

    private var modeBar: some View {
        HStack(spacing: 2) {
            ForEach(SpotlightHUDMode.allCases) { mode in
                modeSegment(mode)
            }
            Spacer(minLength: 8)
            ObsidianKeycap("Tab")
        }
        .padding(3)
        .frame(height: 32)
        .background(ObsidianTokens.surfaceLow)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private func modeSegment(_ mode: SpotlightHUDMode) -> some View {
        let selected = model.mode == mode
        return Button {
            onModeChange(mode)
        } label: {
            Text(mode.title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(selected ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                .padding(.horizontal, 8)
                .frame(maxHeight: .infinity)
                .background(selected ? ObsidianTokens.surfaceContainer : Color.clear)
                .overlay(
                    RoundedRectangle(cornerRadius: 6)
                        .stroke(selected ? ObsidianTokens.hairline : Color.clear, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .modifier(ObsidianHoverFill())
    }

    @ViewBuilder
    private var promptBlock: some View {
        switch model.mode {
        case .note:
            editor(placeholder: "Capture a note", text: $model.text, field: .primary)
        case .task:
            editor(placeholder: "Capture a task", text: $model.text, field: .primary)
        case .link:
            VStack(spacing: 8) {
                editor(placeholder: "Title", text: $model.linkTitle, field: .linkTitle)
                editor(placeholder: "https://", text: $model.linkURL, field: .linkURL)
                editor(placeholder: "Notes (optional)", text: $model.linkNotes, field: .linkNotes)
            }
        case .search:
            editor(placeholder: "Search MalexOS", text: $model.text, field: .primary)
        case .scratch:
            editor(placeholder: "Scratch a thought", text: $model.text, field: .primary)
        case .focus:
            editor(placeholder: "Deep work", text: $model.focusSubject, field: .focusSubject)
        }
    }

    private var focusExtras: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                ForEach(LockInPreset.defaults) { preset in
                    let selected = model.selectedPresetKey == preset.key
                    Button {
                        model.applyLockInPreset(preset)
                    } label: {
                        Text(preset.label)
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(selected ? ObsidianTokens.background : ObsidianTokens.primaryText)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(selected ? ObsidianTokens.primaryText : ObsidianTokens.surfaceContainer)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isSaving)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 6) {
                ForEach(SpotlightFocusPreset.allCases) { preset in
                    durationPill(preset)
                }
            }
            if !model.focusMitChips.isEmpty {
                HStack(spacing: 6) {
                    ForEach(model.focusMitChips) { mit in
                        Button {
                            model.bindMit(mit)
                        } label: {
                            Text(mit.title)
                                .lineLimit(1)
                        }
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                        .disabled(model.isSaving)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }

    private var habitChips: some View {
        HStack(spacing: 6) {
            ForEach(model.uncheckedHabitChips) { habit in
                HabitChipButton(title: habit.name, disabled: model.isSaving) {
                    onToggleHabit(habit.id, true)
                }
            }
            Spacer(minLength: 0)
        }
    }

    private var legendBar: some View {
        HStack(spacing: 10) {
            Text("Tab mode")
            Text("↑↓ select")
            Text("↵ submit")
            Text("Esc close")
            Spacer()
            if let feedback = model.feedback, !feedback.isEmpty {
                Text(feedback)
                    .foregroundStyle(model.feedbackIsError ? ObsidianTokens.recoveryAmber : ObsidianTokens.mutedText)
            }
        }
        .font(.system(size: 11))
        .foregroundStyle(ObsidianTokens.mutedText)
        .frame(height: 28)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(ObsidianTokens.hairlineSubtle)
                .frame(height: 1)
        }
    }

    private func preferredField(for mode: SpotlightHUDMode) -> Field {
        switch mode {
        case .link: return .linkTitle
        case .focus: return .focusSubject
        case .note, .task, .search, .scratch: return .primary
        }
    }

    @ViewBuilder
    private var searchResultsList: some View {
        if model.isSearching && model.searchResults.isEmpty {
            Text("Searching…")
                .font(.system(size: 12))
                .foregroundStyle(ObsidianTokens.mutedText)
        } else if model.searchResults.isEmpty, !model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Text("No matches")
                .font(.system(size: 12))
                .foregroundStyle(ObsidianTokens.mutedText)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(model.searchResults.prefix(6).enumerated()), id: \.element.id) { index, result in
                    Button {
                        onOpenSearchResult(result)
                    } label: {
                        HStack(alignment: .center, spacing: 8) {
                            Text(result.kindBadge)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 3)
                                .overlay(
                                    Capsule().stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
                                )
                            VStack(alignment: .leading, spacing: 2) {
                                Text(result.title)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                    .lineLimit(1)
                                if let subtitle = result.subtitle, !subtitle.isEmpty {
                                    Text(subtitle)
                                        .font(.system(size: 11))
                                        .foregroundStyle(ObsidianTokens.mutedText)
                                        .lineLimit(1)
                                }
                            }
                            Spacer(minLength: 0)
                            if index == model.selectedSearchIndex {
                                ObsidianKeycap("↵ Open")
                            }
                        }
                        .padding(.horizontal, 8)
                        .frame(height: 44)
                        .background(index == model.selectedSearchIndex ? ObsidianTokens.surfaceContainer : Color.clear)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(
                                    index == model.selectedSearchIndex ? ObsidianTokens.hairline : Color.clear,
                                    lineWidth: 1
                                )
                        )
                    }
                    .buttonStyle(ObsidianRowButtonStyle())
                }
            }
        }
    }

    private func durationPill(_ preset: SpotlightFocusPreset) -> some View {
        let selected = model.focusPreset == preset
        return Button {
            model.focusPreset = preset
        } label: {
            Text(preset.title)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(selected ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                .monospacedDigit()
        }
        .buttonStyle(ObsidianPillButtonStyle())
        .disabled(model.isSaving)
    }

    private func editor(placeholder: String, text: Binding<String>, field: Field) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .font(.system(size: 16))
            .foregroundStyle(ObsidianTokens.primaryText)
            .padding(.horizontal, 10)
            .frame(minHeight: 44)
            .background(ObsidianTokens.surfaceLow)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .focused($focusedField, equals: field)
            .onSubmit(onSubmit)
            .disabled(model.isSaving)
    }
}

private struct HabitChipButton: View {
    let title: String
    var disabled: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .lineLimit(1)
        }
        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        .disabled(disabled)
    }
}
