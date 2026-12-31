import AppKit
import SwiftUI

@MainActor
final class MenuBarPopoverModel: ObservableObject {
    @Published var status: DesktopStatus?
    @Published var offline: Bool = true
    @Published var lastError: String?
    @Published var trackingPaused: Bool = false
    @Published var hologramVisible: Bool = false
    @Published var feedback: String?
    @Published var feedbackIsError: Bool = false
    @Published var now: Date = Date()
}

struct MenuBarPopoverView: View {
    @ObservedObject var model: MenuBarPopoverModel

    var onHydrateBottle: () -> Void
    var onToggleFocus: () -> Void
    var onOpenSpotlight: () -> Void
    var onScreenOCR: () -> Void
    var onTogglePause: () -> Void
    var onToggleHologram: () -> Void
    var onOpenMain: () -> Void
    var onOpenPreferences: () -> Void
    var onQuit: () -> Void

    private let surface = Color(nsColor: HUDTitleFormatter.color(hex: "#141313"))
    private let card = Color(nsColor: HUDTitleFormatter.color(hex: "#1C1B1C"))
    private let hairline = Color(nsColor: HUDTitleFormatter.color(hex: "#2A292D"))
    private let outline = Color(nsColor: HUDTitleFormatter.color(hex: "#47464B"))
    private let onSurface = Color(nsColor: HUDTitleFormatter.color(hex: "#E5E2E1"))
    private let muted = Color(nsColor: HUDTitleFormatter.color(hex: "#919095"))
    private let water = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.waterCyanHex))
    private let amber = Color(nsColor: HUDTitleFormatter.color(hex: HUDTitleFormatter.recoveryAmberHex))

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            biometricStrip
            if model.status?.vitals.illnessActive == true {
                illnessCallout
            }
            macSummaryLine
            focusCard
            hydrationRow
            quickActionGrid
            footerRow
            feedbackLine
        }
        .padding(14)
        .frame(width: 312, alignment: .topLeading)
        .background(surface)
        .overlay(
            RoundedRectangle(cornerRadius: 0)
                .stroke(hairline, lineWidth: 1)
        )
    }

    private var biometricStrip: some View {
        let vitals = model.status?.vitals
        let score = vitals?.recoveryScore
        let zone = vitals?.recoveryZone ?? .unknown
        let dot = Color(nsColor: HUDTitleFormatter.recoveryDotColor(zone: zone, recoveryScore: score))

        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Circle()
                    .fill(dot)
                    .frame(width: 8, height: 8)
                Text(HUDTitleFormatter.recoveryText(score))
                    .font(.system(size: 20, weight: .medium, design: .monospaced))
                    .foregroundStyle(onSurface)
                    .monospacedDigit()
                Spacer(minLength: 0)
                Text(model.offline ? "Offline" : "Recovery")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
            }

            HStack(spacing: 10) {
                metric(label: "HRV", value: formatHRV(vitals?.hrvMs))
                metric(label: "RHR", value: formatRHR(vitals?.rhrBpm))
                metric(label: "Sleep", value: formatSleep(vitals?.sleepMin))
            }
        }
        .padding(10)
        .background(card)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    @ViewBuilder
    private var macSummaryLine: some View {
        if let mac = model.status?.todayMac, mac.activeMin > 0 {
            Text("Mac · \(HUDTitleFormatter.formatMacDuration(minutes: mac.deepWorkMin)) deep work")
                .font(.system(size: 11, weight: .medium, design: .monospaced))
                .foregroundStyle(muted)
                .monospacedDigit()
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var illnessCallout: some View {
        Text("Illness signal is active. Keep today lighter.")
            .font(.system(size: 12))
            .foregroundStyle(amber)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(amber.opacity(0.12))
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(amber.opacity(0.45), lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var focusCard: some View {
        let active = model.status?.focus.active
        return VStack(alignment: .leading, spacing: 8) {
            Text("Focus")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)

            if let active {
                Text(active.subject)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(onSurface)
                    .lineLimit(1)
                Text(HUDTitleFormatter.focusClockSegment(active, now: model.now))
                    .font(.system(size: 22, weight: .medium, design: .monospaced))
                    .foregroundStyle(onSurface)
                    .monospacedDigit()
                actionButton("Stop Focus", emphasized: true, action: onToggleFocus)
            } else {
                Text("No session running")
                    .font(.system(size: 13))
                    .foregroundStyle(muted)
                actionButton("Start Deep Work", emphasized: true, action: onToggleFocus)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(card)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var hydrationRow: some View {
        let today = model.status?.hydration.todayBottles
        let goal = model.status?.hydration.goalBottles
        let label: String = {
            guard let today, let goal else { return "—/—" }
            return "\(HUDTitleFormatter.formatBottles(today))/\(goal)"
        }()
        let progress: Double = {
            guard let today, let goal, goal > 0 else { return 0 }
            return min(1, today / Double(goal))
        }()

        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Hydration")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(muted)
                Spacer()
                Text(label)
                    .font(.system(size: 13, weight: .medium, design: .monospaced))
                    .foregroundStyle(water)
                    .monospacedDigit()
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(hairline)
                    Capsule()
                        .fill(water)
                        .frame(width: max(4, geo.size.width * progress))
                }
            }
            .frame(height: 4)
            actionButton("+1 Bottle", emphasized: false, tint: water, action: onHydrateBottle)
        }
        .padding(10)
        .background(card)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(hairline, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var quickActionGrid: some View {
        let pauseTitle = model.trackingPaused ? "Resume Tracking" : "Pause Tracking"
        let hologramTitle = model.hologramVisible ? "Hide Hologram" : "Ambient Hologram"

        return VStack(spacing: 6) {
            HStack(spacing: 6) {
                gridButton("Quick Capture", hint: "⌥Space", action: onOpenSpotlight)
                gridButton("Screen Snap OCR", hint: "⌘⇧V", action: onScreenOCR)
            }
            HStack(spacing: 6) {
                gridButton(pauseTitle, hint: nil, action: onTogglePause)
                gridButton(hologramTitle, hint: nil, action: onToggleHologram)
            }
        }
    }

    private var footerRow: some View {
        HStack(spacing: 8) {
            footerButton("Open MalexOS", action: onOpenMain)
            footerButton("Preferences", action: onOpenPreferences)
            Spacer(minLength: 0)
            footerButton("Quit", action: onQuit)
        }
        .padding(.top, 2)
    }

    @ViewBuilder
    private var feedbackLine: some View {
        if let feedback = model.feedback, !feedback.isEmpty {
            Text(feedback)
                .font(.system(size: 11))
                .foregroundStyle(model.feedbackIsError ? amber : muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        } else if model.offline, let error = model.lastError, !error.isEmpty {
            Text(error)
                .font(.system(size: 11))
                .foregroundStyle(muted)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func metric(label: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(muted)
            Text(value)
                .font(.system(size: 12, weight: .medium, design: .monospaced))
                .foregroundStyle(onSurface)
                .monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func actionButton(
        _ title: String,
        emphasized: Bool,
        tint: Color? = nil,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(tint ?? onSurface)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(emphasized ? Color(nsColor: HUDTitleFormatter.color(hex: "#201F20")) : Color.clear)
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .stroke(tint ?? outline, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private func gridButton(_ title: String, hint: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(onSurface)
                    .lineLimit(1)
                if let hint {
                    Text(hint)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(muted)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(card)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(hairline, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
    }

    private func footerButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(muted)
        }
        .buttonStyle(.plain)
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
