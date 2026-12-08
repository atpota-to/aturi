import SwiftUI

/// One choice in an `AturiSegmented`: a word, or a mark alone when
/// `systemImage` is set (the label then only reaches VoiceOver).
struct SegmentedOption<Value: Hashable>: Identifiable {
    let value: Value
    let label: String
    var systemImage: String?

    var id: Value { value }
}

/// The site's one segmented control (`.fn-segmented`, explore.css): a
/// recessed track, 28pt options in 13pt type, and a raised thumb that
/// slides to the chosen one. Used in place of the system `.segmented`
/// picker, whose tall glass capsule fits none of the Field Notes controls
/// around it.
///
/// It sizes to its options, as the web's does, so it can share a row with
/// other controls; `fills` stretches the options across the row instead,
/// for a switch that stands alone.
struct AturiSegmented<Value: Hashable>: View {
    let title: String
    @Binding var selection: Value
    let options: [SegmentedOption<Value>]
    var fills = false

    @Namespace private var thumbSpace
    @Environment(\.aturiTheme) private var theme
    @Environment(\.isEnabled) private var isEnabled

    init(_ title: String, selection: Binding<Value>, options: [SegmentedOption<Value>], fills: Bool = false) {
        self.title = title
        _selection = selection
        self.options = options
        self.fills = fills
    }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(options) { option in
                segment(option)
            }
        }
        .padding(3)
        .background(theme.bgTertiary, in: RoundedRectangle(cornerRadius: AturiTheme.controlRadius, style: .continuous))
        .opacity(isEnabled ? 1 : 0.5)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
    }

    private func segment(_ option: SegmentedOption<Value>) -> some View {
        let selected = option.value == selection
        return Button {
            guard !selected else { return }
            withAnimation(.snappy(duration: 0.28)) {
                selection = option.value
            }
        } label: {
            label(option, selected: selected)
                .foregroundStyle(selected ? theme.textPrimary : theme.textSecondary)
                .padding(.horizontal, option.systemImage == nil ? 12 : 9)
                .frame(minHeight: 28)
                .frame(maxWidth: fills ? .infinity : nil)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(thumbFill)
                            .shadow(color: .black.opacity(theme.isDark ? 0.3 : 0.12), radius: 1, y: 1)
                            .matchedGeometryEffect(id: "thumb", in: thumbSpace)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(option.label)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder
    private func label(_ option: SegmentedOption<Value>, selected: Bool) -> some View {
        if let systemImage = option.systemImage {
            Image(systemName: systemImage)
                .font(AturiFont.sans(.footnote, weight: .semibold))
        } else {
            /* The chosen word is set semibold, as on the web. The semibold
               copy is laid out underneath either way, so an option keeps
               one width and its neighbours don't shift when it's picked. */
            ZStack {
                Text(option.label)
                    .font(AturiFont.sans(.footnote, weight: .semibold))
                    .hidden()
                Text(option.label)
                    .font(AturiFont.sans(.footnote, weight: selected ? .semibold : .medium))
            }
            .lineLimit(1)
        }
    }

    /// The raised thumb: the card colour in light mode, and the strong
    /// hairline in dark, where the card would sit darker than its track.
    private var thumbFill: Color {
        theme.isDark ? theme.borderStrong : theme.bgSecondary
    }
}

extension AturiSegmented where Value: CaseIterable, Value.AllCases: RandomAccessCollection {
    /// Every case of `Value`, each named by `label`.
    init(_ title: String, selection: Binding<Value>, fills: Bool = false, label: (Value) -> String) {
        self.init(
            title,
            selection: selection,
            options: Value.allCases.map { SegmentedOption(value: $0, label: label($0)) },
            fills: fills
        )
    }
}
