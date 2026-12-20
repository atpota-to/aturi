import SwiftUI
import AturiCore

/// `AturiCore.ColorScheme` (the eight palettes) and `SwiftUI.ColorScheme`
/// (light or dark) share a name once both modules are imported; this alias
/// names the palette axis without qualification.
typealias AturiColorScheme = AturiCore.ColorScheme

/// Light-or-dark preference. The palette follows the account through the
/// synced preferences; this axis is per device, as it is per browser on
/// the web, and lives in the app group suite under `storageKey` so the
/// share extension paints the same way.
enum Appearance: String, CaseIterable, Identifiable {
    case system
    case dark
    case light

    static let storageKey = "aturi.appearance"

    /// The suite `@AppStorage(Appearance.storageKey, store:)` should read.
    /// One instance for the whole app: `@AppStorage` only hears writes made
    /// through the `UserDefaults` object it holds, so the settings picker
    /// and `ThemedRoot` must share it, or the root keeps the old appearance
    /// until the next launch.
    static let defaults = PreferencesStore.appGroupDefaults()

    var id: String { rawValue }

    var label: String {
        switch self {
        case .system: return "Follow system"
        case .dark: return "Dark"
        case .light: return "Light"
        }
    }

    /// What to hand `.preferredColorScheme`; nil lets the system decide.
    var preferredColorScheme: SwiftUI.ColorScheme? {
        switch self {
        case .system: return nil
        case .dark: return .dark
        case .light: return .light
        }
    }

    func isDark(system: SwiftUI.ColorScheme) -> Bool {
        switch self {
        case .system: return system == .dark
        case .dark: return true
        case .light: return false
        }
    }
}

/// The resolved palette as SwiftUI colours. A value type so it can sit in
/// the environment and be compared; `ThemedRoot` rebuilds it when the
/// scheme or the appearance changes.
struct AturiTheme: Equatable {
    let scheme: AturiColorScheme
    let isDark: Bool
    let palette: Palette

    /// Light by default, as the web and the extension now are; the root
    /// always passes the resolved appearance, so this only shows in
    /// previews and outside `themedRoot()`.
    init(scheme: AturiColorScheme = .default, isDark: Bool = false) {
        self.scheme = scheme
        self.isDark = isDark
        self.palette = scheme.palette(dark: isDark)
    }

    var bgPrimary: Color { Color(hex: palette.bgPrimary) }
    var bgSecondary: Color { Color(hex: palette.bgSecondary) }
    var bgTertiary: Color { Color(hex: palette.bgTertiary) }
    var bgElevated: Color { Color(hex: palette.bgElevated) }
    /// `--accent-moss`: buttons, tint, links.
    var accent: Color { Color(hex: palette.accentMoss) }
    /// `--accent-forest`: pressed and filled states.
    var accentDeep: Color { Color(hex: palette.accentForest) }
    var textPrimary: Color { Color(hex: palette.textPrimary) }
    var textSecondary: Color { Color(hex: palette.textSecondary) }
    var textTertiary: Color { Color(hex: palette.textTertiary) }
    var textAccent: Color { Color(hex: palette.textAccent) }
    /// `--text-faint`: the quietest text, below tertiary.
    var textFaint: Color { Color(hex: palette.textFaint) }
    /// The border tokens. Drawn with alpha over whatever is beneath them
    /// where the scheme spells them as rgba, opaque for moss.
    /// `borderSubtle` divides rows inside a card.
    var borderSubtle: Color { Color(rgba: palette.borderSubtle) }
    /// `--border-medium`: the 1px hairline around cards and controls.
    var borderMedium: Color { Color(rgba: palette.borderMedium) }
    /// `--border-strong`: pressed outlines.
    var borderStrong: Color { Color(rgba: palette.borderStrong) }
    var danger: Color { Color(hex: palette.danger) }
    var textOnAccent: Color { Color(hex: palette.textOnAccent) }
    /// `--surface-subtle`: inset metadata strips and table heads.
    var surfaceSubtle: Color { Color(hex: palette.surfaceSubtle) }
    /// `--accent-soft`: the pale pill behind a selected row, pill or chip.
    var accentSoft: Color { Color(hex: palette.accentSoft) }
    /// `--accent-soft-fg`: text and icons on `accentSoft`.
    var accentSoftFg: Color { Color(hex: palette.accentSoftFg) }
    /// `--accent-soft-border`: the outline of an `accentSoft` pill.
    var accentSoftBorder: Color { Color(hex: palette.accentSoftBorder) }
    /// `--status-live`: the "live" dot.
    var statusLive: Color { Color(hex: palette.statusLive) }

    /* Tokens globals.css derives with color-mix rather than spelling out
       per scheme, derived here the same way from the palette so every
       scheme follows. */

    /// `--surface-filed`: tabs filed behind the open one. Dark takes the
    /// page 62% toward black; light uses the tertiary background.
    var surfaceFiled: Color {
        Color(hex: isDark ? (Palette.mix(palette.bgPrimary, 0.62, over: "#000000") ?? palette.bgTertiary) : palette.bgTertiary)
    }
    /// `--accent-soft-ring`: the outline every soft pill wears (eyebrows,
    /// kind chips, tags), firmer than `accentSoftBorder`, which outlines
    /// selected rows and stays quiet.
    var accentSoftRing: Color {
        Color(hex: Palette.mix(palette.textAccent, 0.26, over: palette.accentSoft) ?? palette.accentSoftBorder)
    }
    /// `--skeleton-fill`: the strong hairline tone made part-transparent,
    /// so a loading bar reads on a card, the page or a tinted strip alike.
    var skeletonFill: Color { borderStrong.opacity(0.72) }
    /// `--fx-stripe`: the band behind every other row of a record list.
    var stripe: Color {
        Color(hex: Palette.mix(palette.bgTertiary, 0.7, over: palette.bgSecondary) ?? palette.bgTertiary)
    }
    /// `--fx-fd-folder`: the front of a Files folder, the accent a
    /// quarter of the way over the card.
    var folderFront: Color {
        Color(hex: Palette.mix(palette.textAccent, 0.24, over: palette.bgSecondary) ?? palette.accentSoft)
    }
    /// `--fx-fd-folder-back`: the folder's back and tab, and its outline.
    var folderBack: Color {
        Color(hex: Palette.mix(palette.textAccent, 0.52, over: palette.bgSecondary) ?? palette.textAccent)
    }
    /// `--fx-fd-page`: a Files record's sheet, the card itself in light
    /// mode and lifted a touch toward the text in dark, so it stands off it.
    var filePage: Color {
        isDark ? Color(hex: Palette.mix(palette.textPrimary, 0.09, over: palette.bgSecondary) ?? palette.bgTertiary) : bgSecondary
    }

    /// Field Notes radii: cards 12pt, controls (buttons, fields, rows)
    /// 8pt; pills are capsules.
    static let cardRadius: CGFloat = 12
    static let controlRadius: CGFloat = 8
    /// The horizontal padding of a scrolling page's content column.
    static let pagePadding: CGFloat = 16

    var colorScheme: SwiftUI.ColorScheme { isDark ? .dark : .light }

    /// One device pixel, for the hairline borders the web draws at 1px.
    static func hairline(displayScale: CGFloat) -> CGFloat {
        1 / max(displayScale, 1)
    }
}

extension Color {
    /// Parse the palette's spellings: `#rrggbb` (also `#rgb` and
    /// `#rrggbbaa`) and `rgba(r, g, b, a)` / `rgb(r, g, b)`. The palette is
    /// covered by a drift test, so an unparseable string only happens for
    /// hand-typed input; it paints a neutral grey rather than nothing.
    init(hex: String) {
        let channels = Color.channels(from: hex) ?? (0.5, 0.5, 0.5, 1)
        self.init(.sRGB, red: channels.0, green: channels.1, blue: channels.2, opacity: channels.3)
    }

    init(rgba: RGBAComponents) {
        self.init(
            .sRGB,
            red: Double(rgba.red) / 255,
            green: Double(rgba.green) / 255,
            blue: Double(rgba.blue) / 255,
            opacity: rgba.alpha
        )
    }

    private static func channels(from raw: String) -> (Double, Double, Double, Double)? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        if trimmed.hasPrefix("rgba(") || trimmed.hasPrefix("rgb(") {
            guard let open = trimmed.firstIndex(of: "("), let close = trimmed.lastIndex(of: ")"), open < close else { return nil }
            let parts = trimmed[trimmed.index(after: open)..<close]
                .split(separator: ",")
                .map { $0.trimmingCharacters(in: .whitespaces) }
            guard parts.count >= 3,
                  let red = Double(parts[0]), let green = Double(parts[1]), let blue = Double(parts[2])
            else { return nil }
            let alpha = parts.count > 3 ? (Double(parts[3]) ?? 1) : 1
            return (red / 255, green / 255, blue / 255, alpha)
        }

        var digits = trimmed
        if digits.hasPrefix("#") {
            digits.removeFirst()
        }
        if digits.count == 3 {
            digits = digits.map { "\($0)\($0)" }.joined()
        }
        guard digits.count == 6 || digits.count == 8, let value = UInt64(digits, radix: 16) else { return nil }
        if digits.count == 8 {
            return (
                Double((value >> 24) & 0xff) / 255,
                Double((value >> 16) & 0xff) / 255,
                Double((value >> 8) & 0xff) / 255,
                Double(value & 0xff) / 255
            )
        }
        return (
            Double((value >> 16) & 0xff) / 255,
            Double((value >> 8) & 0xff) / 255,
            Double(value & 0xff) / 255,
            1
        )
    }
}

private struct AturiThemeKey: EnvironmentKey {
    static let defaultValue = AturiTheme()
}

extension EnvironmentValues {
    /// The current palette, read as `@Environment(\.aturiTheme)`.
    var aturiTheme: AturiTheme {
        get { self[AturiThemeKey.self] }
        set { self[AturiThemeKey.self] = newValue }
    }
}

/// Resolves the theme at the root of the scene: the synced colour scheme
/// from `PreferencesStore`, the per-device appearance, and the system's
/// light or dark setting when the appearance follows it. Sets the
/// preferred colour scheme, the tint and the window background so every
/// screen below inherits them.
struct ThemedRoot: ViewModifier {
    @Environment(PreferencesStore.self) private var preferences
    @Environment(\.colorScheme) private var systemColorScheme
    @AppStorage(Appearance.storageKey, store: Appearance.defaults) private var appearanceRaw = Appearance.system.rawValue

    private var appearance: Appearance {
        Appearance(rawValue: appearanceRaw) ?? .system
    }

    private var theme: AturiTheme {
        AturiTheme(scheme: preferences.prefs.colorScheme, isDark: appearance.isDark(system: systemColorScheme))
    }

    func body(content: Content) -> some View {
        let theme = theme
        return content
            .environment(\.aturiTheme, theme)
            .font(AturiFont.body)
            /* Tint colours text (toolbar buttons, bare text buttons), so it
               is the web's link colour, `--text-accent`; `--accent-moss` is
               a fill colour, too faint to read as text in the dark themes.
               Switches keep the moss track the web gives them. */
            .tint(theme.textAccent)
            .toggleStyle(AturiSwitchToggleStyle())
            .preferredColorScheme(appearance.preferredColorScheme)
            .background(theme.bgPrimary.ignoresSafeArea())
    }
}

extension View {
    /// Apply once, on the root view, inside the `PreferencesStore` environment.
    func themedRoot() -> some View {
        modifier(ThemedRoot())
    }
}

/// The web's switch: a moss track. Set once on the root so every `Toggle`
/// keeps it while the app tint is the text accent; a toggle that asks for
/// another style still gets it.
struct AturiSwitchToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        AturiSwitch(configuration: configuration)
    }
}

private struct AturiSwitch: View {
    let configuration: ToggleStyleConfiguration

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        Toggle(configuration)
            .toggleStyle(.switch)
            .tint(theme.accent)
    }
}

/// The web's motion tokens (`--dur-*` and `--ease-soft` in globals.css,
/// `src/lib/motion.ts`): a press, a quick state change, a panel, an
/// arrival. `animation(_:reduceMotion:)` gives nil under Reduce Motion,
/// which is where the web's reduced-motion flag, seeded from the same OS
/// setting, stops every animation.
enum AturiMotion {
    static let press: Double = 0.12
    static let quick: Double = 0.18
    static let panel: Double = 0.24
    static let arrive: Double = 0.36

    /// `cubic-bezier(0.22, 1, 0.36, 1)`.
    static func soft(_ duration: Double) -> Animation {
        .timingCurve(0.22, 1, 0.36, 1, duration: duration)
    }

    static func animation(_ animation: Animation, reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : animation
    }
}
