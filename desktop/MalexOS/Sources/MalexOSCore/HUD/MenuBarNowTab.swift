import SwiftUI

extension MenuBarPopoverView {
    // MARK: - Now

    var nowTab: some View {
        VStack(alignment: .leading, spacing: 6) {
            autopilotCueBar
            inlineQuickCapture
            focusPowerCard
            mitCard
            todayTasksCard
            compactHabitsCard
            compactHydrationBar
            snapActionStrip
        }
    }


    @ViewBuilder
    private var autopilotCueBar: some View {
        if let status = model.status, let cue = HUDTitleFormatter.nextAutopilotCue(status: status) {
            HStack(spacing: 8) {
                Circle()
                    .fill(cue.isUrgent ? ObsidianTokens.recoveryAmber : ObsidianTokens.recoveryGreen)
                    .frame(width: 6, height: 6)
                Text(cue.label)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.primaryText)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Button(cue.cta) {
                    switch cue.action {
                    case .harvestDeepWork:
                        guard !model.isHarvestInFlight else { return }
                        onCommand(.harvestUnloggedDeepWork)
                    case .enterSleepMode:
                        onCommand(.enterSleepMode)
                    case .focusMit(let taskId, let title, _):
                        onCommand(.startMitFocus(title: title, taskId: taskId))
                    case .logWater:
                        onCommand(.hydrateBottle)
                    }
                }
                .buttonStyle(ObsidianPillButtonStyle(
                    tint: cue.isUrgent ? ObsidianTokens.recoveryAmber : ObsidianTokens.recoveryGreen,
                    minHeight: 20
                ))
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(ObsidianTokens.surfaceLow)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(
                        (cue.isUrgent ? ObsidianTokens.recoveryAmber : ObsidianTokens.recoveryGreen).opacity(0.35),
                        lineWidth: 1
                    )
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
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
            onCommand(.inlineCaptureNote(trimmed))
        case .task:
            onCommand(.inlineCaptureTask(title: trimmed, isPriority: false))
        case .scratch:
            onCommand(.inlineAppendScratchpad(trimmed))
        }
    }

    private var focusPowerCard: some View {
        let active = model.status?.focus.active
        let loggedToday = model.status?.focus.loggedMinToday ?? 0
        return CompactCard {
            VStack(alignment: .leading, spacing: 6) {
                if loggedToday > 0 && active == nil {
                    HStack {
                        Text("Lock-In")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        Spacer(minLength: 0)
                        Text("Today · \(HUDTitleFormatter.formatMacDuration(minutes: Double(loggedToday)))")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.recoveryGreen)
                            .monospacedDigit()
                    }
                }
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
                            Button("+5m") { onCommand(.extendFocus(minutes: 5)) }
                                .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                        }
                        Button(active.pausedAt == nil ? "Pause" : "Resume") {
                            onCommand(.pauseResumeFocus)
                        }
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                        Button("Stop") {
                            onCommand(.stopFocus(rating: nil))
                        }
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 22))
                    }
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                        ForEach(Array(LockInPreset.defaults.prefix(4))) { preset in
                            Button {
                                onCommand(.startLockInPreset(preset))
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
                        Button("Trim") { onCommand(.trimLockInIdle) }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                        Button("Keep") { onCommand(.keepLockInIdle) }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                    }
                    .padding(.top, 2)
                }
            }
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
                        .foregroundStyle(completed >= 3 ? ObsidianTokens.recoveryGreen : ObsidianTokens.mutedText)
                        .monospacedDigit()
                }
                if mits.isEmpty && !canAdd {
                    Text("All 3 MITs completed today.")
                        .font(.system(size: 11))
                        .foregroundStyle(ObsidianTokens.recoveryGreen)
                }
                ForEach(Array(mits.enumerated()), id: \.element.id) { index, mit in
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
                            .disabled(mitDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    .frame(height: 26)
                }
            }
        }
    }

    private func submitMit() {
        let trimmed = mitDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onCommand(.inlineCaptureTask(title: trimmed, isPriority: true))
    }

    private func submitRegularTask() {
        let trimmed = taskDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        onCommand(.addRegularTask(title: trimmed))
    }

    func mitRow(_ mit: DesktopStatus.OpenMitItem, index: Int) -> some View {
        let slot = mit.slot ?? (index + 1)
        let hoverKey = mit.id.isEmpty ? mit.title : mit.id
        let isHovered = hoveredMitID == hoverKey
        return HStack(spacing: 6) {
            Text(String(format: "%02d", slot))
                .font(.system(size: 10, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.mutedText)
                .frame(width: 16, alignment: .leading)
            if !mit.id.isEmpty {
                Button {
                    onCommand(.setTaskDone(taskId: mit.id, done: true))
                } label: {
                    Circle()
                        .stroke(ObsidianTokens.hairline, lineWidth: 1.2)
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
            Spacer(minLength: 4)
            if !mit.id.isEmpty {
                Button("Focus") {
                    onCommand(.startMitFocus(title: mit.title, taskId: mit.id))
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                .opacity(isHovered ? 1 : 0.72)
                Button("↓") {
                    onCommand(.promoteTaskMit(taskId: mit.id, isPriority: false))
                }
                .buttonStyle(.plain)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
                .opacity(isHovered ? 0.95 : 0.45)
                .help("Move to regular tasks")
                Button("×") {
                    onCommand(.deleteTask(taskId: mit.id))
                }
                .buttonStyle(.plain)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(ObsidianTokens.mutedText)
                .opacity(isHovered ? 0.95 : 0.45)
                .help("Remove task")
            }
        }
        .padding(.horizontal, 6)
        .frame(height: 28)
        .background(isHovered ? ObsidianTokens.surfaceContainer : Color.clear)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .onHover { hovering in
            hoveredMitID = hovering ? hoverKey : (hoveredMitID == hoverKey ? nil : hoveredMitID)
        }
    }

    private var todayTasksCard: some View {
        let openTasks = Array((model.status?.tasks.openTasks ?? []).prefix(8))
        let completedToday = Array((model.status?.tasks.completedToday ?? []).prefix(5))
        let completedCount = model.status?.tasks.completedTodayCount ?? completedToday.count
        let mitSlotsFree = (model.status?.tasks.mitPlanned ?? 0) < 3
        return CompactCard {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text("Tasks")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(ObsidianTokens.mutedText)
                    if !openTasks.isEmpty {
                        Text("\(openTasks.count)")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(ObsidianTokens.mutedText)
                            .monospacedDigit()
                    }
                    Spacer()
                    if completedCount > 0 {
                        Button(showCompletedTasks ? "Hide done" : "Done · \(completedCount)") {
                            showCompletedTasks.toggle()
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(ObsidianTokens.recoveryGreen)
                    }
                }
                if openTasks.isEmpty && !showCompletedTasks {
                    Text("No extra tasks queued.")
                        .font(.system(size: 11))
                        .foregroundStyle(ObsidianTokens.mutedText)
                } else {
                    ForEach(openTasks) { task in
                        regularTaskRow(task, canPromote: mitSlotsFree)
                    }
                }
                if showCompletedTasks, !completedToday.isEmpty {
                    Rectangle().fill(ObsidianTokens.hairlineSubtle).frame(height: 1)
                    ForEach(completedToday) { doneTask in
                        HStack(spacing: 6) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 12))
                                .foregroundStyle(ObsidianTokens.recoveryGreen)
                            Text(doneTask.title)
                                .font(.system(size: 11))
                                .foregroundStyle(ObsidianTokens.mutedText)
                                .strikethrough(true, color: ObsidianTokens.mutedText)
                                .lineLimit(1)
                            Spacer(minLength: 4)
                            Button("Undo") {
                                onCommand(.setTaskDone(taskId: doneTask.id, done: false))
                            }
                            .buttonStyle(.plain)
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(ObsidianTokens.mutedText)
                        }
                        .padding(.horizontal, 4)
                        .frame(height: 22)
                    }
                }
                HStack(spacing: 6) {
                    TextField("+ Add task", text: $taskDraft)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .onSubmit(submitRegularTask)
                    Button("Add", action: submitRegularTask)
                        .buttonStyle(ObsidianPillButtonStyle(minHeight: 20))
                        .disabled(taskDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .frame(height: 24)
            }
        }
    }

    private func regularTaskRow(_ task: DesktopStatus.TaskSummaryItem, canPromote: Bool) -> some View {
        let isHovered = hoveredTaskID == task.id
        return HStack(spacing: 6) {
            Button {
                onCommand(.setTaskDone(taskId: task.id, done: true))
            } label: {
                Circle()
                    .stroke(ObsidianTokens.hairline, lineWidth: 1.2)
                    .frame(width: 13, height: 13)
            }
            .buttonStyle(.plain)
            .help("Complete task")
            Text(task.title)
                .font(.system(size: 12))
                .foregroundStyle(ObsidianTokens.primaryText)
                .lineLimit(1)
            Spacer(minLength: 4)
            if canPromote {
                Button("MIT") {
                    onCommand(.promoteTaskMit(taskId: task.id, isPriority: true))
                }
                .buttonStyle(ObsidianPillButtonStyle(minHeight: 19))
                .opacity(isHovered ? 1 : 0.68)
                .help("Promote to MIT")
            }
            Button("Focus") {
                onCommand(.startMitFocus(title: task.title, taskId: task.id))
            }
            .buttonStyle(ObsidianPillButtonStyle(minHeight: 19))
            .opacity(isHovered ? 1 : 0.68)
            Button("×") {
                onCommand(.deleteTask(taskId: task.id))
            }
            .buttonStyle(.plain)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(ObsidianTokens.mutedText)
            .opacity(isHovered ? 0.95 : 0.45)
            .help("Remove task")
        }
        .padding(.horizontal, 6)
        .frame(height: 26)
        .background(isHovered ? ObsidianTokens.surfaceContainer : Color.clear)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .onHover { hovering in
            hoveredTaskID = hovering ? task.id : (hoveredTaskID == task.id ? nil : hoveredTaskID)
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
            onCommand(.toggleHabit(habitId: habit.id, completed: !habit.completed))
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
                Button("+½") { onCommand(.hydrateHalf) }
                    .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                Button("+1") { onCommand(.hydrateBottle) }
                    .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                if canUndo {
                    Button("Undo") { onCommand(.hydrateUndo) }
                        .buttonStyle(ObsidianPillButtonStyle(tint: ObsidianTokens.waterCyan, minHeight: 22))
                }
            }
            .frame(minHeight: 28)
        }
    }

    private var snapActionStrip: some View {
        VStack(spacing: 6) {
            HStack(spacing: 6) {
                capturePill("Snap Region", keycap: "⌘⇧R") {
                    onCommand(.captureSnapRegion(targetAppPID: nil))
                }
                capturePill("Snap Window", keycap: "⌘⇧V") {
                    onCommand(.captureSnapWindow(targetAppPID: nil))
                }
            }
            HStack(spacing: 10) {
                Button("Spotlight ⌥Space") { onCommand(.openSpotlight) }
                    .buttonStyle(.plain)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(ObsidianTokens.mutedText)
                Spacer(minLength: 0)
                Button("Close Day") { onCommand(.closeDay) }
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
}
