import AppKit
import SwiftUI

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

    @State private var showFocusRating = false

    private let surface = Color(nsColor: HUDTitleFormatter.color(hex: "#141313"))
    private let card = Color(nsColor: HUDTitleFormatter.color(hex: "#1C1B1C"))
    private let hairline = Color(nsColor: HUDTitleFormatter.color(hex: "#2A292D"))
    private let outline = Color(nsColor: HUDTitleFormatter.color(hex: "#47464B"))
    private let onSurface = Color(nsColor: HUDTitleFormatter.color(hex: "#E5E2E1"))
    private let muted = Color(nsColor: HUDTitleFormatter.color(hex: "#919095"))
    private let water = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.waterCyanHex))
    private let amber = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.recoveryAmberHex))
    private let sleep = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.sleepIndigoHex))

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 10) {
                whoopStrip
                if model.status?.vitals.illnessActive == true {
                    illnessCallout
                }
                morningStrip
                eveningStrip
                macSummaryLine
                focusCard
                hydrationRow
                habitsSection
                mitPreview
                quickActionGrid
                footerRow
                feedbackLine
            }
            .padding(14)
        }
        .frame(width: 336, alignment: .topLeading)
        .frame(maxHeight: 640, alignment: .topLeading)
        .background(surface)
        .overlay(
            RoundedRectangle(cornerRadius: 0)
                .stroke(hairline, lineWidth: 1)
        )
        .onChange(of: model.status?.focus.active?.id) { _, _ in
            showFocusRating = false
        }
    }

    private var whoopStrip: some View {
        let vitals = model.status?.vitals
        let score = vitals?.recoveryScore
        let zone = vitals?.recoveryZone ?? .unknown
        let dot = Color(nsColor: HUDTitleFormatter.recoveryDotColor(zone: zone, recoveryScore: score))

        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Circle()
                    .fill(dot)
                    .frame(width: 8, height: 8)
                Text(HUDTitleFormatter.recoveryText(score))
                    .font(.system(size: 20, weight: .medium, design: .monospaced))
                    .foregroundStyle(onSurface)
                    .monospacedDigit()
                Spacer(minLength: 0)
                Text(whoopStatusLabel)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
            }

            if let budget = HUDTitleFormatter.recoveryBlockBudgetCopy(zone: zone) {
                HStack(spacing: 8) {
                    Text(budget)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(muted)
                    Spacer(minLength: 0)
                    if zone == .red, (model.status?.tasks.openMitCount ?? 0) > 1 {
                        Button {
                            guard !model.isRitualActionInFlight else { return }
                            onKeepMit1()
                        } label: {
                            Text("Keep MIT 1")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(onSurface)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .overlay(
                                    Capsule().stroke(hairline, lineWidth: 1)
                                )
                        }
                        .buttonStyle(.plain)
                        .disabled(model.isRitualActionInFlight)
                    }
                }
            }

            recoverySparkline

            HStack(spacing: 10) {
                metric(label: "HRV", value: formatHRV(vitals?.hrvMs))
                metric(label: "RHR", value: formatRHR(vitals?.rhrBpm))
                metric(label: "Sleep", value: formatSleep(vitals?.sleepMin))
            }

            if let strainLine = strainLine {
                Text(strainLine)
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(onSurface)
                    .monospacedDigit()
            }

            if let sleepLine = sleepNeedLine {
                Text(sleepLine)
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(sleep)
                    .monospacedDigit()
            }

            if let debtLine = sleepDebtLine {
                Text(debtLine)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(sleep)
            }

            HStack(spacing: 8) {
                Text(syncedAgoLabel)
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(muted)
                    .monospacedDigit()
                Spacer(minLength: 0)
                Button(action: onSyncWhoop) {
                    Text("Sync")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(muted)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .overlay(
                            Capsule().stroke(hairline, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
            }
        }
        .padding(10)
        .background(card)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var whoopStatusLabel: String {
        if model.offline {
            return HUDTitleFormatter.cachedOfflineLabel(cachedAt: model.cachedAt)
        }
        if model.status?.whoop.isStale == true {
            return "WHOOP · stale"
        }
        return "WHOOP"
    }

    private var strainLine: String? {
        guard let vitals = model.status?.vitals else { return nil }
        let live = vitals.strainLive ?? vitals.strain
        guard let live else { return nil }
        let locked = vitals.strainTargetState == "locked" || vitals.strainTarget == nil
        if locked {
            return "Strain \(HUDTitleFormatter.formatStrain(live)) / 21"
        }
        let target = vitals.strainTarget ?? 21
        var line = "Strain \(HUDTitleFormatter.formatStrain(live)) / \(HUDTitleFormatter.formatStrain(target))"
        if let remaining = vitals.strainRemaining {
            line += " · \(HUDTitleFormatter.formatStrain(remaining)) left"
        }
        return line
    }

    private var sleepNeedLine: String? {
        guard let status = model.status else { return nil }
        var parts: [String] = []
        if let need = status.circadian.sleepNeedMin ?? status.vitals.sleepNeedMin {
            parts.append("Need \(HUDTitleFormatter.formatMacDuration(minutes: need))")
        }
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
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var sleepDebtLine: String? {
        guard let payoff = model.status?.circadian.sleepDebtPayoff, payoff.nights > 0 else {
            return nil
        }
        return "Clear \(payoff.debtMin)m debt: +\(payoff.extraPerNight)m × \(payoff.nights)n"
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
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = TimeZone(secondsFromGMT: 0)
        parser.dateFormat = "yyyy-MM-dd"
        guard let date = parser.date(from: dayDate) else {
            return dayDate.isEmpty ? "No score" : dayDate
        }
        let display = DateFormatter()
        display.locale = Locale(identifier: "en_US_POSIX")
        display.timeZone = TimeZone(secondsFromGMT: 0)
        display.dateFormat = "MMM d"
        return display.string(from: date)
    }

    private var syncedAgoLabel: String {
        guard let raw = model.status?.whoop.lastSyncedAt,
              let date = HUDTitleFormatter.parseTimestamp(raw) else {
            return "Synced —"
        }
        let minutes = max(0, Int(model.now.timeIntervalSince(date) / 60))
        if minutes < 1 { return "Synced just now" }
        return "Synced \(minutes)m ago"
    }

    @ViewBuilder
    private var morningStrip: some View {
        let hour = model.status?.circadian.localHour ?? Calendar.current.component(.hour, from: model.now)
        if model.status != nil, hour < 13, model.status?.rituals?.morningDoneAt == nil {
            let drafts = model.status?.rituals?.yesterdayTomorrowMitDrafts ?? []
            VStack(alignment: .leading, spacing: 6) {
                Text("Morning plan unlocked")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(onSurface)
                HStack(spacing: 8) {
                    Button {
                        guard !model.isRitualActionInFlight else { return }
                        onLockMorningPlan(false)
                    } label: {
                        Text("Lock Plan")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(onSurface)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .overlay(Capsule().stroke(outline, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isRitualActionInFlight)
                    if !drafts.isEmpty {
                        Button {
                            guard !model.isRitualActionInFlight else { return }
                            onLockMorningPlan(true)
                        } label: {
                            Text("+ Promote \(drafts.count) drafts")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(onSurface)
                                .lineLimit(1)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 4)
                                .overlay(Capsule().stroke(hairline, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                        .disabled(model.isRitualActionInFlight)
                    }
                    Spacer(minLength: 0)
                }
            }
            .padding(10)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    @ViewBuilder
    private var eveningStrip: some View {
        let hour = model.status?.circadian.localHour ?? Calendar.current.component(.hour, from: model.now)
        if model.status != nil, hour >= 18, model.status?.rituals?.eveningDoneAt == nil {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Evening shutdown")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(onSurface)
                    Spacer(minLength: 0)
                    Button(action: onCloseDay) {
                        Text("Close the Day")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(onSurface)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .overlay(Capsule().stroke(outline, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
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
            .padding(10)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    private func inlineRating(title: String, onSelect: @escaping (Int) -> Void) -> some View {
        HStack(spacing: 4) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)
                .frame(width: 48, alignment: .leading)
            ForEach(1...5, id: \.self) { rating in
                Button {
                    guard !model.isRitualActionInFlight else { return }
                    onSelect(rating)
                } label: {
                    Text("\(rating)")
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(onSurface)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                        .overlay(
                            RoundedRectangle(cornerRadius: 6)
                                .stroke(hairline, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
                .disabled(model.isRitualActionInFlight)
            }
        }
    }

    @ViewBuilder
    private var macSummaryLine: some View {
        if let status = model.status, let mac = status.todayMac, mac.activeMin > 0 {
            let unlogged = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
            HStack(spacing: 8) {
                Text("Mac · \(HUDTitleFormatter.formatMacDuration(minutes: mac.deepWorkMin)) deep work")
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(muted)
                    .monospacedDigit()
                Spacer(minLength: 0)
                if unlogged >= 25 {
                    Button {
                        guard !model.isHarvestInFlight else { return }
                        onHarvestUnlogged()
                    } label: {
                        Text("+\(unlogged)m unlogged · Save")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(onSurface)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .overlay(
                                Capsule().stroke(hairline, lineWidth: 1)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isHarvestInFlight)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var illnessCallout: some View {
        Text("Illness signal is active. Keep today lighter.")
            .font(.system(size: 12))
            .foregroundStyle(amber)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(amber.opacity(0.12))
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(amber.opacity(0.45), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var focusCard: some View {
        let active = model.status?.focus.active
        return VStack(alignment: .leading, spacing: 8) {
            Text("Focus")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)

            if let active {
                Text(active.subject)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(onSurface)
                    .lineLimit(1)
                Text(liveFocusClock(active))
                    .font(.system(size: 22, weight: .medium, design: .monospaced))
                    .foregroundStyle(onSurface)
                    .monospacedDigit()
                HStack(spacing: 6) {
                    actionButton(
                        active.pausedAt == nil ? "Pause" : "Resume",
                        emphasized: true,
                        action: onPauseResumeFocus
                    )
                    actionButton("Finish + Rate (1–5)", emphasized: false) {
                        showFocusRating.toggle()
                    }
                }
                if showFocusRating {
                    ratingRow
                }
            } else {
                Text("No session running")
                    .font(.system(size: 13))
                    .foregroundStyle(muted)
                HStack(spacing: 6) {
                    presetChip("25m") {
                        onStartFocusPreset("Deep work", "pomodoro", 25)
                    }
                    presetChip("50m") {
                        onStartFocusPreset("Deep work", "countdown", 50)
                    }
                    presetChip("Stopwatch") {
                        onStartFocusPreset("Deep work", "stopwatch", nil)
                    }
                }
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(card)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var ratingRow: some View {
        HStack(spacing: 4) {
            ForEach(1...5, id: \.self) { rating in
                Button {
                    showFocusRating = false
                    onStopFocusWithRating(rating)
                } label: {
                    Text("\(rating)")
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(onSurface)
                        .monospacedDigit()
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .overlay(
                            RoundedRectangle(cornerRadius: 6)
                                .stroke(outline, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
            }
            Button {
                showFocusRating = false
                onStopFocusWithRating(nil)
            } label: {
                Text("Skip")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 6)
                    .overlay(
                        RoundedRectangle(cornerRadius: 6)
                            .stroke(hairline, lineWidth: 1)
                    )
            }
            .buttonStyle(.plain)
        }
    }

    private var hydrationRow: some View {
        let today = model.status?.hydration.todayBottles
        let goal = model.status?.hydration.goalBottles
        let label: String = {
            guard let today, let goal else { return "—/—" }
            return "\(HUDTitleFormatter.formatBottles(today))/\(goal)"
        }()
        let progress: Double = {
            guard let today, let goal, goal > 0 else { return 0 }
            return min(1, today / Double(goal))
        }()
        let canUndo = (today ?? 0) > 0

        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Hydration")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
                Spacer()
                Text(label)
                    .font(.system(size: 13, weight: .medium, design: .monospaced))
                    .foregroundStyle(water)
                    .monospacedDigit()
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(hairline)
                    Capsule()
                        .fill(water)
                        .frame(width: max(4, geo.size.width * progress))
                }
            }
            .frame(height: 4)
            HStack(spacing: 6) {
                actionButton("+½", emphasized: false, tint: water, action: onHydrateHalf)
                actionButton("+1 Bottle", emphasized: false, tint: water, action: onHydrateBottle)
                if canUndo {
                    actionButton("Undo", emphasized: false, action: onHydrateUndo)
                }
            }
        }
        .padding(10)
        .background(card)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    @ViewBuilder
    private var habitsSection: some View {
        let items = model.status?.habits.items ?? []
        let hour = model.status?.circadian.localHour ?? Calendar.current.component(.hour, from: model.now)
        let groups = HUDTitleFormatter.groupedHabits(items, localHour: hour)
        if !groups.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Today's Habits")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(muted)
                    Spacer()
                    if let remaining = model.status?.habits.remaining {
                        Text("\(remaining) left")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(muted)
                            .monospacedDigit()
                    }
                }
                ForEach(groups, id: \.window) { group in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(group.window.title)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(muted)
                        ForEach(group.items) { habit in
                            Button {
                                onToggleHabit(habit.id, !habit.completed)
                            } label: {
                                HStack(spacing: 8) {
                                    RoundedRectangle(cornerRadius: 3)
                                        .stroke(habit.completed ? muted : outline, lineWidth: 1)
                                        .background(
                                            RoundedRectangle(cornerRadius: 3)
                                                .fill(habit.completed ? muted.opacity(0.35) : Color.clear)
                                        )
                                        .frame(width: 12, height: 12)
                                    Text(habit.name)
                                        .font(.system(size: 12, weight: .medium))
                                        .foregroundStyle(habit.completed ? muted : onSurface)
                                        .strikethrough(habit.completed, color: muted)
                                        .lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .padding(.vertical, 3)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(10)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    @ViewBuilder
    private var mitPreview: some View {
        let mits = Array((model.status?.tasks.resolvedOpenMits ?? []).prefix(3))
        if !mits.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Top MITs")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
                ForEach(Array(mits.enumerated()), id: \.offset) { _, mit in
                    HStack(spacing: 8) {
                        if !mit.id.isEmpty {
                            Button {
                                onCompleteTask(mit.id)
                            } label: {
                                Text("○")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(onSurface)
                                    .frame(width: 18, height: 18)
                            }
                            .buttonStyle(.plain)
                            .help("Complete MIT")
                        }
                        Text(mit.title)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(onSurface)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                        if !mit.id.isEmpty {
                            Button {
                                onStartMitFocus(mit.title, mit.id)
                            } label: {
                                Text("Focus")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(onSurface)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .overlay(
                                        Capsule().stroke(outline, lineWidth: 1)
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(10)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    private var quickActionGrid: some View {
        let pauseTitle = model.trackingPaused ? "Resume Tracking" : "Pause Tracking"
        let hologramTitle = model.hologramVisible ? "Hide Hologram" : "Ambient Hologram"
        let pillTitle = model.focusPillEnabled ? "Hide Focus Pill" : "Focus Pill"

        return VStack(spacing: 6) {
            HStack(spacing: 6) {
                gridButton("Quick Capture", hint: "⌥Space", action: onOpenSpotlight)
                gridButton(pauseTitle, hint: nil, action: onTogglePause)
            }
            HStack(spacing: 6) {
                gridButton("Screen Snap OCR", hint: "⌘⇧V", action: onScreenOCR)
                gridButton("Region OCR (⌘⇧R)", hint: "⌘⇧R", action: onRegionOCR)
            }
            HStack(spacing: 6) {
                gridButton(pillTitle, hint: nil, action: onToggleFocusPill)
                gridButton(hologramTitle, hint: nil, action: onToggleHologram)
            }
        }
    }

    private var footerRow: some View {
        HStack(spacing: 8) {
            footerButton("Open MalexOS", action: onOpenMain)
            footerButton("Preferences", action: onOpenPreferences)
            Spacer(minLength: 0)
            footerButton("Quit", action: onQuit)
        }
        .padding(.top, 2)
    }

    @ViewBuilder
    private var feedbackLine: some View {
        if let feedback = model.feedback, !feedback.isEmpty {
            Text(feedback)
                .font(.system(size: 11))
                .foregroundStyle(model.feedbackIsError ? amber : muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if model.offline {
            Text(HUDTitleFormatter.cachedOfflineLabel(cachedAt: model.cachedAt))
                .font(.system(size: 11))
                .foregroundStyle(muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if let error = model.lastError, !error.isEmpty {
            Text(error)
                .font(.system(size: 11))
                .foregroundStyle(muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func liveFocusClock(_ active: DesktopStatus.ActiveFocus) -> String {
        HUDTitleFormatter.formatFocusDisplayClock(focus: active, now: model.now).clock
    }

    private func metric(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(muted)
            Text(value)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(onSurface)
                .monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func actionButton(
        _ title: String,
        emphasized: Bool,
        tint: Color? = nil,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(tint ?? onSurface)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(emphasized ? Color(nsColor: HUDTitleFormatter.color(hex: "#201F20")) : Color.clear)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(tint ?? outline, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private func presetChip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(onSurface)
                .monospacedDigit()
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(outline, lineWidth: 1)
                )
        }
        .buttonStyle(.plain)
    }

    private func gridButton(_ title: String, hint: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(onSurface)
                    .lineLimit(1)
                if let hint {
                    Text(hint)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(muted)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private func footerButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)
        }
        .buttonStyle(.plain)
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
}
