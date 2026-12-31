import SwiftUI
import UIKit
import AturiCore

/// The universal-link page (`/profile/{handle}` and
/// `/profile/{handle}/{collection}/{rkey}` on the web): the preview card
/// for whatever the link names and the waypoint picker beneath it. Reads
/// the preferences store here and hands it to the screen, since a `@State`
/// model cannot be built from the environment.
struct PreviewView: View {
    let components: AtUriComponents

    @Environment(PreferencesStore.self) private var preferences

    init(components: AtUriComponents) {
        self.components = components
    }

    var body: some View {
        PreviewScreen(components: components, preferences: preferences)
    }
}

/// The page proper. The router pushes the same route for a pasted link, a
/// tapped card and an incoming universal link; only the last may open a
/// favourite client on its own, so the origin is settled on first
/// appearance from the note `LinkNavigation` leaves behind in-app pushes.
private struct PreviewScreen: View {
    let components: AtUriComponents

    @State private var model: LinkResolverModel
    /// Settled once, on first appearance.
    @State private var openedFromLink = false
    /// The incoming link carried `?stay=1`: show the picker, never count down.
    @State private var stayRequested = false
    @State private var originDecided = false
    /// The countdown runs at most once per page, however often the link
    /// re-resolves (pull to refresh sets `link` again).
    @State private var autoRedirectOffered = false
    /* Where the picker is, for the bar along the bottom edge (see
       `bottomBar`). The page's height is measured outside the bottom inset
       and the picker from the scroll view's top, so neither moves when the
       inset's content changes height. The page's bottom runs under the tab
       bar and the remember bar, so a picker hidden behind them would count
       as on screen and the hint would never show; both are taken off.
       Until measured, the picker counts as on screen, so the scroll hint
       cannot flash on a page that has no need of it, as the web's starts. */
    @State private var pageHeight: CGFloat = .infinity
    /// What the tab bar and home indicator cover at the page's bottom.
    @State private var coveredBottom: CGFloat = 0
    /* The remember bar's height, as last measured. It only grows: a
       smaller reading while the bar animates in would lower the line the
       picker is judged by, and the bar and the hint could trade places
       back and forth. It starts at about the bar's height, for the test
       before the bar has ever been on screen. */
    @State private var rememberBarHeight: CGFloat = 64
    @State private var pickerOnScreen = true
    @State private var scrolledPastHint = false
    /// The menu's checkmark after a copy, put back after a moment.
    @State private var copied = false
    @State private var copyResetTask: Task<Void, Never>?

    @Environment(AppRouter.self) private var router: AppRouter?
    @Environment(\.aturiTheme) private var theme
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The scroll view's coordinate space, which the picker and the
    /// content measure themselves in.
    private static let scrollSpaceName = "preview-scroll"
    private static let scrollSpace = CoordinateSpace.named(PreviewScreen.scrollSpaceName)
    /// The picker's scroll target, for the hint's tap.
    private static let pickerAnchor = "waypoint-picker"
    /// How far the page scrolls before the hint is put away, the web's
    /// `window.scrollY > 150`.
    private static let hintScrollDistance: CGFloat = 150

    init(components: AtUriComponents, preferences: PreferencesStore) {
        self.components = components
        _model = State(initialValue: LinkResolverModel(preferences: preferences))
    }

    /* The model is fed the `at://` spelling rather than the aturi.to link:
       `extractAtUriComponents` reads any collection through it, while the
       `/profile/` form only names posts and lists. */
    private var input: String {
        if let collection = components.collection, let rkey = components.rkey,
           !collection.isEmpty, !rkey.isEmpty {
            return "at://\(components.identifier)/\(collection)/\(rkey)"
        }
        return "at://\(components.identifier)"
    }

    private var shareURL: URL? {
        model.link.flatMap { URL(string: $0.aturiLink) }
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    preview
                    picker
                        .id(Self.pickerAnchor)
                        .background { pickerPositionReader }
                }
                /* The card and the picker each swap a placeholder for
                   content, the picker as soon as the identity resolves. */
                .loadingTransition(model.state.phase)
                .loadingTransition(model.link != nil)
                .background { scrollDistanceReader }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .coordinateSpace(name: Self.scrollSpaceName)
            .safeAreaInset(edge: .bottom) { bottomBar(proxy) }
            .background { pageHeightReader }
        }
        .background(theme.bgPrimary)
        .navigationTitle(model.link?.displayName ?? "Preview")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbarContent }
        /* Any sign of life means the visitor is reading this page, not
           waiting to be sent elsewhere: a scroll or a tap anywhere stops the
           countdown, and the control underneath still gets its tap. */
        .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { _ in cancelCountdown() })
        .simultaneousGesture(TapGesture().onEnded { cancelCountdown() })
        .refreshable {
            await model.resolve(input)
        }
        .task(id: components) {
            /* Coming back after a push (a tapped card) must not restart a
               resolution that already settled; only a new input, or one that
               never started, warrants a load. */
            if model.input != input || model.state.isIdle {
                await model.resolve(input)
            }
        }
        .onAppear(perform: decideOrigin)
        .onChange(of: model.link) { _, link in
            guard let link else { return }
            RecentLinksStore.shared.record(input: link.aturiLink, label: link.displayName, detail: link.collection)
            if openedFromLink, !stayRequested, !autoRedirectOffered {
                autoRedirectOffered = true
                model.armAutoRedirect()
            }
        }
        .onChange(of: model.autoRedirectFired) { _, fired in
            guard fired != nil, let target = model.consumeAutoRedirect(), let url = URL(string: target.url) else { return }
            openURL(url)
        }
        .onDisappear {
            model.cancelAutoRedirect()
        }
    }

    // MARK: Preview card

    @ViewBuilder
    private var preview: some View {
        switch model.state {
        case .idle, .loading:
            previewSkeleton
        case .failed(let message):
            ErrorPanel(message: message) {
                model.reload()
            }
        case .loaded(let loaded):
            switch loaded {
            case .post(let post, let parent):
                PostCardView(post: post, parent: parent)
            case .profile(let profile, _):
                ProfileCardView(profile: profile)
            case .record(let record, let identity):
                GenericRecordCardView(record: record, identity: identity)
            case .notFound:
                notFoundPanel
            case .unavailable(let message):
                EmptyState(title: "No preview", detail: message, systemImage: "eye.slash")
            }
        }
    }

    /// The card the link will get, known from its shape before anything
    /// loads. A post the AppView has lost falls back to the record card.
    @ViewBuilder
    private var previewSkeleton: some View {
        switch parseURI(handle: components.identifier, collection: components.collection, rkey: components.rkey).type {
        case .profile:
            ProfilePreviewSkeleton()
        case .post:
            PostPreviewSkeleton()
        case .list, .record, .unknown:
            RecordPreviewSkeleton()
        }
    }

    /// The web's 404: the handle definitively does not resolve. No picker.
    private var notFoundPanel: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Could not resolve", systemImage: "questionmark.circle")
                .aturiLabel()
                .foregroundStyle(theme.textAccent)
            Text("That handle did not resolve.")
                .font(AturiFont.title)
                .tracking(AturiFont.titleTracking)
                .foregroundStyle(theme.textPrimary)
            Text("No account found for \u{201C}\(components.identifier)\u{201D}. Check the spelling, or try a DID or an at:// URI.")
                .font(AturiFont.footnote)
                .foregroundStyle(theme.textSecondary)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Button("Try another link") {
                    dismiss()
                }
                .buttonStyle(.aturiSecondary)
                if router != nil {
                    Button("Search in Explore") {
                        router?.popToRoot(.explore)
                        router?.select(.explore)
                    }
                    .buttonStyle(.aturiSecondary)
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
    }

    // MARK: Picker

    /* The identity resolves before the preview arrives, so the picker
       renders under the card's skeleton; a failed or not-found resolution
       has no identity and therefore no picker, as on the web. */
    @ViewBuilder
    private var picker: some View {
        if let link = model.link {
            WaypointPickerView(
                type: link.type,
                handle: link.handle,
                collection: link.collection,
                rkey: link.rkey,
                did: link.did,
                displayName: link.displayName,
                repoCollections: model.repoCollections,
                openedFromLink: openedFromLink
            )
        } else if model.state.isIdle || model.state.isLoading {
            PickerSkeleton()
        }
    }

    // MARK: Toolbar

    @ToolbarContentBuilder
    private var toolbarContent: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            HStack(spacing: 4) {
                if let shareURL {
                    ShareLink(item: shareURL) {
                        Image(systemName: "square.and.arrow.up")
                    }
                    .accessibilityLabel("Share link")
                }
                Menu {
                    menuItems
                } label: {
                    Image(systemName: copied ? "checkmark.circle" : "ellipsis.circle")
                        .contentTransition(.symbolEffect(.replace))
                }
                .sensoryFeedback(.success, trigger: copied) { _, now in now }
                .accessibilityLabel(copied ? "Copied" : "More actions")
                .disabled(model.link == nil)
            }
        }
    }

    @ViewBuilder
    private var menuItems: some View {
        if let link = model.link {
            Button {
                copy(link.aturiLink)
            } label: {
                Label("Copy link", systemImage: "doc.on.doc")
            }
            Button {
                copy(link.atUri)
            } label: {
                Label("Copy AT URI", systemImage: "doc.on.doc")
            }
            if let route = Route(atUri: link.atUri) {
                Button {
                    LinkNavigation.open(route, router: router, openURL: openURL)
                } label: {
                    Label("Open in Explorer", systemImage: "binoculars")
                }
            }
            if let url = URL(string: link.aturiLink) {
                Button {
                    openURL(url)
                } label: {
                    Label("Open on aturi.to", systemImage: "safari")
                }
            }
        }
    }

    /* A copy from the menu otherwise leaves no trace: the menu closes and
       nothing on the page changes. The menu's own icon turns into a
       checkmark for a moment instead, with a tap of haptics and a spoken
       "Copied" for VoiceOver. A second copy restarts the moment. */
    private func copy(_ value: String) {
        UIPasteboard.general.string = value
        withAnimation(.easeInOut(duration: 0.15)) {
            copied = true
        }
        UIAccessibility.post(notification: .announcement, argument: "Copied")
        copyResetTask?.cancel()
        copyResetTask = Task {
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: 0.15)) {
                copied = false
            }
        }
    }

    // MARK: Bottom edge

    /* The bottom edge holds one bar at a time. The countdown wins while it
       runs. Otherwise the remember bar stands there once the picker's top
       shows above the tab bar and the remember bar itself, as the web's
       sticks once the picker reaches the viewport, and until then the
       scroll hint does, put away after a short scroll; on the web the two
       share that spot too. */
    @ViewBuilder
    private func bottomBar(_ proxy: ScrollViewProxy) -> some View {
        if model.isAutoRedirectArmed, let name = model.autoRedirectTargetName {
            AutoRedirectCountdownBar(name: name, duration: LinkResolverModel.autoRedirectDelay, cancel: cancelCountdown)
        } else if model.link != nil {
            if pickerOnScreen {
                WaypointRememberBar()
                    .background {
                        GeometryReader { geometry in
                            Color.clear
                                .onChange(of: geometry.size.height, initial: true) { _, height in
                                    rememberBarHeight = max(rememberBarHeight, height)
                                }
                        }
                    }
            } else if !scrolledPastHint {
                PickerScrollHint {
                    scrollToPicker(proxy)
                }
            }
        }
    }

    private func scrollToPicker(_ proxy: ScrollViewProxy) {
        withAnimation(AturiMotion.animation(AturiMotion.soft(AturiMotion.arrive), reduceMotion: reduceMotion)) {
            proxy.scrollTo(Self.pickerAnchor, anchor: .top)
        }
    }

    /// Whether the picker's top edge has come up past what covers the
    /// page's bottom (the tab bar, the home indicator and the remember
    /// bar), measured from the scroll view's top.
    private var pickerPositionReader: some View {
        GeometryReader { geometry in
            let onScreen = geometry.frame(in: Self.scrollSpace).minY < pageHeight - coveredBottom - rememberBarHeight
            Color.clear
                .onChange(of: onScreen, initial: true) { _, value in
                    pickerOnScreen = value
                }
        }
    }

    /// Whether the content has scrolled far enough to put the hint away.
    private var scrollDistanceReader: some View {
        GeometryReader { geometry in
            let scrolled = geometry.frame(in: Self.scrollSpace).minY < -Self.hintScrollDistance
            Color.clear
                .onChange(of: scrolled, initial: true) { _, value in
                    scrolledPastHint = value
                }
        }
    }

    /// The page's height, bottom inset included, and how much of its
    /// bottom the tab bar and home indicator cover.
    private var pageHeightReader: some View {
        GeometryReader { geometry in
            Color.clear
                .onChange(of: geometry.size.height, initial: true) { _, height in
                    pageHeight = height
                }
                .onChange(of: geometry.safeAreaInsets.bottom, initial: true) { _, bottom in
                    coveredBottom = bottom
                }
        }
    }

    // MARK: Auto-redirect

    private func cancelCountdown() {
        guard model.isAutoRedirectArmed else { return }
        model.cancelAutoRedirect()
    }

    /* Only a preview the router noted as incoming, and that nothing in the
       app noted as its own push, was opened from outside. Both notes are
       consumed here, so neither outlives this page. */
    private func decideOrigin() {
        guard !originDecided else { return }
        originDecided = true
        let pushedInApp = LinkNavigation.consumeInAppPreview(components)
        let incoming = LinkNavigation.consumeIncomingPreview(components)
        stayRequested = LinkNavigation.consumeStay(components)
        openedFromLink = incoming && !pushedInApp
    }
}

/// The bar pinned to the bottom while the auto-redirect countdown runs:
/// what is about to open, a way to stay, and a draining line so the wait
/// is legible. Pinned rather than placed in the picker so it is on screen
/// however tall the preview card above turns out to be.
private struct AutoRedirectCountdownBar: View {
    let name: String
    let duration: TimeInterval
    let cancel: () -> Void

    @Environment(\.aturiTheme) private var theme
    @Environment(\.displayScale) private var displayScale
    @State private var remaining: CGFloat = 1

    var body: some View {
        VStack(spacing: 0) {
            GeometryReader { proxy in
                Rectangle()
                    .fill(theme.accent)
                    .frame(width: proxy.size.width * remaining)
            }
            .frame(height: 3)
            .accessibilityHidden(true)
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Opening in \(name)")
                        .font(AturiFont.sans(.body, weight: .medium))
                        .foregroundStyle(theme.textPrimary)
                    Text("Tap anywhere to stay.")
                        .font(AturiFont.caption)
                        .foregroundStyle(theme.textSecondary)
                }
                Spacer(minLength: 0)
                Button("Stay here", action: cancel)
                    .buttonStyle(.aturiSecondary)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .background(theme.bgElevated)
        .overlay(alignment: .top) {
            Rectangle()
                .fill(theme.borderSubtle)
                .frame(height: AturiTheme.hairline(displayScale: displayScale))
        }
        .onAppear {
            withAnimation(.linear(duration: duration)) {
                remaining = 0
            }
        }
    }
}

/// The web's "Scroll to choose an app" pill (`ScrollIndicator.tsx`): there
/// while a tall preview keeps the picker below the fold, and a tap scrolls
/// to the picker. Floats on a clear strip, so the page shows around it.
private struct PickerScrollHint: View {
    let action: () -> Void

    @Environment(\.aturiTheme) private var theme
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: "chevron.down")
                Text("Scroll to choose an app")
            }
            .font(AturiFont.sans(.caption, weight: .semibold))
            .foregroundStyle(theme.textSecondary)
            .padding(.leading, 10)
            .padding(.trailing, 14)
            .frame(minHeight: 32)
            .background(theme.bgSecondary, in: Capsule())
            .overlay(Capsule().strokeBorder(theme.borderMedium, lineWidth: AturiTheme.hairline(displayScale: displayScale)))
            .shadow(color: Color.black.opacity(0.12), radius: 8, y: 2)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
        .padding(.bottom, 12)
    }
}

// MARK: Placeholders

/* Each laid out like the card it stands in for: the same padding, row
   heights and fonts, so the page keeps its shape when the content lands.
   Change one with the other. */

/// `ProfileCardView`: the banner, the avatar rising into it, names, a
/// short bio, the counts and the explorer link.
private struct ProfilePreviewSkeleton: View {
    @Environment(\.aturiTheme) private var theme

    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                SkeletonBar(height: 120, cornerRadius: 0)
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 8) {
                        SkeletonCircle(size: 88)
                            .overlay(Circle().strokeBorder(theme.bgSecondary, lineWidth: 3))
                            .offset(y: -40)
                            .padding(.bottom, -40)
                        SkeletonLine(AturiFont.title, width: 160)
                        SkeletonLine(AturiFont.monoSmall, width: 130)
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        SkeletonLine(AturiFont.body)
                        SkeletonLine(AturiFont.body, width: 190)
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 16) {
                            SkeletonLine(AturiFont.footnote, width: 96)
                            SkeletonLine(AturiFont.footnote, width: 86)
                            SkeletonLine(AturiFont.footnote, width: 70)
                        }
                        SkeletonLine(AturiFont.footnote, width: 110)
                    }
                    Divider()
                    SkeletonLine(AturiFont.sans(.subheadline, weight: .semibold), width: 180)
                }
                .padding(16)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipShape(RoundedRectangle(cornerRadius: AturiTheme.cardRadius, style: .continuous))
        }
    }
}

/// `PostCardView`'s main card: author row, a few lines of text, the
/// counts and the explorer link. A reply's parent is left out; most posts
/// have none.
private struct PostPreviewSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    SkeletonCircle(size: 48)
                    VStack(alignment: .leading, spacing: 2) {
                        SkeletonLine(AturiFont.sans(.body, weight: .semibold), width: 140)
                        SkeletonLine(AturiFont.monoSmall, width: 120)
                    }
                }
                VStack(alignment: .leading, spacing: 0) {
                    SkeletonLine(AturiFont.body)
                    SkeletonLine(AturiFont.body)
                    SkeletonLine(AturiFont.body, width: 170)
                }
                Divider()
                HStack(spacing: 18) {
                    ForEach(0..<4, id: \.self) { _ in
                        SkeletonLine(AturiFont.footnote, width: 34)
                    }
                    Spacer(minLength: 0)
                    SkeletonLine(AturiFont.caption, width: 44)
                }
                Divider()
                SkeletonLine(AturiFont.footnote, width: 210)
            }
        }
    }
}

/// `GenericRecordCardView`: the path and type badge, the title, the first
/// fields, the JSON disclosure, the two buttons and the CID row.
private struct RecordPreviewSkeleton: View {
    private static let fieldWidths: [CGFloat?] = [140, nil, 180]

    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 10) {
                    VStack(alignment: .leading, spacing: 0) {
                        SkeletonLine(AturiFont.monoSmall)
                        SkeletonLine(AturiFont.monoSmall, width: 120)
                    }
                    HStack(spacing: 10) {
                        BlockSkeleton(font: AturiFont.sans(.caption, weight: .semibold), width: 72, verticalPadding: 4, cornerRadius: nil)
                        SkeletonLine(AturiFont.footnote, width: 80)
                    }
                }
                .padding(16)
                Divider()
                VStack(alignment: .leading, spacing: 14) {
                    SkeletonLine(AturiFont.title, width: 180)
                    VStack(spacing: 0) {
                        ForEach(Self.fieldWidths.indices, id: \.self) { index in
                            if index > 0 {
                                Divider()
                            }
                            fieldRow(valueWidth: Self.fieldWidths[index])
                        }
                    }
                    SkeletonLine(AturiFont.sans(.footnote, weight: .medium), width: 90)
                    HStack(spacing: 10) {
                        BlockSkeleton(font: AturiFont.sans(.body, weight: .medium), width: 124, verticalPadding: 10, cornerRadius: AturiTheme.controlRadius)
                        BlockSkeleton(font: AturiFont.sans(.body, weight: .medium), width: 168, verticalPadding: 10, cornerRadius: AturiTheme.controlRadius)
                    }
                }
                .padding(16)
                Divider()
                /* `CopyRow` for the CID: the label over a mono value, clear
                   of the copy button. */
                VStack(alignment: .leading, spacing: 4) {
                    SkeletonLine(AturiFont.label, width: 28)
                    SkeletonLine(AturiFont.monoSmall, width: 220)
                }
                .padding(.vertical, 6)
                .padding(.horizontal, 16)
            }
        }
    }

    /// `RecordFieldRow`: the key over its value.
    private func fieldRow(valueWidth: CGFloat?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SkeletonLine(AturiFont.monoFont(.caption, weight: .semibold), width: 56)
            SkeletonLine(AturiFont.body, width: valueWidth)
        }
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// `WaypointPickerView` before the identity resolves: the heading, the
/// first recommended row, the layout bar and a group of compact rows, the
/// default layout.
private struct PickerSkeleton: View {
    private static let nameWidths: [CGFloat] = [90, 120, 70, 100]

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 0) {
                SkeletonLine(AturiFont.display)
                SkeletonLine(AturiFont.display, width: 150)
            }
            .skeletonPulse()
            SkeletonBar(height: 56, cornerRadius: AturiTheme.cardRadius)
                .skeletonPulse()
            HStack(spacing: 12) {
                SkeletonLine(AturiFont.label, width: 50)
                Spacer(minLength: 0)
                SkeletonBar(width: 200, height: 32, cornerRadius: AturiTheme.controlRadius)
            }
            .skeletonPulse()
            VStack(alignment: .leading, spacing: 0) {
                /* Where the group's drawer tab stands. */
                SkeletonLine(AturiFont.sans(.footnote, weight: .bold), width: 80)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 4)
                    .padding(.horizontal, AturiTheme.cardRadius)
                    .skeletonPulse()
                SkeletonCard(padding: 0) {
                    VStack(spacing: 0) {
                        ForEach(Self.nameWidths.indices, id: \.self) { index in
                            if index > 0 {
                                Divider()
                            }
                            denseRow(nameWidth: Self.nameWidths[index])
                        }
                    }
                }
            }
        }
    }

    /// `PickerDenseRow`: mark, name and host, with room for the copy
    /// button.
    private func denseRow(nameWidth: CGFloat) -> some View {
        HStack(spacing: 4) {
            HStack(spacing: 10) {
                SkeletonCircle(size: 18, cornerRadius: 4)
                SkeletonLine(AturiFont.body, width: nameWidth)
                Spacer(minLength: 8)
                SkeletonLine(AturiFont.monoSmall, width: 80)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            Color.clear
                .frame(width: 36, height: 36)
                .padding(.trailing, 6)
        }
    }
}

/// A chip or button that has not arrived: one line of `font` plus the
/// control's padding, so it follows Dynamic Type like the real one.
/// `cornerRadius` nil draws a capsule.
private struct BlockSkeleton: View {
    let font: Font
    let width: CGFloat
    let verticalPadding: CGFloat
    let cornerRadius: CGFloat?

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        Text(verbatim: "Ag")
            .font(font)
            .hidden()
            .padding(.vertical, verticalPadding)
            .frame(width: width)
            .background {
                if let cornerRadius {
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .fill(theme.skeletonFill)
                } else {
                    Capsule()
                        .fill(theme.skeletonFill)
                }
            }
            .accessibilityHidden(true)
    }
}
