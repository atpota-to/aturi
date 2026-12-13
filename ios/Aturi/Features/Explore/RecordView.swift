import SwiftUI
import Observation
import AturiCore

/// The record page (`/explore/{repo}/{collection}/{rkey}`). Reads the
/// stores here and hands them to the screen's initializer, since a
/// `@State` model cannot be built from the environment.
struct RecordView: View {
    let repo: String
    let collection: String
    let rkey: String

    @Environment(PreferencesStore.self) private var preferences
    @Environment(\.sessionStore) private var session

    init(repo: String, collection: String, rkey: String) {
        self.repo = repo
        self.collection = collection
        self.rkey = rkey
    }

    var body: some View {
        RecordScreen(
            repo: repo,
            collection: collection,
            rkey: rkey,
            preferences: preferences,
            sessionState: session.state,
            writeAccess: session.writeAccess
        )
    }
}

/// Port of `RecordExplorer.tsx` with `RichRecordCard.tsx`,
/// `EngagementSidecar.tsx`, `LexiconUsageCard.tsx` and the record-page
/// half of `BacklinksTab.tsx`: the sections in the visitor's saved order,
/// each data view with its switch, and the error layout for a record that
/// would not load.
private struct RecordScreen: View {
    let sessionState: SessionState
    let writeAccess: Bool

    @State private var model: RecordModel
    @State private var showsEditor = false
    @State private var showsSignIn = false
    /// Set by the editor once the PDS confirmed the delete; the pop waits
    /// for the sheet to finish dismissing so the two do not race.
    @State private var wasDeleted = false
    /// The Video button's download, on a post that holds a video.
    @State private var videoDownloads = VideoFileDownloads()

    @Environment(AppRouter.self) private var router
    @Environment(\.openURL) private var openURL
    @Environment(\.aturiTheme) private var theme
    /// Pops this record off its stack once the owner deletes it.
    @Environment(\.dismiss) private var popRecord

    init(
        repo: String,
        collection: String,
        rkey: String,
        preferences: PreferencesStore,
        sessionState: SessionState,
        writeAccess: Bool
    ) {
        self.sessionState = sessionState
        self.writeAccess = writeAccess
        _model = State(initialValue: RecordModel(
            repo: repo,
            collection: collection,
            rkey: rkey,
            preferences: preferences,
            session: sessionState
        ))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ExploreBreadcrumb(
                    identity: model.identityBundle,
                    repo: model.repo,
                    collection: model.collection,
                    rkey: model.decodedRkey
                )
                switch model.identity {
                case .idle, .loading:
                    pageSkeleton
                case .failed(let message):
                    ExploreNotFoundPanel(
                        eyebrow: RecordModel.identityFailureEyebrow,
                        headline: RecordModel.identityFailureHeadline,
                        message: model.identityFailureBody ?? message,
                        details: message,
                        query: model.repo
                    ) {
                        model.reload()
                    }
                case .loaded:
                    recordBody
                }
            }
            .padding(16)
            /* Two loads in a row, identity then record, each swapping a
               placeholder for content. */
            .loadingTransition(model.identity.phase)
            .loadingTransition(model.record.phase)
        }
        .background(theme.bgPrimary)
        .navigationTitle(model.decodedRkey)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                /* Icons only: the two share one Liquid Glass capsule, and
                   Apple's guide asks for text or icons, not both, within a
                   shared background. The label is still read by VoiceOver. */
                if showsEditButton {
                    Button {
                        showsEditor = true
                    } label: {
                        Label("Edit", systemImage: "pencil")
                    }
                }
                if let url = shareURL {
                    ShareLink(item: url) {
                        Image(systemName: "square.and.arrow.up")
                    }
                    .accessibilityLabel("Share")
                }
            }
        }
        .task {
            if model.identity.isIdle {
                model.load()
            }
        }
        .refreshable {
            await model.loadAndWait()
        }
        .onChange(of: sessionState) { _, next in
            model.session = next
        }
        .sheet(isPresented: $showsEditor) {
            if let record = model.recordValue {
                RecordEditorSheet(
                    record: record,
                    onSaved: { _ in
                        model.reload()
                    },
                    onDeleted: {
                        wasDeleted = true
                    }
                )
            }
        }
        .onChange(of: showsEditor) { _, presented in
            /* The record is gone from the PDS; the page under the sheet
               would only reload into a not-found panel, so leave it for
               the collection. */
            if !presented, wasDeleted {
                popRecord()
            }
        }
        /* The web's `SignInPanel` sits inline, prefilled with the repo's
           handle; the sheet is the same two-step flow with the same
           prefill. */
        .sheet(isPresented: $showsSignIn) {
            SignInSheet(defaultInput: model.signInDefaultInput)
        }
    }

    /// Only the repo's owner, holding a write scope, sees the affordance.
    private var showsEditButton: Bool {
        writeAccess && model.canEdit && model.recordValue != nil
    }

    private var shareURL: URL? {
        model.copyRow.flatMap { URL(string: $0.universalLink) }
    }

    @ViewBuilder
    private var recordBody: some View {
        switch model.record {
        case .idle, .loading:
            pageSkeleton
        case .failed(let message):
            if let failure = model.failure {
                RecordFailurePanel(failure: failure) {
                    model.reload()
                }
            } else {
                ErrorPanel(message: message) {
                    model.reload()
                }
            }
            BacklinksSection(model: model.backlinks, showsSummary: true)
            copyRowSection
            editChip
            if model.showsSignInPrompt {
                signInPrompt
            }
        case .loaded(let record):
            /* The web's record page has no account card, so the author's
               label and visibility checks head its side column
               (`AuthorChecks`, e56c568). In one column the web orders it
               with the rich preview, ahead of the record's data
               (`SLOT_ORDER`), so it follows the preview here, or leads
               when the record has none. */
            let sections = model.sections
            if !sections.contains(where: { $0.id == "richPreview" }) {
                authorCard
            }
            ForEach(sections) { section in
                sectionView(section, record: record)
                if section.id == "richPreview" {
                    authorCard
                }
            }
            /* No "Open this record in" row: the web dropped it (6fa671a),
               since picking an app is the universal link page's job, and
               the copy card links there. */
            editChip
        }
    }

    /// The same placeholder while the identity resolves and while the
    /// record loads, so the second wait does not redraw the first.
    private var pageSkeleton: some View {
        RecordPageSkeleton(richCard: richCardSkeletonKind)
    }

    /// The rich card the record will get, known from its collection
    /// before anything loads. Margin cards come with the record itself.
    private var richCardSkeletonKind: RichCardSkeletonKind? {
        if model.isPost { return .post }
        if model.isProfileRecord { return .profile }
        return nil
    }

    @ViewBuilder
    private var authorCard: some View {
        if let identity = model.identityBundle {
            AccountChecksAuthorCard(identity: identity)
                .id(identity.did)
        }
    }

    @ViewBuilder
    private func sectionView(_ section: RecordSection, record: AtRecord) -> some View {
        switch section.id {
        case "richPreview":
            VStack(alignment: .leading, spacing: 8) {
                if !section.hidden {
                    richCard
                }
                videoButton
                if let label = section.toggleLabel {
                    ExploreTextSwitch(label) {
                        model.toggleRichPreview()
                    }
                }
            }
            .loadingTransition(model.isRichCardLoading)
        case "structuredJson":
            VStack(alignment: .leading, spacing: 8) {
                if !section.hidden {
                    JSONTreeView(value: record.value)
                        .padding(12)
                        .cardBackground()
                }
                if let label = section.toggleLabel {
                    ExploreTextSwitch(label) {
                        model.toggleStructuredJSON()
                    }
                }
            }
        case "rawJson":
            VStack(alignment: .leading, spacing: 8) {
                if !section.hidden {
                    RecordRawJSONView(record: record)
                }
                if let label = section.toggleLabel {
                    ExploreTextSwitch(label) {
                        model.toggleRawJSON()
                    }
                }
            }
        case "engagement":
            engagementSection
        case "copyRow":
            copyRowSection
        case "lexiconUsage":
            lexiconUsageSection
        case "backlinks":
            BacklinksSection(model: model.backlinks, showsSummary: true)
        case "signIn":
            signInPrompt
        default:
            EmptyView()
        }
    }

    @ViewBuilder
    private var richCard: some View {
        if let card = model.richCard {
            switch card {
            case .post(let post, parent: let parent):
                /* Inside the explorer the card's own "view in the
                   explorer" footer would point at this very page. */
                PostCardView(post: post, parent: parent, showsExplorerLink: false)
            case .profile(let header):
                /* The card's universal link is the one route out to the
                   shareable profile page; the record's own universal link
                   opens it as a generic record. */
                RepoProfileCard(header: header) {
                    router.open(.preview(AtUriComponents(identifier: header.handle ?? header.profile.did)))
                }
            case .margin(let type, let record):
                if let identity = model.identityBundle {
                    MarginRecordCard(type: type, record: record, identity: identity)
                }
            }
        } else if model.isPost || model.isProfileRecord {
            if model.isRichCardLoading, let kind = richCardSkeletonKind {
                RichCardSkeleton(kind: kind)
            } else {
                /* No live post or profile in the AppView: no card, as on
                   the web. */
                EmptyView()
            }
        }
    }

    /// The video a post record holds, its own or as a quote's media.
    private var video: VideoDownload.PostVideo? {
        guard model.isPost, let record = model.recordValue else { return nil }
        return VideoDownload.videoOfPost(record.value)
    }

    /// The web's Video chip beside the record's title: saves the stored MP4
    /// from the author's PDS, then hands it to the share sheet. The video
    /// downloader, linked from the copy card, has the other formats.
    @ViewBuilder
    private var videoButton: some View {
        if let video, let identity = model.identityBundle {
            let url = VideoDownload.videoFileUrl(pds: identity.pds, did: identity.did, cid: video.cid)
            let state = videoDownloads.state("video")
            VStack(alignment: .leading, spacing: 6) {
                VideoFileButton(url: url, state: state, idleTitle: "Video") {
                    let author = identity.handle.flatMap { $0.isEmpty ? nil : $0 } ?? identity.did
                    let name = VideoDownload.fileStem(author: author, rkey: model.decodedRkey)
                        + "." + VideoDownload.extensionFor(video.mimeType, fallback: "mp4")
                    videoDownloads.start(id: "video", url: url, fileName: name, expected: video.size)
                }
                switch state {
                case .blocked:
                    Text(VideoFileDownloads.blockedNote)
                        .font(AturiFont.caption)
                        .foregroundStyle(theme.textSecondary)
                case .failed(let message):
                    Text(message)
                        .font(AturiFont.caption)
                        .foregroundStyle(theme.danger)
                default:
                    EmptyView()
                }
            }
        }
    }

    private var engagementSection: some View {
        Group {
            switch model.engagement {
            case .idle, .failed:
                EmptyView()
            case .loading:
                EngagementStripSkeleton()
            case .loaded(let stats):
                if !stats.isEmpty {
                    EngagementStrip(stats: stats)
                }
            }
        }
        .loadingTransition(model.engagement.phase)
    }

    private var lexiconUsageSection: some View {
        Group {
            switch model.lexiconUsage {
            case .idle, .failed:
                EmptyView()
            case .loading:
                LexiconUsageCardSkeleton()
            case .loaded(let summary):
                LexiconUsageCardView(summary: summary)
            }
        }
        .loadingTransition(model.lexiconUsage.phase)
    }

    @ViewBuilder
    private var copyRowSection: some View {
        if let row = model.copyRow {
            /* Two headings, as on the web (f333fa5): values to copy, then
               the ways out, so a link never reads as a copy button. */
            VStack(spacing: 0) {
                copyCardHeading("Copy")
                CopyRow(label: "AT URI", value: row.atUri)
                Divider()
                CopyRow(label: "DID", value: row.did)
                if let cid = model.recordValue?.cid, !cid.isEmpty {
                    Divider()
                    CopyRow(label: "CID", value: cid)
                }
                Divider()
                CopyRow(label: "PDS", value: row.pds)
                Divider()
                CopyRow(label: "Universal link", value: row.universalLink)
                if let json = row.recordJSON {
                    Divider()
                    CopyRow(label: "JSON", value: json)
                }
                Divider()
                copyCardHeading("Open")
                Button {
                    openUniversalLinkPage()
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "globe")
                            .font(AturiFont.footnote)
                            .foregroundStyle(theme.textTertiary)
                        Text(RecordModel.universalLinkPageLabel)
                            .font(AturiFont.footnote)
                            .foregroundStyle(theme.textAccent)
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right")
                            .font(AturiFont.caption2)
                            .foregroundStyle(theme.textTertiary)
                    }
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if let url = row.pdsRecordURL {
                    Divider()
                    OutboundLinkRow(
                        title: RecordModel.viewOnPdsLabel,
                        url: url.absoluteString,
                        detail: "Raw JSON"
                    )
                }
                /* Any tool with something to say about this kind of record
                   (Inspect post, Inspect feed, Check publishing), under
                   Open as on the web. */
                ForEach(ToolLinks.forRecord(collection: model.collection, atUri: row.atUri, rkey: model.decodedRkey)
                    + (video == nil ? [] : [ToolLinks.forVideo(atUri: row.atUri)])) { link in
                    Divider()
                    ToolLinkRow(link: link)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .cardBackground()
        }
    }

    private func copyCardHeading(_ title: String) -> some View {
        Text(title)
            .font(AturiFont.sans(.footnote, weight: .bold))
            .foregroundStyle(theme.textSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 10)
            .padding(.bottom, 2)
            .accessibilityAddTraits(.isHeader)
    }

    private var signInPrompt: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(RecordModel.signInPrompt)
                .font(AturiFont.footnote)
                .foregroundStyle(theme.textSecondary)
            Button("Sign in") {
                showsSignIn = true
            }
            .buttonStyle(.aturiSecondary)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
    }

    @ViewBuilder
    private var editChip: some View {
        if showsEditButton {
            Button {
                showsEditor = true
            } label: {
                Label(RecordModel.editLabel, systemImage: "square.and.pencil")
            }
            .buttonStyle(.aturiSecondary)
        }
    }

    private func openUniversalLinkPage() {
        let components = AtUriComponents(
            identifier: model.handleOrDid ?? model.repo,
            collection: model.collection,
            rkey: model.decodedRkey
        )
        router.open(.preview(components))
    }
}

/// The error layout's panel, port of `RecordErrorPanel`: the parsed
/// status and code become plain language, the raw message stays behind
/// the disclosure for anyone debugging.
private struct RecordFailurePanel: View {
    let failure: RecordFailure
    let retry: () -> Void

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(failure.eyebrow, systemImage: failure.isNotFound ? "magnifyingglass" : "exclamationmark.triangle")
                .aturiLabel()
                .foregroundStyle(theme.textAccent)
            Text(failure.headline)
                .font(AturiFont.title)
                .tracking(AturiFont.titleTracking)
                .foregroundStyle(theme.textPrimary)
            Text(failure.body)
                .font(AturiFont.footnote)
                .foregroundStyle(theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let path = failure.lexiconPath, let label = failure.lexiconLinkLabel, let route = Route(explorePath: path) {
                NavigationLink(value: route) {
                    Label(label, systemImage: "arrow.right")
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textAccent)
                }
                .buttonStyle(.plain)
            }
            if !failure.isNotFound {
                Button("Retry", action: retry)
                    .buttonStyle(.aturiSecondary)
            }
            DisclosureGroup(RecordFailure.detailsLabel) {
                Text(failure.raw)
                    .font(AturiFont.monoSmall)
                    .foregroundStyle(theme.textSecondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 6)
            }
            .font(AturiFont.footnote)
            .foregroundStyle(theme.textTertiary)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
    }
}

/// The raw record as the PDS returned it (uri, cid, value), pretty
/// printed and selectable. Long lines scroll sideways rather than wrap,
/// so the indentation still reads as structure.
private struct RecordRawJSONView: View {
    let record: AtRecord

    @Environment(\.aturiTheme) private var theme

    private var json: String {
        JSONValue.object([
            "uri": .string(record.uri),
            "cid": .string(record.cid),
            "value": record.value,
        ]).prettyPrinted()
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: true) {
            Text(json)
                .font(AturiFont.monoSmall)
                .foregroundStyle(theme.textSecondary)
                .textSelection(.enabled)
                .padding(12)
        }
        .cardBackground()
        .accessibilityLabel("Raw JSON")
    }
}

/// The counts strip for non-post records, port of `EngagementSidecar.tsx`.
private struct EngagementStrip: View {
    let stats: [RecordEngagementStat]

    @Environment(\.aturiTheme) private var theme

    private func symbol(for kind: RecordEngagementKind) -> String {
        switch kind {
        case .replies: return "bubble.left"
        case .reposts: return "arrow.2.squarepath"
        case .likes: return "heart"
        case .quotes: return "quote.opening"
        case .followers: return "person.2"
        case .following: return "person.badge.plus"
        case .posts: return "text.bubble"
        }
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 18) {
                ForEach(stats) { stat in
                    HStack(spacing: 5) {
                        Image(systemName: symbol(for: stat.kind))
                            .font(AturiFont.caption)
                            .foregroundStyle(theme.textTertiary)
                        Text(stat.value.formatted())
                            .font(AturiFont.footnote)
                            .monospacedDigit()
                            .foregroundStyle(theme.textPrimary)
                        Text(stat.label)
                            .font(AturiFont.footnote)
                            .foregroundStyle(theme.textTertiary)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
        }
        .cardBackground()
    }
}

/// Port of `LexiconUsageCard.tsx`: seven-day creates and repos for the
/// record's lexicon with a sparkline, the whole card leading to the
/// lexicon's page.
private struct LexiconUsageCardView: View {
    let summary: LexiconUsageSummary

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        NavigationLink(value: Route.lexicon(nsid: summary.collection)) {
            VStack(alignment: .leading, spacing: 10) {
                Text(LexiconUsageSummary.heading)
                    .aturiLabel()
                    .foregroundStyle(theme.textTertiary)
                HStack(spacing: 16) {
                    stat("shippingbox", summary.createsText, "creates")
                    stat("person.2", summary.reposText, "repos")
                    Spacer(minLength: 0)
                    if summary.hasSparkline {
                        UsageSparkline(data: summary.series, label: summary.sparklineLabel)
                    }
                }
                /* A chevron, not an outbound arrow: the card opens the
                   lexicon's page inside the app, like RepoIdentityRow's
                   "Browse <host>" row. */
                HStack(spacing: 4) {
                    Text(LexiconUsageSummary.linkLabel)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textAccent)
                    Image(systemName: "chevron.right")
                        .font(AturiFont.caption2)
                        .foregroundStyle(theme.textTertiary)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .cardBackground()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(summary.title)
    }

    private func stat(_ systemImage: String, _ value: String, _ label: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: systemImage)
                .font(AturiFont.caption)
                .foregroundStyle(theme.textTertiary)
            Text(value)
                .font(AturiFont.footnote)
                .monospacedDigit()
                .foregroundStyle(theme.textPrimary)
            Text(label)
                .font(AturiFont.footnote)
                .foregroundStyle(theme.textTertiary)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: Placeholders

/* Each laid out like the card it stands in for, as in
   ExploreSkeletons.swift: change one with the other. */

private enum RichCardSkeletonKind {
    case post
    case profile
}

/// The record page before the record lands, in the default section
/// order: the rich card and its switch where the record has one, the
/// author card, the field table and its switch, the raw JSON switch, then
/// the copy card. Saved orders differ; the default is what most see.
private struct RecordPageSkeleton: View {
    let richCard: RichCardSkeletonKind?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let richCard {
                VStack(alignment: .leading, spacing: 8) {
                    RichCardSkeleton(kind: richCard)
                    switchLine(width: 110)
                }
            }
            AuthorCardSkeleton()
            VStack(alignment: .leading, spacing: 8) {
                JSONTreeCardSkeleton()
                switchLine(width: 130)
            }
            switchLine(width: 90)
            CopyCardSkeleton()
        }
    }

    /// An `ExploreTextSwitch` under a data view.
    private func switchLine(width: CGFloat) -> some View {
        SkeletonLine(AturiFont.caption, width: width)
            .skeletonPulse()
    }
}

/// The post card (`PostCardView` without its explorer footer, as on this
/// page) or the profile card (`RepoProfileCard`).
private struct RichCardSkeleton: View {
    let kind: RichCardSkeletonKind

    var body: some View {
        switch kind {
        case .post:
            PostCardSkeleton()
        case .profile:
            ProfileCardSkeleton()
        }
    }
}

/// `PostCardView`'s main card: author row, a few lines of text, the
/// counts. A reply's parent card is left out; most posts have none.
private struct PostCardSkeleton: View {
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
            }
        }
    }
}

/// `AccountChecksAuthorCard`: the Author label, avatar and names, then the
/// Labels and Visibility rows.
private struct AuthorCardSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                SkeletonLine(AturiFont.label, width: 56)
                    .padding(.top, 12)
                HStack(spacing: 10) {
                    SkeletonCircle(size: 30)
                    VStack(alignment: .leading, spacing: 1) {
                        SkeletonLine(AturiFont.sans(.subheadline, weight: .semibold), width: 130)
                        SkeletonLine(AturiFont.monoSmall, width: 110)
                    }
                }
                .padding(.vertical, 10)
                Divider()
                checkRow
                Divider()
                checkRow
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 4)
        }
    }

    /// `AccountChecksRows`: the label in its 78pt column, then the answer.
    private var checkRow: some View {
        HStack(spacing: 8) {
            SkeletonLine(AturiFont.label, width: 64)
                .frame(width: 78, alignment: .leading)
            SkeletonLine(AturiFont.footnote, width: 150)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 10)
    }
}

/// `JSONTreeView` in its card: the root's brace, its fields indented one
/// level (one of them an open object), the closing brace.
private struct JSONTreeCardSkeleton: View {
    private static let lines: [(indent: CGFloat, width: CGFloat)] = [
        (0, 24),
        (16, 150), (16, 210), (16, 90),
        (16, 110), (32, 180), (32, 140), (16, 12),
        (16, 160),
        (0, 12),
    ]

    var body: some View {
        SkeletonCard(padding: 12) {
            VStack(alignment: .leading, spacing: 3) {
                ForEach(Self.lines.indices, id: \.self) { index in
                    let line = Self.lines[index]
                    SkeletonLine(AturiFont.monoSmall, width: line.width)
                        .padding(.leading, line.indent)
                }
            }
        }
    }
}

/// The top of the copy card: the Copy heading and the first copy rows.
/// The AT URI runs to two lines on a phone.
private struct CopyCardSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(alignment: .leading, spacing: 0) {
                SkeletonLine(AturiFont.sans(.footnote, weight: .bold), width: 40)
                    .padding(.top, 10)
                    .padding(.bottom, 2)
                copyRow(labelWidth: 50, valueWidths: [nil, 140])
                Divider()
                copyRow(labelWidth: 28, valueWidths: [230])
                Divider()
                copyRow(labelWidth: 28, valueWidths: [180])
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
        }
    }

    /// `CopyRow`: the label over a mono value.
    private func copyRow(labelWidth: CGFloat, valueWidths: [CGFloat?]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            SkeletonLine(AturiFont.label, width: labelWidth)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(valueWidths.indices, id: \.self) { index in
                    SkeletonLine(AturiFont.monoSmall, width: valueWidths[index])
                }
            }
        }
        .padding(.vertical, 6)
        .padding(.trailing, 48)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// `EngagementStrip`: a row of counts in a card.
private struct EngagementStripSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 0) {
            HStack(spacing: 18) {
                SkeletonLine(AturiFont.footnote, width: 96)
                SkeletonLine(AturiFont.footnote, width: 86)
                SkeletonLine(AturiFont.footnote, width: 70)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
        }
    }
}

/// `LexiconUsageCardView`: the label, the two counts beside the
/// sparkline, the link to the lexicon.
private struct LexiconUsageCardSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
                SkeletonLine(AturiFont.label, width: 110)
                HStack(spacing: 16) {
                    SkeletonLine(AturiFont.footnote, width: 90)
                    SkeletonLine(AturiFont.footnote, width: 70)
                    Spacer(minLength: 0)
                    SkeletonBar(width: 90, height: 24, cornerRadius: 4)
                }
                SkeletonLine(AturiFont.footnote, width: 150)
            }
        }
    }
}
