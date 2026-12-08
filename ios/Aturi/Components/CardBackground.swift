import SwiftUI

/// The web's Field Notes card: the card colour (white in light mode), a
/// 1px `--border-medium` hairline, 12pt corners, no shadow.
struct CardBackground: ViewModifier {
    var cornerRadius: CGFloat = AturiTheme.cardRadius

    @Environment(\.aturiTheme) private var theme
    @Environment(\.displayScale) private var displayScale

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return content
            .background(theme.bgSecondary, in: shape)
            .overlay(shape.strokeBorder(theme.borderMedium, lineWidth: AturiTheme.hairline(displayScale: displayScale)))
    }
}

extension View {
    func cardBackground(cornerRadius: CGFloat = AturiTheme.cardRadius) -> some View {
        modifier(CardBackground(cornerRadius: cornerRadius))
    }
}

extension View {
    /// Zebra striping: the web's `--fx-stripe` band behind every odd row
    /// as drawn (counting from 0), so a list's first row is never the
    /// banded one. The card it sits in should clip to its corners, or the
    /// last row's band squares them off.
    func striped(_ row: Int, theme: AturiTheme) -> some View {
        /* An explicit full-bleed rectangle: a bare style background
           follows the container's shape, which inside a card rounds
           every band at the corners when only the card should be. */
        background {
            if row % 2 == 1 {
                Rectangle().fill(theme.stripe)
            }
        }
    }
}
