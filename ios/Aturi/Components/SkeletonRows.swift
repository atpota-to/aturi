import SwiftUI
import AturiCore

/// Placeholder rows while a screen loads: two bars per row, pulsing
/// gently. Widths vary so the block reads as rows rather than a grid.
/// The web's `.fn-skel` (4b648a3): pill-shaped bars in `--skeleton-fill`,
/// which reads on paper where the tertiary background all but vanished,
/// pulsing 1 to 0.45 and back over 1.6s, and holding still under Reduce
/// Motion.
///
/// The generic fallback. Where the loaded content has a known shape (a
/// card, a list of rows), build the placeholder from `SkeletonLine`,
/// `SkeletonCircle` and `SkeletonCard` instead, so the page keeps its
/// layout when the content arrives.
struct SkeletonRows: View {
    var count: Int = 3

    init(count: Int = 3) {
        self.count = count
    }

    private static let widths: [CGFloat] = [180, 240, 140, 210, 160]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(0..<max(count, 1), id: \.self) { index in
                VStack(alignment: .leading, spacing: 7) {
                    SkeletonBar(width: Self.widths[index % Self.widths.count], height: 11)
                    SkeletonBar(width: Self.widths[(index + 2) % Self.widths.count] * 0.7, height: 10)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .skeletonPulse()
    }
}

/// One placeholder bar: a pill for a line of text, or a rounded block, in
/// the skeleton fill. Static on its own; wrap the block in `skeletonPulse`.
struct SkeletonBar: View {
    var width: CGFloat? = nil
    var height: CGFloat = 11
    var cornerRadius: CGFloat? = nil

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        Group {
            if let cornerRadius {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(theme.skeletonFill)
            } else {
                Capsule()
                    .fill(theme.skeletonFill)
            }
        }
        .frame(maxWidth: width)
        .frame(height: height)
    }
}

/// A line of text that has not arrived: as tall as one line of `font`
/// (it lays out a hidden line in that font, so it follows Dynamic Type
/// and the real text's metrics), with a pill across the middle of it.
/// `width` nil fills the available width.
struct SkeletonLine: View {
    let font: Font
    var width: CGFloat? = nil

    @Environment(\.aturiTheme) private var theme

    init(_ font: Font, width: CGFloat? = nil) {
        self.font = font
        self.width = width
    }

    var body: some View {
        Text(verbatim: "Ag")
            .font(font)
            .hidden()
            .frame(maxWidth: width ?? .infinity, alignment: .leading)
            .frame(width: width, alignment: .leading)
            .overlay {
                GeometryReader { proxy in
                    Capsule()
                        .fill(theme.skeletonFill)
                        .frame(height: max(4, proxy.size.height * 0.58))
                        .frame(maxHeight: .infinity)
                }
            }
            .accessibilityHidden(true)
    }
}

/// An avatar or icon that has not arrived.
struct SkeletonCircle: View {
    let size: CGFloat
    /// A rounded square instead of a circle, for square avatars.
    var cornerRadius: CGFloat? = nil

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        Group {
            if let cornerRadius {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .fill(theme.skeletonFill)
            } else {
                Circle()
                    .fill(theme.skeletonFill)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// A card that has not arrived: the real card's background, border and
/// padding around placeholder content, pulsing, read as one "Loading"
/// element.
struct SkeletonCard<Content: View>: View {
    var padding: CGFloat = 14
    let content: Content

    init(padding: CGFloat = 14, @ViewBuilder content: () -> Content) {
        self.padding = padding
        self.content = content()
    }

    var body: some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .skeletonPulse()
            .cardBackground()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading")
    }
}

/// The skeleton pulse: 1 to 0.45 and back over 1.6s, still under Reduce
/// Motion. Applied once per placeholder block, so the bars in it breathe
/// together.
struct SkeletonPulse: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulsing = false

    func body(content: Content) -> some View {
        content
            .opacity(pulsing ? 0.45 : 1)
            .animation(
                AturiMotion.animation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true), reduceMotion: reduceMotion),
                value: pulsing
            )
            .onAppear { pulsing = !reduceMotion }
            .onChange(of: reduceMotion) { _, reduce in
                pulsing = !reduce
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading")
    }
}

extension View {
    func skeletonPulse() -> some View {
        modifier(SkeletonPulse())
    }
}

// MARK: Skeleton to content

/// A `Loadable`'s case without its payload, for animating on.
enum LoadPhase: Hashable {
    case idle
    case loading
    case loaded
    case failed
}

extension Loadable {
    var phase: LoadPhase {
        switch self {
        case .idle: return .idle
        case .loading: return .loading
        case .loaded: return .loaded
        case .failed: return .failed
        }
    }
}

extension View {
    /// Crossfades a placeholder into the content (or the error) when
    /// `phase` changes, and eases the height change that comes with it,
    /// instead of swapping in one frame. Put it on the container whose
    /// branches switch on the load state. Off under Reduce Motion.
    func loadingTransition(_ phase: some Hashable) -> some View {
        modifier(LoadingTransition(phase: AnyHashable(phase)))
    }
}

private struct LoadingTransition: ViewModifier {
    let phase: AnyHashable

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .animation(AturiMotion.animation(AturiMotion.soft(AturiMotion.panel), reduceMotion: reduceMotion), value: phase)
    }
}
