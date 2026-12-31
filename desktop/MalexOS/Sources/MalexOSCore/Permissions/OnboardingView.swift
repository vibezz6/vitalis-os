import SwiftUI

public enum OnboardingPermissionStatus: String, Equatable, Sendable {
    case granted
    case missing
    case managedInSettings
}

public struct OnboardingPermissionRow: Identifiable, Equatable {
    public let id: String
    public let title: String
    public let detail: String
    public let granted: Bool
    public let actionTitle: String
    public let status: OnboardingPermissionStatus
    public let statusCaption: String?

    public init(
        id: String,
        title: String,
        detail: String,
        granted: Bool,
        actionTitle: String,
        status: OnboardingPermissionStatus? = nil,
        statusCaption: String? = nil
    ) {
        self.id = id
        self.title = title
        self.detail = detail
        self.granted = granted
        self.actionTitle = actionTitle
        self.status = status ?? (granted ? .granted : .missing)
        self.statusCaption = statusCaption
    }
}

public struct OnboardingView: View {
    public var rows: [OnboardingPermissionRow]
    public var onOpen: (String) -> Void
    public var onRecheck: () -> Void

    public init(
        rows: [OnboardingPermissionRow],
        onOpen: @escaping (String) -> Void,
        onRecheck: @escaping () -> Void
    ) {
        self.rows = rows
        self.onOpen = onOpen
        self.onRecheck = onRecheck
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 6) {
                Text("MalexOS permissions")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255))
                Text("Grant only what you want. MalexOS never blocks launch, and screen pixels stay on this Mac.")
                    .font(.system(size: 13))
                    .foregroundStyle(Color(red: 154 / 255, green: 150 / 255, blue: 149 / 255))
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(spacing: 10) {
                ForEach(rows) { row in
                    HStack(alignment: .center, spacing: 12) {
                        Circle()
                            .fill(indicatorColor(for: row.status))
                            .frame(width: 8, height: 8)

                        VStack(alignment: .leading, spacing: 2) {
                            Text(row.title)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255))
                            Text(row.detail)
                                .font(.system(size: 12))
                                .foregroundStyle(Color(red: 154 / 255, green: 150 / 255, blue: 149 / 255))
                            if let caption = row.statusCaption, !caption.isEmpty {
                                Text(caption)
                                    .font(.system(size: 11))
                                    .foregroundStyle(Color(red: 196 / 255, green: 168 / 255, blue: 110 / 255))
                            }
                        }

                        Spacer(minLength: 8)

                        Button(buttonTitle(for: row)) {
                            onOpen(row.id)
                        }
                        .buttonStyle(.plain)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(buttonForeground(for: row.status))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(
                            Capsule().fill(buttonBackground(for: row.status))
                        )
                        .disabled(row.status == .granted && row.id != "login")
                    }
                    .padding(12)
                    .background(Color(red: 20 / 255, green: 19 / 255, blue: 19 / 255))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12)
                            .stroke(Color(red: 71 / 255, green: 70 / 255, blue: 75 / 255), lineWidth: 1)
                    )
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
            }

            HStack {
                Spacer()
                Button("Recheck") {
                    onRecheck()
                }
                .buttonStyle(.plain)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Color(red: 14 / 255, green: 14 / 255, blue: 14 / 255))
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Capsule().fill(Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255)))
            }
        }
        .padding(24)
        .frame(width: 520)
        .background(Color(red: 14 / 255, green: 14 / 255, blue: 14 / 255))
    }

    private func indicatorColor(for status: OnboardingPermissionStatus) -> Color {
        switch status {
        case .granted:
            return Color(red: 31 / 255, green: 214 / 255, blue: 108 / 255)
        case .managedInSettings:
            return Color(red: 196 / 255, green: 168 / 255, blue: 110 / 255)
        case .missing:
            return Color(red: 71 / 255, green: 70 / 255, blue: 75 / 255)
        }
    }

    private func buttonTitle(for row: OnboardingPermissionRow) -> String {
        switch row.status {
        case .granted:
            return "Granted"
        case .managedInSettings:
            return row.actionTitle
        case .missing:
            return row.actionTitle
        }
    }

    private func buttonForeground(for status: OnboardingPermissionStatus) -> Color {
        switch status {
        case .granted:
            return Color(red: 154 / 255, green: 150 / 255, blue: 149 / 255)
        case .managedInSettings:
            return Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255)
        case .missing:
            return Color(red: 14 / 255, green: 14 / 255, blue: 14 / 255)
        }
    }

    private func buttonBackground(for status: OnboardingPermissionStatus) -> Color {
        switch status {
        case .granted:
            return Color(red: 28 / 255, green: 27 / 255, blue: 28 / 255)
        case .managedInSettings:
            return Color(red: 42 / 255, green: 38 / 255, blue: 32 / 255)
        case .missing:
            return Color(red: 229 / 255, green: 226 / 255, blue: 225 / 255)
        }
    }
}
