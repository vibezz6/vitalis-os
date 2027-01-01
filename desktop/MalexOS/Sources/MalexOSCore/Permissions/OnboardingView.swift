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
                    .foregroundStyle(ObsidianTokens.primaryText)
                Text("Grant only what you want. MalexOS never blocks launch, and screen pixels stay on this Mac.")
                    .font(.system(size: 13))
                    .foregroundStyle(ObsidianTokens.mutedText)
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(spacing: 10) {
                ForEach(rows) { row in
                    ObsidianSectionCard {
                        HStack(alignment: .center, spacing: 12) {
                            Circle()
                                .fill(indicatorColor(for: row.status))
                                .frame(width: 8, height: 8)

                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title)
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundStyle(ObsidianTokens.primaryText)
                                Text(row.detail)
                                    .font(.system(size: 12))
                                    .foregroundStyle(ObsidianTokens.mutedText)
                                if let caption = row.statusCaption, !caption.isEmpty {
                                    Text(caption)
                                        .font(.system(size: 11))
                                        .foregroundStyle(ObsidianTokens.mutedText)
                                }
                            }

                            Spacer(minLength: 8)

                            Button(buttonTitle(for: row)) {
                                onOpen(row.id)
                            }
                            .buttonStyle(ObsidianPillButtonStyle())
                            .disabled(row.status == .granted && row.id != "login")
                        }
                    }
                }
            }

            HStack {
                Spacer()
                Button("Recheck", action: onRecheck)
                    .buttonStyle(ObsidianPrimaryButtonStyle())
            }
        }
        .padding(24)
        .frame(width: 520)
        .background(ObsidianTokens.background)
    }

    private func indicatorColor(for status: OnboardingPermissionStatus) -> Color {
        switch status {
        case .granted:
            return ObsidianTokens.primaryText
        case .managedInSettings, .missing:
            return ObsidianTokens.mutedText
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
}
