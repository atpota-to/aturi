import SwiftUI

/// A small capsule tag: a collection count, a status, a family name. The
/// accent style is the web's Field Notes soft pill, which wears the firmer
/// `--accent-soft-ring` and a semibold label (fd3c9c9); the neutral one is
/// the web's plain pill, the card colour with a medium hairline.
struct Chip: View {
    enum Style {
        case neutral
        case accent
        case danger
    }

    let text: String
    var systemImage: String? = nil
    var style: Style = .neutral

    @Environment(\.aturiTheme) private var theme
    @Environment(\.displayScale) private var displayScale

    init(_ text: String, systemImage: String? = nil, style: Style = .neutral) {
        self.text = text
        self.systemImage = systemImage
        self.style = style
    }

    private var foreground: Color {
        switch style {
        case .neutral: return theme.textSecondary
        case .accent: return theme.accentSoftFg
        case .danger: return theme.danger
        }
    }

    private var border: Color {
        switch style {
        case .neutral: return theme.borderMedium
        case .accent: return theme.accentSoftRing
        case .danger: return theme.danger.opacity(0.3)
        }
    }

    private var background: Color {
        switch style {
        case .neutral: return theme.bgSecondary
        case .accent: return theme.accentSoft
        case .danger: return theme.danger.opacity(0.14)
        }
    }

    var body: some View {
        HStack(spacing: 4) {
            if let systemImage {
                Image(systemName: systemImage)
                    .font(AturiFont.caption2)
            }
            Text(text)
                .font(AturiFont.sans(.caption, weight: style == .accent ? .semibold : .medium))
                .lineLimit(1)
        }
        .foregroundStyle(foreground)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(background, in: Capsule())
        .overlay(Capsule().strokeBorder(border, lineWidth: AturiTheme.hairline(displayScale: displayScale)))
    }
}

/// Lets a horizontal scroll row run into the padding around it, so chips
/// slide all the way to the edge of the screen (or card) instead of being
/// cut off where the padding starts. The content keeps its resting place:
/// the margin puts the first chip back on the column's leading edge.
///
/// - Parameter inset: the horizontal padding of whatever holds the row:
///   `AturiTheme.pagePadding` for a row on the page, the card's own padding
///   for a row inside a card.
/// - Parameter edges: the sides to run into. `.trailing` alone for a row
///   with something fixed beside it on the leading side, such as a label,
///   so the content never slides under it.
struct BleedingScrollRow: ViewModifier {
    var inset: CGFloat
    var edges: Edge.Set = .horizontal

    func body(content: Content) -> some View {
        content
            .contentMargins(edges, inset, for: .scrollContent)
            .padding(edges, -inset)
    }
}

extension View {
    /// Apply to a `ScrollView(.horizontal)`; see `BleedingScrollRow`.
    func bleedingScrollRow(inset: CGFloat = AturiTheme.pagePadding, edges: Edge.Set = .horizontal) -> some View {
        modifier(BleedingScrollRow(inset: inset, edges: edges))
    }
}
