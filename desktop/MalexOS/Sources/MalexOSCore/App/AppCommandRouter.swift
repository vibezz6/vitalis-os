import AppKit
import Foundation

extension AppDelegate {
    // MARK: - Notification Actions

    public func handleNotificationAction(_ actionID: String) {
        switch actionID {
        case NotificationActionID.startFocus:
            circadian?.notifyFocusNudgeAccepted()
            Task { @MainActor in
                await self.startDeepWorkFocusFromShortcut()
            }
        case NotificationActionID.resumeFocus:
            Task { @MainActor in
                _ = await self.resumePausedFocus(showToast: true)
            }
        case NotificationActionID.hydrateBottle:
            Task { @MainActor in
                await self.logBottleFromNotification(half: false)
            }
        case NotificationActionID.hydrateHalf:
            Task { @MainActor in
                await self.logBottleFromNotification(half: true)
            }
        case NotificationActionID.openToday:
            mainWindow?.load(path: "/today")
        case NotificationActionID.lockMorningPlan:
            Task { @MainActor in
                await self.lockMorningPlan(promoteYesterdayDrafts: true)
            }
        case NotificationActionID.keepMit1:
            Task { @MainActor in
                await self.keepMit1()
            }
        case NotificationActionID.closeDay:
            presentEveningShutdown()
        default:
            break
        }
    }

    // MARK: - Command Bus & Action Executors

    func undoLastBottle() async {
        let result = await dispatcher?.hydrateUndo()
        guard case .success(let status) = result else {
            if case .failure(let error) = result {
                statusItem?.showFeedback(error.localizedDescription, isError: true)
            }
            return
        }
        statusItem?.showFeedback("Undid last bottle")
        let hydration = status?.hydration ?? poller?.latestStatus?.hydration
        if let hydration {
            toast?.show("Undo · \(HUDTitleFormatter.formatBottles(hydration.todayBottles))/\(hydration.goalBottles)")
        } else {
            toast?.show("Undo last bottle")
        }
    }

    func logBottleFromNotification(half: Bool) async {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = half ? await dispatcher?.hydrateHalf() : await dispatcher?.hydrateBottle()
        guard case .success(let status) = result else { return }
        let hydration = status?.hydration ?? poller?.latestStatus?.hydration
        guard let hydration else { return }
        toast?.show(
            HUDToastCopy.bottle(
                todayBottles: hydration.todayBottles,
                goalBottles: hydration.goalBottles,
                half: half
            )
        )
    }

    func captureSnap(mode: SnapCaptureMode, targetAppPID: pid_t?) {
        statusItem?.closePopover()
        let resolved = frontmostTracker?.resolvedCapturePID(explicit: targetAppPID) ?? targetAppPID
        ocr?.captureSnap(mode: mode, targetAppPID: resolved)
    }

    func performInlineCaptureNote(_ text: String) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.captureNote(text)
        switch result {
        case .success:
            statusItem?.showFeedback("Saved note")
            statusItem?.markInlineCaptureSucceeded()
        case .failure(let error):
            statusItem?.showFeedback(error.localizedDescription, isError: true)
        case .none:
            break
        }
    }

    func performInlineCaptureTask(_ title: String, isPriority: Bool, clearTaskField: Bool = false) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.captureTask(title, isPriority: isPriority)
        switch result {
        case .success:
            statusItem?.showFeedback(isPriority ? "Saved MIT" : "Saved task")
            if isPriority {
                statusItem?.markMitAddSucceeded()
            } else if clearTaskField {
                statusItem?.markRegularTaskAddSucceeded()
            } else {
                statusItem?.markInlineCaptureSucceeded()
            }
        case .failure(let error):
            let message = error.localizedDescription
            if isPriority, message.localizedCaseInsensitiveContains("MIT slots") {
                statusItem?.showFeedback("All 3 MIT slots are taken for today.", isError: true)
            } else {
                statusItem?.showFeedback(message, isError: true)
            }
        case .none:
            break
        }
    }

    func performInlineAppendScratchpad(_ text: String) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.appendScratchpad(text: text)
        switch result {
        case .success:
            statusItem?.showFeedback("Appended scratchpad")
            statusItem?.markInlineCaptureSucceeded()
            statusItem?.markScratchpadAppendSucceeded()
        case .failure(let error):
            statusItem?.showFeedback(error.localizedDescription, isError: true)
        case .none:
            break
        }
    }

    func performExtendFocus(minutes: Int = 5) async {
        guard isPaired() else {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        let result = await dispatcher?.extendFocus(minutes: minutes)
        switch result {
        case .success:
            statusItem?.showFeedback("Extended focus +\(minutes)m")
        case .failure(let error):
            statusItem?.showFeedback(error.localizedDescription, isError: true)
        case .none:
            break
        }
    }

    func presentEveningShutdown() {
        if eveningSheet == nil, let dispatcher {
            eveningSheet = EveningShutdownSheetController(
                dispatcher: dispatcher,
                onToast: { [weak self] text in
                    self?.toast?.show(text)
                }
            )
        }
        eveningSheet?.present(status: poller?.latestStatus)
    }

    func lockMorningPlan(promoteYesterdayDrafts: Bool) async {
        defer { statusItem?.setRitualActionInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = await dispatcher?.saveMorningRitual(promoteYesterdayDrafts: promoteYesterdayDrafts)
        guard case .success = result else { return }
        toast?.show(promoteYesterdayDrafts ? "Morning plan locked · drafts promoted" : "Morning plan locked")
    }

    func keepMit1() async {
        defer { statusItem?.setRitualActionInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = await dispatcher?.trimMitsToSlot1()
        guard case .success = result else { return }
        toast?.show("Kept MIT 1")
    }

    func saveInlineDayCheckin(dayRating: Int?, energyLevel: Int?) async {
        defer { statusItem?.setRitualActionInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        let result = await dispatcher?.saveDayCheckin(dayRating: dayRating, energyLevel: energyLevel)
        guard case .success = result else { return }
        if let dayRating {
            toast?.show("Day \(dayRating)")
        } else if let energyLevel {
            toast?.show("Energy \(energyLevel)")
        }
    }

    func harvestUnloggedDeepWork() async {
        defer { statusItem?.setHarvestInFlight(false) }
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        guard let status = poller?.latestStatus else { return }
        let unlogged = HUDTitleFormatter.unloggedDeepWorkMinutes(status: status)
        guard unlogged >= 25 else { return }
        let minutes = QuickActionDispatcher.clampedUntrackedFocusMinutes(unlogged)
        let result = await dispatcher?.logUntrackedFocus(durationMin: minutes)
        guard case .success = result else { return }
        toast?.show("Saved +\(minutes)m Mac deep work")
    }

    func handleMorningWake() {
        Task { @MainActor [weak self] in
            guard let self, let api = self.api else { return }
            guard var fresh = try? await api.fetchStatus() else { return }
            self.lastPolledAt = Date()
            self.applyStatus(fresh)
            if fresh.wakeBriefing.firstMorningSyncNeeded {
                _ = try? await api.postWhoopSync()
                if let synced = try? await api.fetchStatus() {
                    fresh = synced
                    self.lastPolledAt = Date()
                    self.applyStatus(synced)
                }
            }
            self.circadian?.handleMorningWake(status: fresh, skipWhoopSync: true)
            self.mirror?.syncToday(dayDate: fresh.todayDate, force: true)
        }
    }

    func setSimpleModeFromNative(_ enabled: Bool) {
        config?.simpleMode = enabled
        let payloadJSON = enabled ? "{\"enabled\":true}" : "{\"enabled\":false}"
        mainWindow?.evaluateDesktopEvent("simpleModeChanged", payloadJSON: payloadJSON)
        statusItem?.showFeedback(enabled ? "Simple Mode on" : "Calm Standard mode")
        Task { @MainActor [weak self] in
            guard let self, let api = self.api else { return }
            try? await api.setSimpleMode(enabled)
        }
    }

    func handleWebCommand(type: String, payload: [String: Any]) {
        switch type {
        case "sleepModeStart":
            guard let config else { return }
            var alarm = config.sleepAlarmSpec
            if let hhmm = payload["alarmTime"] as? String, let parsed = SleepAlarmSpec.parseHHMM(hhmm) {
                alarm.hour = parsed.hour
                alarm.minute = parsed.minute
            }
            if let enabled = payload["alarmEnabled"] as? Bool {
                alarm.enabled = enabled
            }
            Task { @MainActor in
                _ = await self.sleepSanctuary?.enterSleepMode(
                    alarm: alarm,
                    whitelistBundleIDs: Set(config.sleepKeepOpenBundleIDs)
                )
            }
        case "sleepModeUpdateAlarm":
            guard let config else { return }
            var alarm = config.sleepAlarmSpec
            if let hhmm = payload["alarmTime"] as? String, let parsed = SleepAlarmSpec.parseHHMM(hhmm) {
                alarm.hour = parsed.hour
                alarm.minute = parsed.minute
                config.sleepWakeHour = parsed.hour
                config.sleepWakeMinute = parsed.minute
            }
            if let enabled = payload["alarmEnabled"] as? Bool {
                alarm.enabled = enabled
                config.sleepAlarmEnabled = enabled
            }
            sleepSanctuary?.updateAlarm(alarm)
        case "sleepModeWhoopEarly":
            _ = sleepSanctuary?.dismissForWhoopEarlyWake()
        case "sleepModeDismiss":
            _ = sleepSanctuary?.dismiss(wakeSource: .manual)
        case "lockInStart":
            let subject = (payload["subject"] as? String) ?? "Lock-In"
            let kind = (payload["kind"] as? String) ?? "study"
            let mode = (payload["mode"] as? String) ?? "stopwatch"
            let plannedMin = payload["plannedMin"] as? Int
            _ = lockInEngine?.start(customSubject: subject, kind: kind, mode: mode, plannedMin: plannedMin)
            topLockInBar?.refresh()
        case "lockInPause":
            lockInEngine?.pause()
            topLockInBar?.refresh()
        case "lockInResume":
            lockInEngine?.resume()
            topLockInBar?.refresh()
        case "lockInStop":
            _ = lockInEngine?.finish(focusRating: nil, notes: nil)
            topLockInBar?.refresh()
        case "openSnap":
            captureSnap(
                mode: .region,
                targetAppPID: frontmostTracker?.resolvedCapturePID(explicit: nil)
            )
        case "setSimpleMode", "syncSimpleModeFromWeb":
            if let enabled = payload["enabled"] as? Bool, let config = self.config {
                if config.simpleMode != enabled {
                    config.simpleMode = enabled
                }
            }
        default:
            break
        }
    }

    private func runPopoverAction(
        successMessage: String,
        requirePaired: Bool = true,
        onFailure: (@MainActor () -> Void)? = nil,
        operation: @escaping @MainActor () async -> Result<DesktopStatus?, Error>?
    ) {
        if requirePaired, !isPaired() {
            statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
            return
        }
        Task { @MainActor [weak self] in
            guard let self else { return }
            let result = await operation()
            switch result {
            case .success:
                self.statusItem?.showFeedback(successMessage)
            case .failure(let error):
                onFailure?()
                self.statusItem?.showFeedback(error.localizedDescription, isError: true)
            case .none:
                onFailure?()
                self.statusItem?.showFeedback("Action unavailable.", isError: true)
            }
        }
    }

    public func dispatchCommand(_ command: MalexCommand) {
        switch command {
        case .hydrateBottle:
            runPopoverAction(successMessage: "Logged +1 bottle") { [weak self] in
                await self?.dispatcher?.hydrateBottle()
            }
        case .hydrateHalf:
            runPopoverAction(successMessage: "Logged +½ bottle") { [weak self] in
                await self?.dispatcher?.hydrateHalf()
            }
        case .hydrateUndo:
            Task { @MainActor in await self.undoLastBottle() }
        case .toggleFocus:
            let starting = poller?.latestStatus?.focus.active == nil
            runPopoverAction(successMessage: starting ? "Focus started" : "Focus saved") { [weak self] in
                await self?.dispatcher?.toggleFocus(currentStatus: self?.poller?.latestStatus)
            }
        case .startFocusPreset(let subject, let mode, let plannedMin):
            guard isPaired() else {
                statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
                return
            }
            _ = lockInEngine?.start(customSubject: subject, kind: "deep_work", mode: mode, plannedMin: plannedMin)
            topLockInBar?.refresh()
            runPopoverAction(
                successMessage: "Started \(subject)",
                onFailure: { [weak self] in
                    self?.lockInEngine?.discard()
                    self?.activityMonitor?.setLockInActive(false)
                    self?.topLockInBar?.refresh()
                }
            ) { [weak self] in
                await self?.dispatcher?.startFocus(
                    subject: subject,
                    kind: "deep_work",
                    mode: mode,
                    plannedMin: plannedMin,
                    isLockIn: true
                )
            }
        case .startLockInPreset(let preset):
            guard isPaired() else {
                statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
                return
            }
            _ = lockInEngine?.start(preset: preset)
            topLockInBar?.refresh()
            if let launch = preset.launchUrl, let url = URL(string: launch) {
                NSWorkspace.shared.open(url)
            }
            runPopoverAction(
                successMessage: "Locked in · \(preset.label)",
                onFailure: { [weak self] in
                    self?.lockInEngine?.discard()
                    self?.activityMonitor?.setLockInActive(false)
                    self?.topLockInBar?.refresh()
                }
            ) { [weak self] in
                await self?.dispatcher?.startFocus(
                    subject: preset.label,
                    kind: preset.kind,
                    mode: preset.defaultMode,
                    plannedMin: preset.defaultMode == "stopwatch" ? nil : preset.defaultPlannedMin,
                    isLockIn: true,
                    presetKey: preset.key
                )
            }
        case .trimLockInIdle:
            lockInEngine?.trimIdleAndResume()
            statusItem?.applyLockInIdlePrompt(awaySeconds: nil)
            topLockInBar?.refresh()
            toast?.show("Trimmed idle time · Lock-In resumed")
        case .keepLockInIdle:
            lockInEngine?.keepIdleAndResume()
            statusItem?.applyLockInIdlePrompt(awaySeconds: nil)
            topLockInBar?.refresh()
            toast?.show("Kept off-screen time · Lock-In resumed")
        case .pauseResumeFocus:
            guard isPaired() else {
                statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
                return
            }
            let wasPaused = poller?.latestStatus?.focus.active?.pausedAt != nil
            let previousPhase = lockInEngine?.phase
            if previousPhase == .running {
                lockInEngine?.pause()
                topLockInBar?.refresh()
            } else if previousPhase == .paused {
                lockInEngine?.resume()
                topLockInBar?.refresh()
            }
            runPopoverAction(
                successMessage: wasPaused ? "Focus resumed" : "Focus paused",
                onFailure: { [weak self] in
                    if previousPhase == .running {
                        self?.lockInEngine?.resume()
                    } else if previousPhase == .paused {
                        self?.lockInEngine?.pause()
                    }
                    self?.topLockInBar?.refresh()
                }
            ) { [weak self] in
                await self?.dispatcher?.pauseOrResumeFocus(currentStatus: self?.poller?.latestStatus)
            }
        case .stopFocus(let rating):
            let completion = lockInEngine?.finish(focusRating: rating, notes: nil)
            topLockInBar?.refresh()
            runPopoverAction(successMessage: "Focus session saved") { [weak self] in
                await self?.dispatcher?.stopFocus(rating: rating, completion: completion)
            }
        case .extendFocus(let minutes):
            Task { @MainActor in await self.performExtendFocus(minutes: minutes) }
        case .startMitFocus(let title, let taskId):
            guard isPaired() else {
                statusItem?.showFeedback(HUDToastCopy.pairFirst, isError: true)
                return
            }
            _ = lockInEngine?.start(customSubject: title, kind: "deep_work", mode: "countdown", plannedMin: 50, taskId: taskId)
            topLockInBar?.refresh()
            runPopoverAction(
                successMessage: "Focusing on \(title)",
                onFailure: { [weak self] in
                    self?.lockInEngine?.discard()
                    self?.activityMonitor?.setLockInActive(false)
                    self?.topLockInBar?.refresh()
                }
            ) { [weak self] in
                await self?.dispatcher?.startFocus(
                    subject: title,
                    kind: "deep_work",
                    mode: "countdown",
                    plannedMin: 50,
                    taskId: taskId,
                    isLockIn: true
                )
            }
        case .toggleFocusPill:
            guard let config else { return }
            let next = !config.focusPillEnabled
            config.focusPillEnabled = next
            topLockInBar?.isEnabled = next
            statusItem?.applyFocusPillEnabled(next)
        case .toggleHabit(let habitId, let completed):
            runPopoverAction(successMessage: completed ? "Habit checked" : "Habit unchecked") { [weak self] in
                await self?.dispatcher?.toggleHabit(habitId: habitId, completed: completed)
            }
        case .completeTask(let taskId):
            runPopoverAction(successMessage: "Completed task") { [weak self] in
                await self?.dispatcher?.completeTask(taskId: taskId, done: true)
            }
        case .setTaskDone(let taskId, let done):
            runPopoverAction(successMessage: done ? "Completed task" : "Reopened task") { [weak self] in
                await self?.dispatcher?.completeTask(taskId: taskId, done: done)
            }
        case .promoteTaskMit(let taskId, let isPriority):
            runPopoverAction(successMessage: isPriority ? "Promoted to MIT" : "Moved to tasks") { [weak self] in
                await self?.dispatcher?.promoteTaskMit(taskId: taskId, isPriority: isPriority)
            }
        case .deleteTask(let taskId):
            runPopoverAction(successMessage: "Removed task") { [weak self] in
                await self?.dispatcher?.deleteTask(taskId: taskId)
            }
        case .openSpotlight:
            spotlight?.toggleSpotlight()
        case .captureSnapWindow(let pid):
            captureSnap(mode: .window, targetAppPID: pid)
        case .captureSnapRegion(let pid):
            captureSnap(mode: .region, targetAppPID: pid)
        case .inlineCaptureNote(let text):
            Task { @MainActor in await self.performInlineCaptureNote(text) }
        case .inlineCaptureTask(let title, let isPriority):
            Task { @MainActor in await self.performInlineCaptureTask(title, isPriority: isPriority, clearTaskField: false) }
        case .addRegularTask(let title):
            Task { @MainActor in await self.performInlineCaptureTask(title, isPriority: false, clearTaskField: true) }
        case .inlineAppendScratchpad(let text):
            Task { @MainActor in await self.performInlineAppendScratchpad(text) }
        case .copyNoteText(let text):
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            let ok = pasteboard.setString(text, forType: .string)
            statusItem?.showFeedback(ok ? "Copied note" : "Could not copy note", isError: !ok)
        case .openSnapInApp(let id, let dayDate):
            let normalizedId = id.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let path = normalizedId.isEmpty
                ? "/journal?date=\(dayDate)"
                : "/journal?date=\(dayDate)&snap=\(normalizedId)"
            mainWindow?.load(path: path)
        case .copySnapImage(let id):
            let ok = archiveStore?.copyImageToPasteboard(id: id) == true
            statusItem?.showFeedback(ok ? "Copied snap image" : "Could not copy snap image", isError: !ok)
        case .copySnapText(let id):
            let ok = archiveStore?.copyTextToPasteboard(id: id) == true
            statusItem?.showFeedback(ok ? "Copied snap text" : "No text on this snap", isError: !ok)
        case .revealSnap(let id):
            archiveStore?.revealInFinder(id: id)
        case .deleteSnap(let id):
            do {
                try archiveStore?.deleteSnap(id: id)
                ScreenOCRService.unmarkSnapSynced(id)
                statusItem?.refreshRecentSnaps()
                statusItem?.showFeedback("Deleted snap")
                if isPaired() {
                    Task { @MainActor [weak self] in
                        try? await self?.api?.deleteRemoteSnap(id: id)
                        self?.notifyWebOCRSaved()
                    }
                }
            } catch {
                statusItem?.showFeedback("Could not delete snap", isError: true)
            }
        case .openSnapsFolder:
            archiveStore?.openFolder()
        case .syncWhoop:
            runPopoverAction(successMessage: "WHOOP synced") { [weak self] in
                await self?.dispatcher?.syncWhoop()
            }
        case .lockMorningPlan(let promote):
            Task { @MainActor in await self.lockMorningPlan(promoteYesterdayDrafts: promote) }
        case .keepMit1:
            Task { @MainActor in await self.keepMit1() }
        case .closeDay:
            presentEveningShutdown()
        case .saveDayCheckin(let dayRating, let energyLevel):
            Task { @MainActor in await self.saveInlineDayCheckin(dayRating: dayRating, energyLevel: energyLevel) }
        case .harvestUnloggedDeepWork:
            Task { @MainActor in await self.harvestUnloggedDeepWork() }
        case .enterSleepMode:
            Task { @MainActor in
                guard let config = self.config else { return }
                _ = await self.sleepSanctuary?.enterSleepMode(
                    alarm: config.sleepAlarmSpec,
                    whitelistBundleIDs: Set(config.sleepKeepOpenBundleIDs)
                )
            }
        case .exitSleepMode(let source):
            let wakeSource = SleepWakeSource(rawValue: source) ?? .manual
            _ = sleepSanctuary?.dismiss(wakeSource: wakeSource)
        case .setSimpleMode(let enabled):
            setSimpleModeFromNative(enabled)
        case .toggleTrackingPause:
            toggleTrackingPause()
        case .toggleHologram:
            guard let hologram else { return }
            let next = !hologram.isVisible
            hologram.setVisible(next)
            config?.hologramVisible = next
        case .openMainWindow(let path):
            if let path {
                mainWindow?.load(path: path)
            } else {
                mainWindow?.showMainWindow()
            }
        case .openPermissions:
            showPermissions()
        case .openPreferences:
            showPreferences()
        case .quitApp:
            NSApp.terminate(nil)
        }
    }

    func applyTrackingEnabled(_ enabled: Bool) {
        guard let activityMonitor else { return }
        activityMonitor.start()
        activityMonitor.setPaused(!enabled)
        if !enabled {
            activityMonitor.flushNow()
        }
        statusItem?.applyTrackingPaused(!enabled)
    }

    func toggleTrackingPause() {
        guard let activityMonitor else { return }
        let next = !activityMonitor.isPaused
        activityMonitor.setPaused(next)
        statusItem?.applyTrackingPaused(next)
        runPopoverAction(successMessage: next ? "Passive tracking paused" : "Passive tracking resumed") { [weak self] in
            await self?.dispatcher?.setTrackingPaused(next)
        }
    }

    func isPaired() -> Bool {
        keychain?.hasCredentials() == true
    }

    func handleBottleHotKey() {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        Task { @MainActor in
            let result = await dispatcher?.hydrateBottle()
            guard case .success(let status) = result else { return }
            let hydration = status?.hydration ?? poller?.latestStatus?.hydration
            guard let hydration else { return }
            toast?.show(
                HUDToastCopy.bottle(
                    todayBottles: hydration.todayBottles,
                    goalBottles: hydration.goalBottles,
                    half: false
                )
            )
        }
    }

    func handleFocusHotKey() {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        Task { @MainActor in
            switch HUDTitleFormatter.nextFocusHotKeyAction(for: poller?.latestStatus?.focus.active) {
            case .start:
                await startDeepWorkFocusFromShortcut()
            case .pause:
                _ = await pauseRunningFocus(showToast: true)
            case .resume:
                _ = await resumePausedFocus(showToast: true)
            }
        }
    }

    func startDeepWorkFocusFromShortcut() async {
        guard isPaired() else {
            toast?.show(HUDToastCopy.pairFirst)
            return
        }
        if poller?.latestStatus?.focus.active != nil {
            return
        }
        let result = await dispatcher?.startFocus(
            subject: "Deep work",
            kind: "deep_work",
            mode: "stopwatch"
        )
        guard case .success = result else { return }
        toast?.show(HUDToastCopy.focusStarted(subject: "Deep work"))
    }

    @discardableResult
    func pauseRunningFocus(showToast: Bool = false) async -> Bool {
        guard let active = poller?.latestStatus?.focus.active, active.pausedAt == nil else {
            return false
        }
        let result = await dispatcher?.pauseOrResumeFocus(currentStatus: poller?.latestStatus)
        guard case .success = result else { return false }
        if showToast {
            toast?.show(HUDToastCopy.focusPaused)
        }
        return true
    }

    @discardableResult
    func resumePausedFocus(showToast: Bool = false) async -> Bool {
        guard let active = poller?.latestStatus?.focus.active, active.pausedAt != nil else {
            return false
        }
        let result = await dispatcher?.pauseOrResumeFocus(currentStatus: poller?.latestStatus)
        guard case .success = result else { return false }
        if showToast {
            toast?.show(HUDToastCopy.focusResumed)
        }
        return true
    }
}
