import SwiftUI
import AturiCore

/// The Profile tab: the signed-in account's own repo page, the same
/// `RepoView` Explore pushes for any account, so your records are one tap
/// away. Signed out, it explains what the tab is for and offers sign-in.
/// The Account page (scopes, sync, sign-out) stays in Settings.
struct ProfileTabView: View {
    @Environment(\.sessionStore) private var sessionStore

    var body: some View {
        if let did = sessionStore.state.session?.did {
            /* Keyed on the DID so signing in as someone else builds a new
               page instead of reusing the last account's model. */
            RepoView(repo: did)
                .id(did)
        } else {
            ProfileSignedOutView()
        }
    }
}

private struct ProfileSignedOutView: View {
    @Environment(\.aturiTheme) private var theme
    @State private var showSignIn = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Image(systemName: "person.crop.circle")
                    .font(.system(size: 44, weight: .light))
                    .foregroundStyle(theme.textAccent)
                    .accessibilityHidden(true)
                Text("Your repo, one tap away")
                    .font(AturiFont.title)
                    .tracking(AturiFont.titleTracking)
                    .foregroundStyle(theme.textPrimary)
                Text("Sign in and this tab shows your own account: its collections, records, identity and backlinks. Your settings sync to your PDS too.")
                    .font(AturiFont.body)
                    .foregroundStyle(theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Sign in") {
                    showSignIn = true
                }
                .buttonStyle(.aturiPrimary)
                .padding(.top, 4)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(theme.bgPrimary)
        .navigationTitle("Profile")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showSignIn) {
            SignInSheet()
        }
    }
}
