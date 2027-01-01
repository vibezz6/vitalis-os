import SwiftUI

struct ObsidianHoverFill: ViewModifier {
    @State private var hovering = false
    var pressed: Bool = false

    func body(content: Content) -> some View {
        content
            .background(pressed || hovering ? ObsidianTokens.surfaceContainer : Color.clear)
            .onHover { hovering = $0 }
    }
}

public struct ObsidianPillButtonStyle: ButtonStyle {
    var tint: Color? = nil
    var minHeight: CGFloat = 28

    public init(tint: Color? = nil, minHeight: CGFloat = 28) {
        self.tint = tint
        self.minHeight = minHeight
    }

    public func makeBody(configuration: Configuration) -> some View {
        ObsidianPillButtonBody(configuration: configuration, tint: tint, minHeight: minHeight)
    }
}

private struct ObsidianPillButtonBody: View {
    let configuration: ButtonStyleConfiguration
    var tint: Color?
    var minHeight: CGFloat
    @State private var hovering = false

    var body: some View {
        configuration.label
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(tint ?? ObsidianTokens.primaryText)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .frame(minHeight: minHeight)
            .background(fill)
            .overlay(Capsule().stroke(ObsidianTokens.hairline, lineWidth: 1))
            .clipShape(Capsule())
            .onHover { hovering = $0 }
    }

    private var fill: Color {
        if configuration.isPressed { return ObsidianTokens.pressFill }
        if hovering { return ObsidianTokens.surfaceContainer }
        return Color.clear
    }
}

public struct ObsidianRowButtonStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        ObsidianRowButtonBody(configuration: configuration)
    }
}

private struct ObsidianRowButtonBody: View {
    let configuration: ButtonStyleConfiguration
    @State private var hovering = false

    var body: some View {
        configuration.label
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
            .background(fill)
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .onHover { hovering = $0 }
    }

    private var fill: Color {
        if configuration.isPressed { return ObsidianTokens.pressFill }
        if hovering { return ObsidianTokens.surfaceContainer }
        return Color.clear
    }
}

public struct ObsidianPrimaryButtonStyle: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        ObsidianPrimaryButtonBody(configuration: configuration)
    }
}

private struct ObsidianPrimaryButtonBody: View {
    let configuration: ButtonStyleConfiguration
    @State private var hovering = false

    var body: some View {
        configuration.label
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(ObsidianTokens.background)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(fill)
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .onHover { hovering = $0 }
    }

    private var fill: Color {
        if configuration.isPressed { return ObsidianTokens.mutedText }
        if hovering { return ObsidianTokens.secondaryText }
        return ObsidianTokens.primaryText
    }
}

public struct ObsidianKeycap: View {
    public let label: String

    public init(_ label: String) {
        self.label = label
    }

    public var body: some View {
        Text(label)
            .font(.system(size: 10, weight: .medium, design: .monospaced))
            .foregroundStyle(ObsidianTokens.secondaryText)
            .padding(.horizontal, 5)
            .padding(.vertical, 2)
            .frame(minWidth: 18)
            .background(ObsidianTokens.surfaceContainer)
            .overlay(
                RoundedRectangle(cornerRadius: 4)
                    .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 4))
    }
}

public struct ObsidianSectionCard<Content: View>: View {
    private let content: Content

    public init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    public var body: some View {
        content
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(ObsidianTokens.surfaceLow)
            .overlay(alignment: .top) {
                LinearGradient(
                    colors: [Color.white.opacity(0.06), .clear],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: 10)
                .allowsHitTesting(false)
            }
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(ObsidianTokens.hairlineSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}

public struct ObsidianSegmentedBar: View {
    public var progress: Double
    public var segments: Int
    public var fill: Color
    public var track: Color

    public init(
        progress: Double,
        segments: Int,
        fill: Color,
        track: Color = ObsidianTokens.hairlineSubtle
    ) {
        self.progress = progress
        self.segments = max(1, segments)
        self.fill = fill
        self.track = track
    }

    public var body: some View {
        HStack(spacing: 2) {
            ForEach(0..<segments, id: \.self) { index in
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(track)
                        RoundedRectangle(cornerRadius: 2)
                            .fill(fill)
                            .frame(width: geo.size.width * segmentFill(index))
                    }
                }
            }
        }
        .frame(height: 6)
    }

    private func segmentFill(_ index: Int) -> CGFloat {
        let clamped = min(1, max(0, progress))
        let start = Double(index) / Double(segments)
        let end = Double(index + 1) / Double(segments)
        if clamped >= end { return 1 }
        if clamped <= start { return 0 }
        return CGFloat((clamped - start) / (end - start))
    }
}

public struct ObsidianSegmentedPills<Value: Hashable>: View {
    public let options: [(Value, String)]
    @Binding public var selection: Value
    public var onChange: ((Value) -> Void)?

    public init(
        options: [(Value, String)],
        selection: Binding<Value>,
        onChange: ((Value) -> Void)? = nil
    ) {
        self.options = options
        self._selection = selection
        self.onChange = onChange
    }

    public var body: some View {
        HStack(spacing: 4) {
            ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                let selected = selection == option.0
                Button {
                    selection = option.0
                    onChange?(option.0)
                } label: {
                    Text(option.1)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(selected ? ObsidianTokens.primaryText : ObsidianTokens.mutedText)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .background(selected ? ObsidianTokens.surfaceContainer : Color.clear)
                        .overlay(
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(selected ? ObsidianTokens.hairline : ObsidianTokens.hairlineSubtle, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
            }
        }
    }
}
