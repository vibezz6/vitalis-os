import SwiftUI

public struct AmbientHologramView: View {
    public var recoveryScore: Double?
    public var recoveryZone: RecoveryZone

    public init(recoveryScore: Double?, recoveryZone: RecoveryZone) {
        self.recoveryScore = recoveryScore
        self.recoveryZone = recoveryZone
    }

    public var body: some View {
        ZStack {
            Circle()
                .fill(Color(red: 14 / 255, green: 14 / 255, blue: 14 / 255).opacity(0.72))
                .padding(6)

            Circle()
                .stroke(Color(red: 42 / 255, green: 41 / 255, blue: 45 / 255), lineWidth: 6)
                .padding(14)

            Circle()
                .trim(from: 0, to: arcProgress)
                .stroke(
                    arcColor,
                    style: StrokeStyle(lineWidth: 6, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
                .padding(14)

            Text(centerLabel)
                .font(.system(size: 16, weight: .semibold, design: .rounded))
                .foregroundStyle(Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255))
                .monospacedDigit()
        }
        .frame(width: 92, height: 92)
        .background(Color.clear)
    }

    private var arcProgress: CGFloat {
        guard let recoveryScore else { return 0 }
        return CGFloat(min(100, max(0, recoveryScore)) / 100)
    }

    private var centerLabel: String {
        guard let recoveryScore else { return "—" }
        return "\(Int(recoveryScore.rounded()))"
    }

    private var arcColor: Color {
        switch recoveryZone {
        case .green:
            return Color(red: 31 / 255, green: 214 / 255, blue: 108 / 255)
        case .amber:
            return Color(red: 245 / 255, green: 158 / 255, blue: 11 / 255)
        case .red:
            return Color(red: 239 / 255, green: 68 / 255, blue: 68 / 255)
        case .unknown:
            return Color(red: 154 / 255, green: 150 / 255, blue: 149 / 255)
        }
    }
}
