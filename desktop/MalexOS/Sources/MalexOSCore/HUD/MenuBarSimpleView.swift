import SwiftUI

extension MenuBarPopoverView {
    // MARK: - Simple Mode (Single-Screen Tabless Popover)

    var simpleModeBody: some View {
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
                Button("Sync") { onCommand(.syncWhoop) }
                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
            }
            .padding(.horizontal, 12)
            .frame(height: 42)

            Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)

            ScrollView(.vertical, showsIndicators: false) {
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
                                Button(active.pausedAt == nil ? "Pause" : "Resume") {
                                    onCommand(.pauseResumeFocus)
                                }
                                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                                Button("End") { onCommand(.stopFocus(rating: nil)) }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                            }
                        } else {
                            HStack(spacing: 6) {
                                ForEach(Array(LockInPreset.defaults.prefix(2))) { preset in
                                    Button {
                                        onCommand(.startLockInPreset(preset))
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
                                Button("Trim") { onCommand(.trimLockInIdle) }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                                Button("Keep") { onCommand(.keepLockInIdle) }
                                    .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                            }
                        }
                    }
                }

                CompactCard {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("Top Priorities")
                                .font(.system(size: 10, weight: .medium))
                                .foregroundStyle(ObsidianTokens.mutedText)
                            Spacer()
                            Text("\(model.status?.tasks.mitCompleted ?? 0)/3")
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .monospacedDigit()
                        }
                        ForEach(Array(mits.enumerated()), id: \.element.id) { index, mit in
                            mitRow(mit, index: index)
                        }
                        if (model.status?.tasks.mitPlanned ?? 0) < 3 && mits.count < 3 {
                            HStack(spacing: 6) {
                                TextField("+ Add MIT", text: $mitDraft)
                                    .textFieldStyle(.plain)
                                    .font(.system(size: 11))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                    .onSubmit {
                                        let trimmed = mitDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                                        guard !trimmed.isEmpty else { return }
                                        onCommand(.inlineCaptureTask(title: trimmed, isPriority: true))
                                    }
                                Button("Add") {
                                    let trimmed = mitDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                                    guard !trimmed.isEmpty else { return }
                                    onCommand(.inlineCaptureTask(title: trimmed, isPriority: true))
                                }
                                .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                            }
                            .frame(height: 24)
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
                        Button("+1") { onCommand(.hydrateBottle) }
                            .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                    }
                }
                }
                .padding(12)
            }
            Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
            feedbackBar
            HStack(spacing: 10) {
                footerButton("Snap") { onCommand(.captureSnapRegion(targetAppPID: nil)) }
                footerButton("Sleep") { onCommand(.enterSleepMode) }
                footerButton("Open") { onCommand(.openMainWindow(path: nil)) }
                Spacer(minLength: 0)
                if model.permissionsNeedAttention {
                    footerButton("Perms") { onCommand(.openPermissions) }
                }
                footerButton("Prefs") { onCommand(.openPreferences) }
            }
            .padding(.horizontal, 12)
            .frame(height: 34)
        }
        .frame(width: 320)
    }
}
