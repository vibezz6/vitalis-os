import AppKit
import SwiftUI

enum SpotlightHUDMode: String, CaseIterable, Identifiable {
    case note
    case task
    case link
    case focus
    case search
    case scratch

    var id: String { rawValue }

    var title: String {
        switch self {
        case .note: return "Note"
        case .task: return "Task"
        case .link: return "Link"
        case .focus: return "Focus"
        case .search: return "Search"
        case .scratch: return "Scratch"
        }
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

    private let surface = Color(nsColor: HUDTitleFormatter.color(hex: "#141313"))
    private let card = Color(nsColor: HUDTitleFormatter.color(hex: "#1C1B1C"))
    private let outline = Color(nsColor: HUDTitleFormatter.color(hex: "#47464B"))
    private let hairline = Color(nsColor: HUDTitleFormatter.color(hex: "#2A292D"))
    private let onSurface = Color(nsColor: HUDTitleFormatter.color(hex: "#E5E2E1"))
    private let muted = Color(nsColor: HUDTitleFormatter.color(hex: "#919095"))
    private let water = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.waterCyanHex))
    private let amber = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.recoveryAmberHex))

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                ForEach(SpotlightHUDMode.allCases) { mode in
                    modePill(mode)
                }
                Spacer(minLength: 8)
                Button(action: onHydrate) {
                    Text("+1 Bottle")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(water)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .overlay(
                            Capsule().stroke(water.opacity(0.7), lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
                .disabled(model.isSaving)
            }

            Group {
                switch model.mode {
                case .note:
                    editor(
                        placeholder: "Capture a note",
                        text: $model.text,
                        field: .primary
                    )
                case .task:
                    editor(
                        placeholder: "Capture a task",
                        text: $model.text,
                        field: .primary
                    )
                case .link:
                    VStack(spacing: 8) {
                        editor(placeholder: "Title", text: $model.linkTitle, field: .linkTitle)
                        editor(placeholder: "https://", text: $model.linkURL, field: .linkURL)
                        editor(placeholder: "Notes (optional)", text: $model.linkNotes, field: .linkNotes)
                    }
                case .search:
                    VStack(alignment: .leading, spacing: 8) {
                        editor(
                            placeholder: "Search MalexOS",
                            text: $model.text,
                            field: .primary
                        )
                        searchResultsList
                    }
                case .scratch:
                    editor(
                        placeholder: "Scratch a thought",
                        text: $model.text,
                        field: .primary
                    )
                case .focus:
                    VStack(alignment: .leading, spacing: 8) {
                        editor(
                            placeholder: "Deep work",
                            text: $model.focusSubject,
                            field: .focusSubject
                        )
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
                                            .font(.system(size: 11, weight: .medium))
                                            .foregroundStyle(onSurface)
                                            .lineLimit(1)
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 5)
                                            .background(model.selectedTaskId == mit.id ? card : Color.clear)
                                            .overlay(
                                                Capsule().stroke(
                                                    model.selectedTaskId == mit.id ? outline : hairline,
                                                    lineWidth: 1
                                                )
                                            )
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(model.isSaving)
                                }
                                Spacer(minLength: 0)
                            }
                        }
                    }
                }
            }

            if model.mode != .search, !model.uncheckedHabitChips.isEmpty {
                HStack(spacing: 6) {
                    ForEach(model.uncheckedHabitChips) { habit in
                        Button {
                            onToggleHabit(habit.id, true)
                        } label: {
                            Text(habit.name)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(onSurface)
                                .lineLimit(1)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .overlay(
                                    Capsule().stroke(hairline, lineWidth: 1)
                                )
                        }
                        .buttonStyle(.plain)
                        .disabled(model.isSaving)
                    }
                    Spacer(minLength: 0)
                }
            }

            HStack {
                Text(hintText)
                    .font(.system(size: 11))
                    .foregroundStyle(muted)
                Spacer()
                if let feedback = model.feedback, !feedback.isEmpty {
                    Text(feedback)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(model.feedbackIsError ? amber : muted)
                }
            }
        }
        .padding(16)
        .frame(width: 520, alignment: .topLeading)
        .background(surface)
        .overlay(
            RoundedRectangle(cornerRadius: 16)
                .stroke(outline, lineWidth: 1)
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

    private var hintText: String {
        switch model.mode {
        case .note: return "Return saves · Esc closes"
        case .task: return "Return saves · Esc closes"
        case .link: return "Return saves link · Esc closes"
        case .focus: return "Return starts focus · Esc closes"
        case .search: return "↑↓ selects · Return opens · Esc closes"
        case .scratch: return "Return appends scratchpad · Esc closes"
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
                .foregroundStyle(muted)
        } else if model.searchResults.isEmpty, !model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            Text("No matches")
                .font(.system(size: 12))
                .foregroundStyle(muted)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(model.searchResults.enumerated()), id: \.element.id) { index, result in
                    Button {
                        onOpenSearchResult(result)
                    } label: {
                        HStack(alignment: .top, spacing: 8) {
                            Text(result.kindBadge)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(muted)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 3)
                                .overlay(
                                    Capsule().stroke(hairline, lineWidth: 1)
                                )
                            VStack(alignment: .leading, spacing: 2) {
                                Text(result.title)
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(onSurface)
                                    .lineLimit(1)
                                if let subtitle = result.subtitle, !subtitle.isEmpty {
                                    Text(subtitle)
                                        .font(.system(size: 11))
                                        .foregroundStyle(muted)
                                        .lineLimit(1)
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 6)
                        .background(index == model.selectedSearchIndex ? card : Color.clear)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(index == model.selectedSearchIndex ? outline : Color.clear, lineWidth: 1)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func modePill(_ mode: SpotlightHUDMode) -> some View {
        let selected = model.mode == mode
        return Button {
            onModeChange(mode)
        } label: {
            Text(mode.title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(selected ? onSurface : muted)
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
                .background(selected ? card : Color.clear)
                .overlay(
                    Capsule().stroke(selected ? outline : hairline, lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
    }

    private func durationPill(_ preset: SpotlightFocusPreset) -> some View {
        let selected = model.focusPreset == preset
        return Button {
            model.focusPreset = preset
        } label: {
            Text(preset.title)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(selected ? onSurface : muted)
                .monospacedDigit()
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(selected ? card : Color.clear)
                .overlay(
                    Capsule().stroke(selected ? outline : hairline, lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
        .disabled(model.isSaving)
    }

    private func editor(placeholder: String, text: Binding<String>, field: Field) -> some View {
        TextField(placeholder, text: text)
            .textFieldStyle(.plain)
            .font(.system(size: 14))
            .foregroundStyle(onSurface)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .focused($focusedField, equals: field)
            .onSubmit(onSubmit)
            .disabled(model.isSaving)
    }
}
