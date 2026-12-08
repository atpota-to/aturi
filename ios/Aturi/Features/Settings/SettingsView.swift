import SwiftUI
import AturiCore

/// The settings screens, in the order the root lists them. Pushed by value
/// on the Settings tab's stack, so another screen can send someone to a
/// page with `router.settingsPath.append(SettingsPage.waypoints)`.
enum SettingsPage: String, CaseIterable, Identifiable, Hashable {
    case general
    case sections
    case waypoints
    case redirects
    case clients
    case custom
    case account
    case safari
    case about

    var id: String { rawValue }

    var title: String {
        switch self {
        case .general: return "General"
        case .sections: return "Sections"
        case .waypoints: return "Waypoint groups"
        case .redirects: return "Redirects"
        case .clients: return "Clients"
        case .custom: return "Custom waypoints"
        case .account: return "Account"
        case .safari: return "Safari extension"
        case .about: return "About"
        }
    }

    var detail: String {
        switch self {
        case .general: return "Theme, picker layout, pinned lexicons"
        case .sections: return "What explorer pages show"
        case .waypoints: return "Which clients the picker shows"
        case .redirects: return "Open links in a preferred client"
        case .clients: return "Tell other apps your clients"
        case .custom: return "Your own URL templates"
        /* The root shows the signed-in handle in its place
           (`SettingsView.accountRow`). */
        case .account: return "Sign in to sync your settings"
        case .safari: return "Turn on Aturi in Safari"
        case .about: return "Version, licence, privacy"
        }
    }

    var systemImage: String {
        switch self {
        case .general: return "paintpalette"
        case .sections: return "rectangle.split.3x1"
        case .waypoints: return "square.grid.2x2"
        case .redirects: return "arrow.triangle.turn.up.right.diamond"
        case .clients: return "megaphone"
        case .custom: return "link.badge.plus"
        case .account: return "person.crop.circle"
        case .safari: return "safari"
        case .about: return "info.circle"
        }
    }
}

/// The Settings tab's root: port of `SettingsShell.tsx` with the tab strip
/// turned into a list of pages, the Account page first. Anyone can change
/// every preference; the Account row says whether they sync.
struct SettingsView: View {
    @Environment(AppRouter.self) private var router
    @Environment(\.sessionStore) private var sessionStore
    @Environment(\.aturiTheme) private var theme

    /// Id of the row the router's scroll-to-top lands on.
    private static let accountID = "settings-account"

    var body: some View {
        ScrollViewReader { proxy in
            list
                .onChange(of: router.scrollToTopRequest[.settings, default: 0]) { _, _ in
                    withAnimation(.easeOut(duration: 0.2)) {
                        proxy.scrollTo(Self.accountID, anchor: .top)
                    }
                }
        }
        .navigationTitle("Settings")
        .navigationDestination(for: SettingsPage.self) { page in
            SettingsPageDestination(page: page)
        }
    }

    private var list: some View {
        List {
            /* Account first, as in the system Settings app: who is signed
               in, or the way to sign in so preferences sync. */
            SettingsSection {
                accountRow
                    .id(Self.accountID)
            }

            SettingsSection("Preferences") {
                pageLink(.general)
                pageLink(.sections)
                pageLink(.waypoints)
                pageLink(.redirects)
                pageLink(.clients)
                pageLink(.custom)
            }

            SettingsSection {
                pageLink(.safari)
                pageLink(.about)
            }
        }
        .settingsList()
    }

    private var accountRow: some View {
        let detail: String
        if let session = sessionStore.state.session {
            detail = session.handle.map { "Signed in as @\($0)" } ?? "Signed in"
        } else {
            detail = SettingsPage.account.detail
        }
        return NavigationLink(value: SettingsPage.account) {
            SettingsRowLabel(SettingsPage.account.title, detail: detail, systemImage: SettingsPage.account.systemImage)
        }
    }

    private func pageLink(_ page: SettingsPage) -> some View {
        NavigationLink(value: page) {
            SettingsRowLabel(page.title, detail: page.detail, systemImage: page.systemImage)
        }
    }
}

/// The one place a `SettingsPage` becomes a screen.
struct SettingsPageDestination: View {
    let page: SettingsPage

    var body: some View {
        switch page {
        case .general:
            GeneralSettingsView()
        case .sections:
            SectionsSettingsView()
        case .waypoints:
            WaypointGroupsView()
        case .redirects:
            RedirectsSettingsView()
        case .clients:
            ClientsSettingsView()
        case .custom:
            CustomWaypointsView()
        case .account:
            AccountSettingsView()
        case .safari:
            SafariExtensionSettingsView()
        case .about:
            AboutView()
        }
    }
}
