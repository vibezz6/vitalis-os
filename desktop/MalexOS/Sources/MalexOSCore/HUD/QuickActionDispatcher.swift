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
        taskId: String? = nil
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
            taskId: (resolvedTaskId?.isEmpty == false) ? resolvedTaskId : nil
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

    public func stopFocus(rating: Int?) async -> Result<DesktopStatus?, Error> {
        let clamped: Int?
        if let rating {
            clamped = min(5, max(1, rating))
        } else {
            clamped = nil
        }
        let result = await post(QuickActionRequest(
            action: "focus_stop",
            focusRating: clamped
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
        } catch {
            return .failure(error)
        }
    }

    public func captureNote(_ text: String) async -> Result<DesktopStatus?, Error> {
        let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(600))
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Note text is required."))
        }
        return await post(QuickActionRequest(action: "capture_note", text: trimmed))
    }

    public func captureTask(_ title: String) async -> Result<DesktopStatus?, Error> {
        let trimmed = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        guard !trimmed.isEmpty else {
            return .failure(DesktopAPIError.badRequest("Task title is required."))
        }
        return await post(QuickActionRequest(action: "capture_task", title: trimmed))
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

    public func setTrackingPaused(_ paused: Bool) async -> Result<DesktopStatus?, Error> {
        await post(QuickActionRequest(
            action: "pause_tracking",
            paused: paused
        ))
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
