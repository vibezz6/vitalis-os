import AppKit
import Foundation

/// Typed command bus replacing the 38-closure callback chain between
/// `AppDelegate`, `StatusItemController`, and native HUD/Sanctuary surfaces.
public enum MalexCommand: Sendable {
    // Hydration
    case hydrateBottle
    case hydrateHalf
    case hydrateUndo

    // Focus / Lock-In
    case toggleFocus
    case startFocusPreset(subject: String, mode: String, plannedMin: Int?)
    case startLockInPreset(LockInPreset)
    case trimLockInIdle
    case keepLockInIdle
    case pauseResumeFocus
    case stopFocus(rating: Int?)
    case extendFocus(minutes: Int)
    case startMitFocus(title: String, taskId: String)
    case toggleFocusPill

    // Tasks & Habits
    case toggleHabit(habitId: String, completed: Bool)
    case completeTask(taskId: String)
    case setTaskDone(taskId: String, done: Bool)
    case promoteTaskMit(taskId: String, isPriority: Bool)
    case deleteTask(taskId: String)

    // Capture & Snaps
    case openSpotlight
    case captureSnapWindow(targetAppPID: pid_t?)
    case captureSnapRegion(targetAppPID: pid_t?)
    case inlineCaptureNote(String)
    case inlineCaptureTask(title: String, isPriority: Bool)
    case addRegularTask(title: String)
    case inlineAppendScratchpad(String)
    case copyNoteText(String)
    case openSnapInApp(id: String, dayDate: String)
    case copySnapImage(id: String)
    case copySnapText(id: String)
    case revealSnap(id: String)
    case deleteSnap(id: String)
    case openSnapsFolder

    // Daily Rituals & WHOOP
    case syncWhoop
    case lockMorningPlan(promoteYesterdayDrafts: Bool)
    case keepMit1
    case closeDay
    case saveDayCheckin(dayRating: Int?, energyLevel: Int?)
    case harvestUnloggedDeepWork

    // Sleep Mode (v2 Night Sanctuary)
    case enterSleepMode
    case exitSleepMode(wakeSource: String)

    // App & Sensors
    case setSimpleMode(Bool)
    case toggleTrackingPause
    case toggleHologram
    case openMainWindow(path: String?)
    case openPermissions
    case openPreferences
    case quitApp
}

public extension DesktopStatus {
    /// Returns a copy with `desktop.trackingPaused` updated without losing any fields.
    nonisolated func withTrackingPaused(_ paused: Bool) -> DesktopStatus {
        DesktopStatus(
            ok: ok,
            serverTime: serverTime,
            todayDate: todayDate,
            timezone: timezone,
            displayName: displayName,
            desktop: DesktopInfo(
                connected: desktop.connected,
                deviceId: desktop.deviceId,
                label: desktop.label,
                lastSeenAt: desktop.lastSeenAt,
                activeDeviceCount: desktop.activeDeviceCount,
                trackingPaused: paused,
                presence: desktop.presence
            ),
            whoop: whoop,
            vitals: vitals,
            hydration: hydration,
            focus: focus,
            tasks: tasks,
            habits: habits,
            todayMac: todayMac,
            circadian: circadian,
            wakeBriefing: wakeBriefing,
            recentRecoveries: recentRecoveries,
            rituals: rituals,
            yesterdayMac: yesterdayMac,
            recentNotes: recentNotes,
            scratchpadPreview: scratchpadPreview,
            preferences: preferences
        )
    }
}
