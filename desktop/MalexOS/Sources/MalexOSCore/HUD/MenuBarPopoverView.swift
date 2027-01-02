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
    @Published var regularTaskAddClearNonce: Int = 0
    @Published var mitAddClearNonce: Int = 0
    @Published var scratchpadClearNonce: Int = 0
    @Published var lockInIdleAwaySeconds: Int? = nil
    @Published var simpleMode: Bool = false
    @Published var permissionsNeedAttention: Bool = false
}

struct MenuBarPopoverView: View {
    @ObservedObject var model: MenuBarPopoverModel

    var onCommand: (MalexCommand) -> Void
    var onLoadSnapThumbnail: (String) -> NSImage?

    @State var showAllHabits = false
    @State var habitsExpanded = false
    @State var hoveredMitID: String?
    @State var captureDraft = ""
    @State var captureMode: InlineCaptureMode = .note
    @State var mitDraft = ""
    @State var taskDraft = ""
    @State var showCompletedTasks = false
    @State var hoveredTaskID: String?
    @State var scratchDraft = ""
    @State var snapThumbnails: [String: NSImage] = [:]
    @State var thumbnailGeneration = 0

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
        .onChange(of: model.regularTaskAddClearNonce) { _, _ in
            taskDraft = ""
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
            Button("Sync") { onCommand(.syncWhoop) }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        }
    }

    private var tabSwitcher: some View {
        let openTaskCount = model.status?.tasks.openTaskCount ?? (model.status?.tasks.openMitCount ?? 0)
        return HStack(spacing: 4) {
            tabButton(.now, badge: openTaskCount)
            tabButton(.capture, badge: model.snapTodayCount)
            tabButton(.body, badge: 0)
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

    // MARK: - Footer

    @ViewBuilder
    var feedbackBar: some View {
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
            footerButton("Sleep") { onCommand(.enterSleepMode) }
                .help("Enter Sleep Mode — Night Sanctuary")
            footerButton("Open") { onCommand(.openMainWindow(path: nil)) }
            footerButton("Prefs") { onCommand(.openPreferences) }
            Button {
                onCommand(.openPermissions)
            } label: {
                HStack(spacing: 4) {
                    if model.permissionsNeedAttention {
                        Circle()
                            .fill(ObsidianTokens.recoveryAmber)
                            .frame(width: 5, height: 5)
                    }
                    Text("Perms")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(model.permissionsNeedAttention ? ObsidianTokens.recoveryAmber : ObsidianTokens.mutedText)
                }
            }
            .buttonStyle(.plain)
            .help("macOS Screen Recording & Accessibility Permissions")
            footerButton("Bar") { onCommand(.toggleFocusPill) }
                .help(model.focusPillEnabled ? "Top Lock-In Bar on" : "Top Lock-In Bar off")
            Spacer(minLength: 0)
            footerButton("Quit") { onCommand(.quitApp) }
        }
        .padding(.horizontal, 12)
        .frame(height: 36)
    }

    // MARK: - Shared Helpers

    func liveFocusClock(_ active: DesktopStatus.ActiveFocus) -> String {
        HUDTitleFormatter.formatFocusDisplayClock(focus: active, now: model.now).clock
    }

    func metric(label: String, value: String) -> some View {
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

    func footerButton(_ title: String, action: @escaping () -> Void) -> some View {
        FooterHoverButton(title: title, action: action)
    }

    func formatHRV(_ value: Double?) -> String {
        guard let value else { return "—" }
        return "\(Int(value.rounded())) ms"
    }

    func formatRHR(_ value: Double?) -> String {
        guard let value else { return "—" }
        return "\(Int(value.rounded())) bpm"
    }

    func formatSleep(_ minutes: Double?) -> String {
        guard let minutes else { return "—" }
        let total = max(0, Int(minutes.rounded()))
        let hours = total / 60
        let mins = total % 60
        if hours > 0 { return "\(hours)h \(mins)m" }
        return "\(mins)m"
    }

    func sparklineTooltip(_ recovery: RecentRecovery) -> String {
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

    func copyToPasteboard(_ text: String) {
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

struct CompactCard<Content: View>: View {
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

struct FooterHoverButton: View {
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
