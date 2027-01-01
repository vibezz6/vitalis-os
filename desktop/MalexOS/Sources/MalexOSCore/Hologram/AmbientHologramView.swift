import SwiftUI

@MainActor
final class AmbientHologramModel: ObservableObject {
    @Published var recoveryScore: Double?
    @Published var recoveryZone: RecoveryZone = .unknown
}

public struct AmbientHologramView: View {
    @ObservedObject var model: AmbientHologramModel

    @MainActor
    public init(recoveryScore: Double?, recoveryZone: RecoveryZone) {
        let model = AmbientHologramModel()
        model.recoveryScore = recoveryScore
        model.recoveryZone = recoveryZone
        self.model = model
    }

    @MainActor
    init(model: AmbientHologramModel) {
        self.model = model
    }

    public var body: some View {
        ZStack {
            Circle()
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
                .padding(1)

            Circle()
                .fill(ObsidianTokens.background.opacity(0.78))
                .padding(10)

            Circle()
                .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 5)
                .padding(12)

            Circle()
                .trim(from: 0, to: arcProgress)
                .stroke(
                    arcColor,
                    style: StrokeStyle(lineWidth: 5, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
                .padding(12)

            Text(centerLabel)
                .font(.system(size: 15, weight: .medium, design: .monospaced))
                .foregroundStyle(ObsidianTokens.primaryText)
                .monospacedDigit()
        }
        .frame(width: 96, height: 96)
        .background(Color.clear)
    }

    private var arcProgress: CGFloat {
        guard let recoveryScore = model.recoveryScore else { return 0 }
        return CGFloat(min(100, max(0, recoveryScore)) / 100)
    }

    private var centerLabel: String {
        guard let recoveryScore = model.recoveryScore else { return "—" }
        return "\(Int(recoveryScore.rounded()))%"
    }

    private var arcColor: Color {
        ObsidianTokens.recoveryColor(zone: model.recoveryZone, score: model.recoveryScore)
    }
}
