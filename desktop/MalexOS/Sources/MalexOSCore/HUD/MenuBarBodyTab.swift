import SwiftUI

extension MenuBarPopoverView {
    // MARK: - Body

    var bodyTab: some View {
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
                                        onCommand(.keepMit1)
                                    }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                                    .disabled(model.isRitualActionInFlight)
                                }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                    Button("Sync WHOOP") { onCommand(.syncWhoop) }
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

    @ViewBuilder
    private var macTodayCard: some View {
        if let status = model.status, let mac = status.todayMac {
            let unlogged = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
            let topApps = Array((mac.topApps ?? []).prefix(3))
            let maxMinutes = max(topApps.map(\.minutes).max() ?? 1, 1)
            ObsidianSectionCard {
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("Mac Today")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        Spacer(minLength: 0)
                        Button("Live Activity →") {
                            onCommand(.openMainWindow(path: "/activity"))
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(ObsidianTokens.secondaryText)
                    }
                    HStack(spacing: 10) {
                        metric(label: "Deep work", value: HUDTitleFormatter.formatMacDuration(minutes: mac.deepWorkMin))
                        metric(label: "Active", value: HUDTitleFormatter.formatMacDuration(minutes: mac.activeMin))
                        metric(label: "Late-night", value: HUDTitleFormatter.formatMacDuration(minutes: mac.lateNightScreenMin))
                    }
                    if mac.avgFocusQuality != nil || (mac.topProjects?.isEmpty == false) {
                        HStack(spacing: 8) {
                            if let quality = mac.avgFocusQuality {
                                Text("Focus Q\(quality)")
                                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                                    .foregroundStyle(quality >= 75 ? ObsidianTokens.recoveryGreen : ObsidianTokens.secondaryText)
                                    .monospacedDigit()
                            }
                            if let topProj = mac.topProjects?.first {
                                Text("· \(topProj.project) \(topProj.minutes)m")
                                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                                    .foregroundStyle(ObsidianTokens.mutedText)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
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
                                onCommand(.harvestUnloggedDeepWork)
                            }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                            .disabled(model.isHarvestInFlight)
                        }
                        Spacer(minLength: 0)
                        Button(model.trackingPaused ? "Resume Tracking" : "Pause Tracking") {
                            onCommand(.toggleTrackingPause)
                        }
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
                    Button(model.trackingPaused ? "Resume Tracking" : "Pause Tracking") {
                        onCommand(.toggleTrackingPause)
                    }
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
                        onCommand(.lockMorningPlan(promoteYesterdayDrafts: false))
                    }
                    .buttonStyle(ObsidianPrimaryButtonStyle())
                    .disabled(model.isRitualActionInFlight)
                    if !drafts.isEmpty {
                        Button("Promote \(drafts.count) drafts") {
                            guard !model.isRitualActionInFlight else { return }
                            onCommand(.lockMorningPlan(promoteYesterdayDrafts: true))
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
                    Button("Close the Day") { onCommand(.closeDay) }
                        .buttonStyle(ObsidianPrimaryButtonStyle())
                }
                if model.status?.rituals?.dayRating == nil {
                    inlineRating(title: "Day") { rating in
                        onCommand(.saveDayCheckin(dayRating: rating, energyLevel: nil))
                    }
                }
                if model.status?.rituals?.energyLevel == nil {
                    inlineRating(title: "Energy") { rating in
                        onCommand(.saveDayCheckin(dayRating: nil, energyLevel: rating))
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
}
