import Foundation

@MainActor
public final class QuickActionDispatcher {
    private let api: DesktopAPIClienting
    private let onStatusUpdated: (DesktopStatus) -> Void
    private let onFocusStarted: () -> Void
    private let onFocusStopped: () -> Void

    public init(
        api: DesktopAPIClienting,
        onStatusUpdated: @escaping (DesktopStatus) -> Void = { _ in },
        onFocusStarted: @escaping () -> Void = {},
        onFocusStopped: @escaping () -> Void = {}
    ) {
        self.api = api
        self.onStatusUpdated = onStatusUpdated
        self.onFocusStarted = onFocusStarted
        self.onFocusStopped = onFocusStopped
    }

    public func hydrateBottle() async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(
            action: "hydrate_bottle",
            id: UUID().uuidString
        ))
    }

    public func hydrateHalf() async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(
            action: "hydrate_half",
            id: UUID().uuidString
        ))
    }

    public func hydrateUndo() async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(action: "hydrate_undo"))
    }

    public func toggleFocus(currentStatus: DesktopStatus?) async -> Result<DesktopStatus?, Error> {
        if currentStatus?.focus.active != nil {
            let result = await post(QuickActionRequest(action: "focus_stop"))
            if case .success = result {
                onFocusStopped()
            }
            return result
        }

        let result = await post(QuickActionRequest(
            action: "focus_start",
            kind: "deep_work",
            mode: "stopwatch",
            subject: "Deep work"
        ))
        if case .success = result {
            onFocusStarted()
        }
        return result
    }

    public func startFocus(
        subject: String,
        kind: String = "deep_work",
        mode: String = "stopwatch",
        plannedMin: Int? = nil,
        taskId: String? = nil,
        isLockIn: Bool? = nil,
        presetKey: String? = nil
    ) async -> Result<DesktopStatus?, Error> {
        let trimmed = String(subject.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        let resolvedSubject = trimmed.isEmpty ? "Deep work" : trimmed
        let resolvedKind = kind.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedMode = mode.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedTaskId = taskId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let result = await post(QuickActionRequest(
            action: "focus_start",
            kind: resolvedKind.isEmpty ? "deep_work" : resolvedKind,
            mode: resolvedMode.isEmpty ? "stopwatch" : resolvedMode,
            subject: resolvedSubject,
            plannedMin: plannedMin,
            taskId: (resolvedTaskId?.isEmpty == false) ? resolvedTaskId : nil,
            isLockIn: isLockIn,
            presetKey: presetKey
        ))
        if case .success = result {
            onFocusStarted()
        }
        return result
    }

    public func pauseOrResumeFocus(currentStatus: DesktopStatus?) async -> Result<DesktopStatus?, Error> {
        guard let active = currentStatus?.focus.active else {
            return .failure(DesktopAPIError.badRequest("No focus session is running."))
        }
        let action = active.pausedAt == nil ? "focus_pause" : "focus_resume"
        return await post(QuickActionRequest(action: action))
    }

    public func stopFocus(rating: Int?, completion: LockInCompletionPayload? = nil) async -> Result<DesktopStatus?, Error> {
        let clamped: Int?
        if let rating {
            clamped = min(5, max(1, rating))
        } else {
            clamped = nil
        }
        let slices = completion?.appBreakdown.isEmpty == false ? completion?.appBreakdown : nil
        let trimmedNotes = completion?.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        let result = await post(QuickActionRequest(
            action: "focus_stop",
            focusRating: clamped,
            notes: (trimmedNotes?.isEmpty == false) ? trimmedNotes : nil,
            isLockIn: completion != nil ? true : nil,
            presetKey: completion?.presetKey,
            verifiedSec: completion?.verifiedSec,
            trimmedIdleSec: completion?.trimmedIdleSec,
            idlePauses: completion?.idlePauses,
            appBreakdown: slices,
            idempotencyKey: completion?.sessionId ?? UUID().uuidString
        ))
        if case .success = result {
            onFocusStopped()
        }
        return result
    }

    public func syncWhoop() async -> Result<DesktopStatus?, Error> {
        do {
            _ = try await api.postWhoopSync()
            let fresh = try await api.fetchStatus()
            onStatusUpdated(fresh)
            return .success(fresh)
        } catch let error as DesktopAPIError where error == .syncInProgress {
            if let fresh = try? await api.fetchStatus() {
                onStatusUpdated(fresh)
                return .success(fresh)
            }
            return .failure(DesktopAPIError.badRequest("WHOOP sync already running"))
        } catch {
            return .failure(error)
        }
    }

    public func captureNote(_ text: String) async -> Result<DesktopStatus?, Error> {
        let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(600))
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Note text is required."))
        }
        return await post(QuickActionRequest(action: "capture_note", id: UUID().uuidString, text: trimmed))
    }

    public func captureTask(_ title: String, isPriority: Bool = false) async -> Result<DesktopStatus?, Error> {
        let trimmed = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Task title is required."))
        }
        return await post(QuickActionRequest(
            action: "capture_task",
            id: UUID().uuidString,
            title: trimmed,
            isPriority: isPriority ? true : nil
        ))
    }

    nonisolated public static func clampedFocusExtendMinutes(_ minutes: Int) -> Int {
        switch minutes {
        case 5, 10, 15:
            return minutes
        default:
            return 5
        }
    }

    public func extendFocus(minutes: Int) async -> Result<DesktopStatus?, Error> {
        let clamped = Self.clampedFocusExtendMinutes(minutes)
        return await post(QuickActionRequest(action: "focus_extend", minutes: clamped))
    }

    public func saveVaultLink(title: String, url: String, notes: String?) async -> Result<DesktopStatus?, Error> {
        let trimmedTitle = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedTitle.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Link title is required."))
        }
        guard !trimmedURL.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Link URL is required."))
        }
        return await post(QuickActionRequest(
            action: "vault_ocr",
            id: UUID().uuidString,
            title: trimmedTitle,
            notes: (trimmedNotes?.isEmpty == false) ? trimmedNotes : nil,
            url: trimmedURL
        ))
    }

    public func toggleHabit(habitId: String, completed: Bool) async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(
            action: "toggle_habit",
            habitId: habitId,
            completed: completed
        ))
    }

    public func completeTask(taskId: String, done: Bool = true) async -> Result<DesktopStatus?, Error> {
        let trimmed = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Task id is required."))
        }
        return await post(QuickActionRequest(
            action: "complete_task",
            taskId: trimmed,
            done: done
        ))
    }

    public func promoteTaskMit(taskId: String, isPriority: Bool) async -> Result<DesktopStatus?, Error> {
        let trimmed = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Task id is required."))
        }
        return await post(QuickActionRequest(
            action: "promote_task_mit",
            taskId: trimmed,
            isPriority: isPriority
        ))
    }

    public func deleteTask(taskId: String) async -> Result<DesktopStatus?, Error> {
        let trimmed = taskId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Task id is required."))
        }
        return await post(QuickActionRequest(
            action: "delete_task",
            taskId: trimmed
        ))
    }

    public func setTrackingPaused(_ paused: Bool) async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(
            action: "pause_tracking",
            paused: paused
        ))
    }

    public func saveMorningRitual(promoteYesterdayDrafts: Bool) async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(
            action: "save_ritual",
            phase: "morning",
            promoteYesterdayDrafts: promoteYesterdayDrafts
        ))
    }

    public func saveEveningRitual(
        eveningWins: String?,
        eveningOpenLoops: String?,
        tomorrowMitDrafts: [String]?
    ) async -> Result<DesktopStatus?, Error> {
        let wins = eveningWins?.trimmingCharacters(in: .whitespacesAndNewlines)
        let loops = eveningOpenLoops?.trimmingCharacters(in: .whitespacesAndNewlines)
        let drafts = (tomorrowMitDrafts ?? [])
            .map { String($0.trimmingCharacters(in: .whitespacesAndNewlines).prefix(160)) }
            .filter { !$0.isEmpty }
        return await post(QuickActionRequest(
            action: "save_ritual",
            phase: "evening",
            eveningWins: (wins?.isEmpty == false) ? String(wins!.prefix(1000)) : nil,
            eveningOpenLoops: (loops?.isEmpty == false) ? String(loops!.prefix(1000)) : nil,
            tomorrowMitDrafts: drafts.isEmpty ? nil : Array(drafts.prefix(3))
        ))
    }

    public func saveDayCheckin(
        dayRating: Int?,
        energyLevel: Int?,
        mood: String? = nil
    ) async -> Result<DesktopStatus?, Error> {
        let rating = dayRating.map { min(5, max(1, $0)) }
        let energy = energyLevel.map { min(5, max(1, $0)) }
        let trimmedMood = mood?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard rating != nil || energy != nil || (trimmedMood?.isEmpty == false) else {
            return .failure(DesktopAPIError.badRequest("Day rating or energy is required."))
        }
        return await post(QuickActionRequest(
            action: "save_day_checkin",
            dayRating: rating,
            energyLevel: energy,
            mood: (trimmedMood?.isEmpty == false) ? trimmedMood : nil
        ))
    }

    public func appendScratchpad(text: String) async -> Result<DesktopStatus?, Error> {
        let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Scratchpad text is required."))
        }
        return await post(QuickActionRequest(action: "append_scratchpad", text: trimmed))
    }

    nonisolated public static func clampedUntrackedFocusMinutes(_ durationMin: Int) -> Int {
        min(720, max(5, durationMin))
    }

    public func logUntrackedFocus(
        durationMin: Int,
        subject: String? = nil,
        notes: String? = nil,
        id: String? = nil
    ) async -> Result<DesktopStatus?, Error> {
        let minutes = Self.clampedUntrackedFocusMinutes(durationMin)
        let trimmedSubject = subject?.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        let requestID = {
            let trimmed = id?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return trimmed.isEmpty ? UUID().uuidString : trimmed
        }()
        return await post(QuickActionRequest(
            action: "log_untracked_focus",
            id: requestID,
            subject: (trimmedSubject?.isEmpty == false) ? String(trimmedSubject!.prefix(80)) : nil,
            notes: (trimmedNotes?.isEmpty == false) ? String(trimmedNotes!.prefix(400)) : nil,
            durationMin: minutes
        ))
    }

    public func trimMitsToSlot1() async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(action: "trim_mits_to_slot_1"))
    }

    private func post(_ body: QuickActionRequest) async -> Result<DesktopStatus?, Error> {
        do {
            let response = try await api.postQuickAction(body)
            if let status = response.status {
                onStatusUpdated(status)
            }
            if !response.ok {
                let message = response.error ?? "Quick action failed."
                return .failure(DesktopAPIError.badRequest(message))
            }
            return .success(response.status)
        } catch {
            return .failure(error)
        }
    }
}
