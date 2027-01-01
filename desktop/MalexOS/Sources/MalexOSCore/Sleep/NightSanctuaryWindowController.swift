import AppKit
import SwiftUI

public enum NightSanctuaryCopy {
    public static func formatClock12h(_ date: Date, calendar: Calendar = .current) -> String {
        let comps = calendar.dateComponents([.hour, .minute], from: date)
        let h24 = comps.hour ?? 0
        let m = comps.minute ?? 0
        let suffix = h24 >= 12 ? "PM" : "AM"
        let h12 = h24 % 12 == 0 ? 12 : h24 % 12
        return String(format: "%d:%02d %@", h12, m, suffix)
    }

    public static func formatAlarm12h(_ alarm: SleepAlarmSpec) -> String {
        let suffix = alarm.hour >= 12 ? "PM" : "AM"
        let h12 = alarm.hour % 12 == 0 ? 12 : alarm.hour % 12
        return String(format: "%02d:%02d %@", h12, alarm.minute, suffix)
    }

    public static func hardwareStatusLine(report: AppCloseReport) -> String {
        let closedLabel = report.closedCount == 1 ? "1 app closed" : "\(report.closedCount) apps closed"
        let kept = (report.keptOpenNames + report.refusedToQuitNames)
        let keptLabel = kept.isEmpty ? "Finder" : kept.prefix(4).joined(separator: ", ")
        return "\(closedLabel) · Kept open: \(keptLabel) · Display sleep ready · Apple Focus: Sleep"
    }

    public static func shiftAlarm(_ alarm: SleepAlarmSpec, deltaMinutes: Int) -> SleepAlarmSpec {
        let total = (((alarm.hour * 60 + alarm.minute + deltaMinutes) % 1440) + 1440) % 1440
        return SleepAlarmSpec(
            hour: total / 60,
            minute: total % 60,
            enabled: true,
            soundName: alarm.soundName,
            snoozeMinutes: alarm.snoozeMinutes
        )
    }
}

@MainActor
final class NightSanctuaryViewModel: ObservableObject {
    @Published var clockText: String = ""
    @Published var dateText: String = ""
    @Published var alarm: SleepAlarmSpec = SleepAlarmSpec(hour: 7, minute: 0, enabled: true)
    @Published var hardwareStatus: String = "Hardware rest active · Display sleep ready · Apple Focus: Sleep"
    @Published var isRinging: Bool = false
    @Published var missedByLidSleep: Bool = false
}

struct NightSanctuaryView: View {
    @ObservedObject var model: NightSanctuaryViewModel

    var onToggleAlarmEnabled: () -> Void
    var onShiftAlarm: (Int) -> Void
    var onWhoopEarlyWake: () -> Void
    var onDismissManual: () -> Void
    var onSnoozeAlarm: () -> Void
    var onStopAlarm: () -> Void

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            VStack(spacing: 0) {
                HStack {
                    Text("MalexOS · Night Sanctuary")
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText.opacity(0.65))
                    Spacer()
                    Text("True-Black OLED · Zero-GPU Rest")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText.opacity(0.45))
                }
                .padding(.horizontal, 36)
                .padding(.top, 28)

                Spacer()

                VStack(spacing: 18) {
                    Text(model.dateText)
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText.opacity(0.6))
                        .textCase(.uppercase)

                    Text(model.clockText)
                        .font(.system(size: 84, weight: .regular, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.primaryText)
                        .monospacedDigit()

                    // Editable wake alarm strip
                    HStack(spacing: 10) {
                        Button(action: onToggleAlarmEnabled) {
                            HStack(spacing: 7) {
                                Circle()
                                    .fill(model.alarm.enabled ? ObsidianTokens.sleepIndigo : ObsidianTokens.mutedText.opacity(0.4))
                                    .frame(width: 6, height: 6)
                                Text(
                                    model.alarm.enabled
                                        ? "Wake \(NightSanctuaryCopy.formatAlarm12h(model.alarm)) · Warm Bell · Armed"
                                        : "Alarm Off (\(NightSanctuaryCopy.formatAlarm12h(model.alarm)))"
                                )
                                .font(.system(size: 12, weight: .medium, design: .monospaced))
                                .foregroundStyle(model.alarm.enabled ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                                .monospacedDigit()
                            }
                        }
                        .buttonStyle(.plain)

                        Rectangle()
                            .fill(ObsidianTokens.hairlineSubtle)
                            .frame(width: 1, height: 14)

                        Button("-15m") { onShiftAlarm(-15) }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 24))

                        Button("+15m") { onShiftAlarm(15) }
                            .buttonStyle(ObsidianPillButtonStyle(minHeight: 24))
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(ObsidianTokens.surface.opacity(0.75))
                    .overlay(Capsule().stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1))
                    .clipShape(Capsule())

                    Text(model.hardwareStatus)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(ObsidianTokens.mutedText.opacity(0.6))
                        .multilineTextAlignment(.center)
                        .padding(.top, 4)

                    if model.missedByLidSleep {
                        Text("Alarm time passed while Mac lid was closed — chime suppressed.")
                            .font(.system(size: 12))
                            .foregroundStyle(ObsidianTokens.recoveryAmber)
                    }

                    Spacer().frame(height: 20)

                    if model.isRinging {
                        HStack(spacing: 12) {
                            Button(action: onStopAlarm) {
                                Text("I'm Up · Morning Briefing")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(Color.black)
                                    .padding(.horizontal, 26)
                                    .padding(.vertical, 12)
                                    .background(ObsidianTokens.primaryText)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)

                            Button(action: onSnoozeAlarm) {
                                Text("Snooze \(model.alarm.snoozeMinutes)m")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                    .padding(.horizontal, 20)
                                    .padding(.vertical, 12)
                                    .background(ObsidianTokens.surfaceContainer)
                                    .overlay(Capsule().stroke(ObsidianTokens.hairline, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    } else {
                        VStack(spacing: 8) {
                            Button(action: onWhoopEarlyWake) {
                                Text("WHOOP Woke Me Early")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(Color.black)
                                    .padding(.horizontal, 28)
                                    .padding(.vertical, 12)
                                    .background(ObsidianTokens.primaryText)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)

                            Text("Cancels alarm · Logs actual wake · Opens Morning Briefing")
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(ObsidianTokens.mutedText.opacity(0.55))

                            Button("Dismiss Sleep Mode", action: onDismissManual)
                                .buttonStyle(.plain)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(ObsidianTokens.mutedText.opacity(0.75))
                                .padding(.top, 8)
                        }
                    }
                }

                Spacer()

                Text("Esc to dismiss · AirPods Pro 3 · Apple Focus Sleep")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(ObsidianTokens.mutedText.opacity(0.38))
                    .padding(.bottom, 24)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// True-black `#000000` borderless fullscreen Night Sanctuary window across all displays.
/// Redraws clock once per minute ONLY while visible (near-0% GPU rest).
@MainActor
public final class NightSanctuaryWindowController: NSObject {
    private let model = NightSanctuaryViewModel()
    private var primaryWindow: NSWindow?
    private var blankingWindows: [NSWindow] = []
    private var minuteTimer: Timer?
    private var keyMonitor: Any?

    private weak var engine: SleepSanctuaryEngine?
    private let onAlarmUpdated: (SleepAlarmSpec) -> Void

    public init(onAlarmUpdated: @escaping (SleepAlarmSpec) -> Void = { _ in }) {
        self.onAlarmUpdated = onAlarmUpdated
        super.init()
    }

    deinit {
        minuteTimer?.invalidate()
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
        }
    }

    public func present(engine: SleepSanctuaryEngine, live: SleepSanctuaryLiveState) {
        self.engine = engine
        sync(live: live, isRinging: engine.phase.isRinging)
        createWindowsIfNeeded()
        showAllWindows()
        startMinuteClock()
        installEscMonitor()
    }

    public func update(live: SleepSanctuaryLiveState, isRinging: Bool) {
        sync(live: live, isRinging: isRinging)
    }

    public func dismiss() {
        stopMinuteClock()
        removeEscMonitor()
        primaryWindow?.orderOut(nil)
        primaryWindow = nil
        for w in blankingWindows {
            w.orderOut(nil)
        }
        blankingWindows.removeAll()
    }

    private func sync(live: SleepSanctuaryLiveState, isRinging: Bool) {
        let now = Date()
        model.clockText = NightSanctuaryCopy.formatClock12h(now)
        model.dateText = Self.formatFullDate(now)
        model.alarm = live.alarm
        model.hardwareStatus = NightSanctuaryCopy.hardwareStatusLine(report: live.closeReport)
        model.isRinging = isRinging
        model.missedByLidSleep = live.missedByLidSleep
    }

    private func createWindowsIfNeeded() {
        dismiss()
        let screens = NSScreen.screens
        guard let mainScreen = NSScreen.main ?? screens.first else { return }

        let view = NightSanctuaryView(
            model: model,
            onToggleAlarmEnabled: { [weak self] in
                guard let self, let engine = self.engine else { return }
                var next = self.model.alarm
                next.enabled.toggle()
                engine.updateAlarm(next)
                self.model.alarm = next
                self.onAlarmUpdated(next)
            },
            onShiftAlarm: { [weak self] delta in
                guard let self, let engine = self.engine else { return }
                let next = NightSanctuaryCopy.shiftAlarm(self.model.alarm, deltaMinutes: delta)
                engine.updateAlarm(next)
                self.model.alarm = next
                self.onAlarmUpdated(next)
            },
            onWhoopEarlyWake: { [weak self] in
                _ = self?.engine?.dismissForWhoopEarlyWake()
                self?.dismiss()
            },
            onDismissManual: { [weak self] in
                _ = self?.engine?.dismiss(wakeSource: .manual)
                self?.dismiss()
            },
            onSnoozeAlarm: { [weak self] in
                _ = self?.engine?.snoozeAlarm()
                self?.model.isRinging = false
            },
            onStopAlarm: { [weak self] in
                _ = self?.engine?.dismiss(wakeSource: .alarm)
                self?.dismiss()
            }
        )

        let win = NSWindow(
            contentRect: mainScreen.frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        win.backgroundColor = .black
        win.isOpaque = true
        win.hasShadow = false
        win.level = .screenSaver
        win.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        win.contentViewController = NSHostingController(rootView: view)
        win.setFrame(mainScreen.frame, display: true)
        primaryWindow = win

        // Pure #000000 blanking windows on secondary screens
        for screen in screens where screen !== mainScreen {
            let blank = NSWindow(
                contentRect: screen.frame,
                styleMask: [.borderless],
                backing: .buffered,
                defer: false
            )
            blank.backgroundColor = .black
            blank.isOpaque = true
            blank.hasShadow = false
            blank.level = .screenSaver
            blank.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
            blank.setFrame(screen.frame, display: true)
            blankingWindows.append(blank)
        }
    }

    private func showAllWindows() {
        for blank in blankingWindows {
            blank.orderFrontRegardless()
        }
        primaryWindow?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func startMinuteClock() {
        stopMinuteClock()
        let now = Date()
        let sec = Calendar.current.component(.second, from: now)
        let delay = TimeInterval(max(1, 60 - sec)) + 0.1
        let fireDate = now.addingTimeInterval(delay)
        let timer = Timer(fire: fireDate, interval: 60.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self else { return }
                let d = Date()
                self.model.clockText = NightSanctuaryCopy.formatClock12h(d)
                self.model.dateText = Self.formatFullDate(d)
            }
        }
        timer.tolerance = 2.0
        RunLoop.main.add(timer, forMode: .common)
        minuteTimer = timer
    }

    private func stopMinuteClock() {
        minuteTimer?.invalidate()
        minuteTimer = nil
    }

    private func installEscMonitor() {
        removeEscMonitor()
        keyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            if event.keyCode == 53 { // Escape
                _ = self?.engine?.dismiss(wakeSource: .manual)
                self?.dismiss()
                return nil
            }
            return event
        }
    }

    private func removeEscMonitor() {
        if let keyMonitor {
            NSEvent.removeMonitor(keyMonitor)
            self.keyMonitor = nil
        }
    }

    private static let dateFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "EEEE, MMM d"
        return f
    }()

    private static func formatFullDate(_ date: Date) -> String {
        dateFormatter.string(from: date)
    }
}
