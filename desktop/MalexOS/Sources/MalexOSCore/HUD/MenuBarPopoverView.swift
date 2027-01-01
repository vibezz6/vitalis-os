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

    @State private var showAllHabits = false
    @State private var hoveredMitID: String?

    var body: some View {
        VStack(spacing: 0) {
            pinnedHeader
            Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
            ScrollView(.vertical, showsIndicators: true) {
                VStack(alignment: .leading, spacing: 10) {
                    whoopHero
                    if model.status?.vitals.illnessActive == true {
                        illnessCallout
                    }
                    ritualBanner
                    executionStack
                    hydrationBar
                    macHarvestPill
                    captureRow
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
            }
            Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
            pinnedChromeStrip
            pinnedFooter
        }
        .frame(width: 368)
        .frame(maxHeight: 640, alignment: .top)
        .background(ObsidianTokens.surface)
    }

    private var pinnedHeader: some View {
        let vitals = model.status?.vitals
        let score = vitals?.recoveryScore
        let zone = vitals?.recoveryZone ?? .unknown
        let dots = HUDTitleFormatter.sparklineDots(from: model.status?.recentRecoveries)

        return HStack(spacing: 8) {
            Circle()
                .fill(ObsidianTokens.recoveryColor(zone: zone, score: score))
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
            VStack(alignment: .trailing, spacing: 1) {
                Text(whoopStatusLabel)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .lineLimit(1)
                if model.status?.whoop.lastSyncErrorCode == "partial_sync" {
                    Text("Partial sync")
                        .font(.system(size: 9, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText.opacity(0.72))
                        .lineLimit(1)
                }
            }
            Button("Sync", action: onSyncWhoop)
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
        }
        .padding(.horizontal, 12)
        .frame(height: 52)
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
                }

                recoverySparkline

                HStack(spacing: 10) {
                    metric(label: "HRV", value: formatHRV(vitals?.hrvMs))
                    metric(label: "RHR", value: formatRHR(vitals?.rhrBpm))
                    metric(label: "Sleep", value: formatSleep(vitals?.sleepMin))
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

                if let debtLine = sleepDebtLine {
                    Text(debtLine)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.sleepIndigo)
                }
            }
        }
    }

    private var whoopStatusLabel: String {
        if model.offline {
            return HUDTitleFormatter.cachedOfflineLabel(cachedAt: model.cachedAt)
        }
        if model.status?.whoop.isStale == true {
            return "stale"
        }
        return "WHOOP"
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

    @ViewBuilder
    private var ritualBanner: some View {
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

    private var executionStack: some View {
        VStack(alignment: .leading, spacing: 10) {
            focusHero
            mitPreview
            habitsSection
        }
    }

    private var focusHero: some View {
        let active = model.status?.focus.active
        return ObsidianSectionCard {
            VStack(alignment: .leading, spacing: 8) {
                Text("Focus")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)

                if let active {
                    Text(active.subject)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .lineLimit(1)
                    HStack(spacing: 8) {
                        Circle()
                            .fill(ObsidianTokens.primaryText)
                            .frame(width: 6, height: 6)
                            .opacity(active.pausedAt == nil ? 0.95 : 0.35)
                        Text(liveFocusClock(active))
                            .font(.system(size: 28, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.primaryText)
                            .monospacedDigit()
                    }
                    HStack(spacing: 6) {
                        Button(active.pausedAt == nil ? "Pause" : "Resume", action: onPauseResumeFocus)
                            .buttonStyle(ObsidianPillButtonStyle())
                        Button("Stop") {
                            onStopFocusWithRating(nil)
                        }
                        .buttonStyle(ObsidianPillButtonStyle())
                    }
                    ratingRow
                } else {
                    Text("No session running")
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    HStack(spacing: 6) {
                        Button("25m") { onStartFocusPreset("Deep work", "pomodoro", 25) }
                            .buttonStyle(ObsidianPillButtonStyle())
                        Button("50m") { onStartFocusPreset("Deep work", "countdown", 50) }
                            .buttonStyle(ObsidianPillButtonStyle())
                        Button("Open") { onStartFocusPreset("Deep work", "stopwatch", nil) }
                            .buttonStyle(ObsidianPillButtonStyle())
                    }
                }
            }
        }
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

    private var hydrationBar: some View {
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

        return ObsidianSectionCard {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Hydration")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    Spacer()
                    Text(label)
                        .font(.system(size: 13, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.waterCyan)
                        .monospacedDigit()
                }
                ObsidianSegmentedBar(
                    progress: progress,
                    segments: segments,
                    fill: ObsidianTokens.waterCyan
                )
                HStack(spacing: 6) {
                    Button("+½", action: onHydrateHalf)
                        .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan))
                    Button("+1 Bottle", action: onHydrateBottle)
                        .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan))
                    if canUndo {
                        Button("Undo", action: onHydrateUndo)
                            .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan))
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var habitsSection: some View {
        let items = model.status?.habits.items ?? []
        let hour = model.status?.circadian.localHour ?? Calendar.current.component(.hour, from: model.now)
        let window = HUDTitleFormatter.habitWindow(forHour: hour)
        let currentItems = items.filter { HUDTitleFormatter.resolvedHabitWindow($0.timeOfDay) == window }
        let remaining = currentItems.filter { !$0.isSettled }.count
        let visibleCurrent = showAllHabits ? currentItems : Array(currentItems.prefix(4))
        let otherGroups = HUDTitleFormatter.groupedHabits(items, localHour: hour).filter { $0.window != window }

        if !items.isEmpty {
            ObsidianSectionCard {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("\(window.title) · \(remaining) left")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        Spacer()
                    }
                    ForEach(visibleCurrent) { habit in
                        habitRow(habit)
                    }
                    if showAllHabits {
                        ForEach(otherGroups, id: \.window) { group in
                            Text(group.window.title)
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .padding(.top, 4)
                            ForEach(group.items) { habit in
                                habitRow(habit)
                            }
                        }
                    }
                    if !otherGroups.isEmpty || currentItems.count > 4 {
                        Button(showAllHabits ? "Show current window" : "Show all habits") {
                            showAllHabits.toggle()
                        }
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    }
                }
            }
        }
    }

    private func habitRow(_ habit: DesktopStatus.HabitItem) -> some View {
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
                    .frame(width: 14, height: 14)
                Text(habit.name)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(settled ? ObsidianTokens.mutedText : ObsidianTokens.primaryText)
                    .strikethrough(settled, color: ObsidianTokens.mutedText)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .frame(height: 28)
            .padding(.horizontal, 6)
        }
        .buttonStyle(ObsidianRowButtonStyle())
    }

    @ViewBuilder
    private var mitPreview: some View {
        let mits = Array((model.status?.tasks.resolvedOpenMits ?? []).prefix(3))
        if !mits.isEmpty {
            ObsidianSectionCard {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Top MITs")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    ForEach(Array(mits.enumerated()), id: \.offset) { index, mit in
                        mitRow(mit, index: index)
                    }
                }
            }
        }
    }

    private func mitRow(_ mit: DesktopStatus.OpenMitItem, index: Int) -> some View {
        let slot = mit.slot ?? (index + 1)
        let hoverKey = mit.id.isEmpty ? mit.title : mit.id
        return HStack(spacing: 8) {
            if !mit.id.isEmpty {
                Button {
                    onCompleteTask(mit.id)
                } label: {
                    Circle()
                        .stroke(ObsidianTokens.hairline, lineWidth: 1)
                        .frame(width: 16, height: 16)
                }
                .buttonStyle(.plain)
                .help("Complete MIT")
            } else {
                Circle()
                    .stroke(ObsidianTokens.hairline, lineWidth: 1)
                    .frame(width: 16, height: 16)
            }
            Text(mit.title)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(ObsidianTokens.primaryText)
                .lineLimit(1)
            Spacer(minLength: 0)
            Text(String(format: "%02d", slot))
                .font(.system(size: 10, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.mutedText)
            if !mit.id.isEmpty, hoveredMitID == hoverKey {
                Button("Focus") {
                    onStartMitFocus(mit.title, mit.id)
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 36)
        .background(hoveredMitID == hoverKey ? ObsidianTokens.surfaceContainer : Color.clear)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .onHover { hovering in
            hoveredMitID = hovering ? hoverKey : (hoveredMitID == hoverKey ? nil : hoveredMitID)
        }
    }

    @ViewBuilder
    private var macHarvestPill: some View {
        if let status = model.status, let mac = status.todayMac, mac.activeMin > 0 {
            let unlogged = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
            HStack(spacing: 8) {
                Text("Mac · \(HUDTitleFormatter.formatMacDuration(minutes: mac.deepWorkMin)) deep work")
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .monospacedDigit()
                Spacer(minLength: 0)
                if unlogged >= 25 {
                    Button("+\(unlogged)m · Save") {
                        guard !model.isHarvestInFlight else { return }
                        onHarvestUnlogged()
                    }
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    .disabled(model.isHarvestInFlight)
                }
            }
        }
    }

    private var captureRow: some View {
        let pauseTitle = model.trackingPaused ? "Resume" : "Pause"
        return VStack(spacing: 6) {
            HStack(spacing: 6) {
                capturePill("Capture", keycap: "⌥Space", action: onOpenSpotlight)
                capturePill("Snap", keycap: "⌘⇧V", action: onScreenOCR)
            }
            HStack(spacing: 6) {
                capturePill("Region", keycap: "⌘⇧R", action: onRegionOCR)
                capturePill(pauseTitle, keycap: nil, action: onTogglePause)
            }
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

    @ViewBuilder
    private var pinnedChromeStrip: some View {
        if let line = chromeStripText {
            Text(line.text)
                .font(.system(size: 11))
                .foregroundStyle(line.isError ? ObsidianTokens.recoveryAmber : ObsidianTokens.mutedText)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 4)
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
            footerButton("Open MalexOS", action: onOpenMain)
            footerButton("Preferences", action: onOpenPreferences)
            footerButton(model.focusPillEnabled ? "Hide Pill" : "Focus Pill", action: onToggleFocusPill)
            footerButton(model.hologramVisible ? "Hide Hologram" : "Hologram", action: onToggleHologram)
            Spacer(minLength: 0)
            footerButton("Quit", action: onQuit)
        }
        .padding(.horizontal, 12)
        .frame(height: 36)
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
