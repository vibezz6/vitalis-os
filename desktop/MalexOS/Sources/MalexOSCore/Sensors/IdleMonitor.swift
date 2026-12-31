import CoreGraphics
import Foundation

public enum IdleMonitor {
    /// Seconds since the last combined-session HID event. Never throws; invalid readings become `0`.
    public static func secondsSinceLastInput() -> TimeInterval {
        let anyEvent = CGEventType(rawValue: ~0)!
        let seconds = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: anyEvent)
        guard seconds.isFinite, seconds >= 0 else { return 0 }
        return seconds
    }

    public static func isIdle(thresholdSec: Int) -> Bool {
        secondsSinceLastInput() >= TimeInterval(max(1, thresholdSec))
    }

    /// HID snap-back: recent combined-session input means the sensor loop should return to 5s.
    public static func hadRecentInput(within seconds: TimeInterval = 1.0) -> Bool {
        secondsSinceLastInput() < seconds
    }
}
