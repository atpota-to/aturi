import SwiftUI
import Observation
import AturiCore

/// The per-lexicon page (`/explore/lexicons/{nsid}`), port of
/// `LexiconDetail.tsx`: the header with the group and publisher, the
/// window toggle, four stat tiles with deltas against the prior window,
/// the trend chart, sibling collections and recent record samples, all
/// from the UFOs API. Any string loads; an unknown NSID shows empty states
/// rather than an error.
struct LexiconDetailView: View {
    @State private var model: LexiconDetailModel
    @FocusState private var searchFocused: Bool

    @Environment(AppRouter.self) private var router
    @Environment(PreferencesStore.self) private var preferences
    @Environment(\.openURL) private var openURL
    @Environment(\.aturiTheme) private var theme

    init(nsid: String) {
        _model = State(initialValue: LexiconDetailModel(nsid: nsid))
    }

    private var schemaRoute: Route? {
        Route(explorePath: model.schemaPath)
    }

    /// The site the namespace's app most likely lives at, guessed from the
    /// NSID as the web's `AppSiteLink` does.
    private var appDomain: String? {
        NSID.appDomainFor(NSID.groupPrefix(model.nsid))
    }

    private var isPinned: Bool {
        preferences.prefs.lexiconExplorerPins.contains(model.nsid)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                headerCard
                windowPicker
                statTiles
                chartCard
                siblingsCard
                samplesCard
                searchCard
                MicrocosmCredit()
            }
            .padding(16)
            /* On the page rather than each card, so the cards below one
               that grows move with it. A window change keeps the activity
               `.loaded` (the old figures stay up), so it does not fade. */
            .loadingTransition([model.activity.phase, model.siblings.phase, model.samples.phase])
        }
        .scrollDismissesKeyboard(.interactively)
        .background(theme.bgPrimary)
        .navigationTitle(model.nsid)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            /* Pin, as the web's lexicon pane has it: kept at the top of the
               lexicon browser, synced with the rest of the preferences, and
               apart from the account explorer's pinned collections. */
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    preferences.update { $0.toggleLexiconExplorerPin(model.nsid) }
                } label: {
                    Image(systemName: isPinned ? "pin.fill" : "pin")
                }
                .accessibilityLabel(isPinned ? "Unpin this lexicon" : "Pin this lexicon")
            }
            if let url = Route.lexicon(nsid: model.nsid).webURL {
                ToolbarItem(placement: .topBarTrailing) {
                    ShareLink(item: url) {
                        Image(systemName: "square.and.arrow.up")
                    }
                    .accessibilityLabel("Share")
                }
            }
        }
        .task {
            if model.activity.isIdle {
                model.load()
            }
        }
        .refreshable {
            await model.load().value
        }
    }

    // MARK: Header

    private var headerCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Lexicon", systemImage: "square.stack.3d.up")
                .aturiLabel()
                .foregroundStyle(theme.textAccent)
            Text(model.nsid)
                .font(AturiFont.mono)
                .foregroundStyle(theme.textPrimary)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 16) {
                HStack(spacing: 4) {
                    Text("group")
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textTertiary)
                    NavigationLink(value: Route.lexiconGroup(prefix: model.group)) {
                        Text(model.group)
                            .font(AturiFont.monoSmall)
                            .foregroundStyle(theme.textAccent)
                            .lineLimit(1)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Group \(model.group)")
                }
                HStack(spacing: 4) {
                    Text("publisher")
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textTertiary)
                    Text(model.publisher)
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textSecondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            /* Side by side where they fit, stacked where they don't. */
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { headerActions }
                VStack(alignment: .leading, spacing: 8) { headerActions }
            }
            CopyRow(label: "NSID", value: model.nsid)
        }
        .padding(16)
        .cardBackground()
    }

    /// The schema record, the app's site, and Watch: the web's "View
    /// schema record" and `AppSiteLink`, plus the lexicon pane's Watch,
    /// which opens the live feed narrowed to this lexicon.
    @ViewBuilder
    private var headerActions: some View {
        if let schemaRoute {
            NavigationLink(value: schemaRoute) {
                Label("View schema record", systemImage: "doc.text")
            }
            .buttonStyle(.aturiSecondary)
        }
        if let appDomain, let url = URL(string: "https://\(appDomain)") {
            Button {
                openURL(url)
            } label: {
                Label("Visit \(appDomain)", systemImage: "arrow.up.right.square")
                    .lineLimit(1)
            }
            .buttonStyle(.aturiSecondary)
            .accessibilityHint("\(appDomain), inferred from the NSID. Opens outside the app")
        }
        NavigationLink {
            LexiconLiveView(nsid: model.nsid)
        } label: {
            Label("Watch", systemImage: "dot.radiowaves.left.and.right")
        }
        .buttonStyle(.aturiSecondary)
        .accessibilityHint("New records of this lexicon as they arrive")
    }

    private var windowPicker: some View {
        /* The note gives way to the switch beside it, down to a narrow
           column; when the switch outgrows the row at large Dynamic Type,
           the note goes above it instead. */
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                windowNote
                    .frame(minWidth: 120, idealWidth: 120, alignment: .leading)
                Spacer(minLength: 0)
                windowProgress
                windowControl
            }
            VStack(alignment: .leading, spacing: 8) {
                windowNote
                HStack(spacing: 8) {
                    windowControl
                    windowProgress
                }
            }
        }
    }

    /// Labelled, as the web's is: it governs the tiles and chart.
    private var windowNote: some View {
        Text("Last \(model.window.label) \u{00B7} change vs the \(model.window.label) before")
            .font(AturiFont.footnote)
            .foregroundStyle(theme.textTertiary)
            .lineLimit(2)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var windowProgress: some View {
        if model.isActivityRefreshing {
            ProgressView()
                .controlSize(.small)
        }
    }

    private var windowControl: some View {
        @Bindable var model = model
        return AturiSegmented("Time window", selection: $model.window) { $0.label }
            .fixedSize()
    }

    // MARK: Stat tiles

    @ViewBuilder
    private var statTiles: some View {
        if let message = model.activityErrorMessage, model.statTiles == nil {
            ErrorPanel(message: message) {
                model.reloadActivity()
            }
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], spacing: 8) {
                if let tiles = model.statTiles {
                    ForEach(tiles) { tile in
                        statTile(tile)
                    }
                } else {
                    ForEach(LexiconDetailModel.metricOrder, id: \.self) { metric in
                        skeletonTile(metric)
                    }
                }
            }
        }
    }

    private func statTile(_ tile: LexiconStatTile) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(tile.label)
                .aturiLabel()
                .foregroundStyle(theme.textTertiary)
            Text(tile.valueLabel)
                .font(AturiFont.title)
                .tracking(AturiFont.titleTracking)
                .monospacedDigit()
                .foregroundStyle(theme.textPrimary)
            DeltaText(pct: tile.deltaPct, showsNew: false)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            "\(tile.label): \(tile.current.formatted())"
                + (tile.deltaLabel.map { ", \($0) against the prior window" } ?? "")
        )
    }

    /// The tile's own label, which is known before the figures are, over
    /// the figure and its delta line.
    private func skeletonTile(_ metric: Metric) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(metric.label)
                .aturiLabel()
                .foregroundStyle(theme.textTertiary)
            VStack(alignment: .leading, spacing: 4) {
                SkeletonLine(AturiFont.title, width: 64)
                SkeletonLine(.caption2.weight(.medium), width: 44)
            }
            .skeletonPulse()
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(metric.label), loading")
    }

    // MARK: Trend chart

    private var chartCard: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 12) {
            Text(model.chartTitle)
                .aturiLabel()
                .foregroundStyle(theme.textTertiary)
                .accessibilityAddTraits(.isHeader)
            AturiSegmented(
                "Metric",
                selection: $model.metric,
                options: LexiconDetailModel.metricOrder.map { SegmentedOption(value: $0, label: $0.label) },
                fills: true
            )
            chart
        }
        .padding(14)
        .cardBackground()
    }

    @ViewBuilder
    private var chart: some View {
        switch model.activity {
        case .idle, .loading:
            /* `ActivityBars`' box. No made-up bars in it: they would read
               as a shape the data does not have. */
            SkeletonBar(height: 120, cornerRadius: 6)
                .skeletonPulse()
        case .failed(let message):
            ErrorPanel(message: model.activityErrorMessage ?? message) {
                model.reloadActivity()
            }
        case .loaded:
            if model.hasSeriesActivity {
                ActivityBars(data: model.series, label: model.chartTitle)
            } else {
                Text(LexiconDetailModel.chartEmptyMessage)
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                    .frame(maxWidth: .infinity, minHeight: 80, alignment: .leading)
            }
        }
    }

    // MARK: Siblings

    private var siblingsCard: some View {
        LexiconSectionCard("Collections in this group", systemImage: "arrow.triangle.branch") {
            LexiconCardBody(state: model.siblings, retry: { model.reloadSections() }) {
                LexiconSkeletonRows(count: 4) { index in
                    LexiconCountRowSkeleton(index)
                }
            } content: { siblings in
                if siblings.isEmpty {
                    Text(model.siblingsEmptyMessage)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textTertiary)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(14)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(siblings.enumerated()), id: \.element.nsid) { index, sibling in
                            if index > 0 {
                                Divider()
                            }
                            siblingRow(sibling)
                        }
                        if let label = model.browseGroupLabel {
                            Divider()
                            NavigationLink(value: Route.lexiconGroup(prefix: model.groupPrefix)) {
                                Text(label)
                                    .font(AturiFont.footnote)
                                    .foregroundStyle(theme.textAccent)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 10)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    private func siblingRow(_ sibling: NsidCount) -> some View {
        NavigationLink(value: Route.lexicon(nsid: sibling.nsid)) {
            HStack(spacing: 10) {
                NsidSplitText(sibling.nsid)
                Spacer(minLength: 8)
                LexiconCountText(value: sibling.counts.creates, unit: "creates")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .contextMenu {
            LexiconRowMenu(nsid: sibling.nsid)
        }
    }

    // MARK: Recent records

    private var samplesCard: some View {
        LexiconSectionCard("Recent records", systemImage: "doc.text") {
            LexiconCardBody(state: model.samples, retry: { model.reloadSections() }) {
                LexiconSkeletonRows(count: 5) { index in
                    SampleRowSkeleton(index: index)
                }
            } content: { _ in
                if let rows = model.visibleSamples, !rows.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                            if index > 0 {
                                Divider()
                            }
                            sampleRow(row)
                        }
                    }
                } else {
                    Text(LexiconDetailModel.samplesEmptyMessage)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textTertiary)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(14)
                }
            }
        }
    }

    private func sampleRow(_ row: LexiconSampleRow) -> some View {
        let age = row.relativeTime()
        let content = HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 0) {
                    Text(row.didLabel)
                        .foregroundStyle(theme.textSecondary)
                    Text(" / \(row.rkey)")
                        .foregroundStyle(theme.textTertiary)
                }
                .font(AturiFont.monoSmall)
                .lineLimit(1)
                .truncationMode(.middle)
                if !row.preview.isEmpty {
                    Text(row.preview)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 8)
            Text(age)
                .font(AturiFont.monoSmall)
                .foregroundStyle(theme.textTertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .contentShape(Rectangle())

        return Group {
            if let path = row.explorerPath, let route = Route(explorePath: path) {
                NavigationLink(value: route) {
                    content
                }
                .buttonStyle(.plain)
            } else {
                content
            }
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Search

    private var searchCard: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 8) {
            SectionHeader("Find another lexicon")
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(theme.textTertiary)
                TextField("Search lexicons", text: $model.search)
                    .font(AturiFont.monoSmall)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .submitLabel(.search)
                    .focused($searchFocused)
                    .onSubmit(submitSearch)
                    .accessibilityLabel("Search lexicons")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .cardBackground(cornerRadius: AturiTheme.controlRadius)
        }
    }

    private func submitSearch() {
        guard let destination = model.submitSearch() else { return }
        /* This page stays on the stack under the one the search opens, so
           Back would land on the old query still typed in the field. The
           search has done its job once it navigates; clear it here and
           leave the model's submit free of view state. */
        model.search = ""
        searchFocused = false
        ExploreNavigator.open(destination, router: router, openURL: openURL)
    }
}

/// `sampleRow` before its record arrives: the DID and rkey line over a
/// line or two of preview, and the age.
private struct SampleRowSkeleton: View {
    let index: Int

    private static let keyWidths: [CGFloat] = [210, 180, 230, 190, 200]

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                SkeletonLine(AturiFont.monoSmall, width: Self.keyWidths[index % Self.keyWidths.count])
                SkeletonLine(AturiFont.footnote)
                if index % 2 == 0 {
                    SkeletonLine(AturiFont.footnote, width: 140)
                }
            }
            Spacer(minLength: 8)
            SkeletonLine(AturiFont.monoSmall, width: 24)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }
}

/// A lexicon's Watch: the live Jetstream feed narrowed to its records, the
/// phone's stand-in for the web's stream monitor opened with
/// `?collection=`.
private struct LexiconLiveView: View {
    let nsid: String

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        ScrollView {
            JetstreamView(compact: false, collections: [nsid], startsLive: true)
                .padding(16)
        }
        .background(theme.bgPrimary)
        .navigationTitle("Live")
        .navigationBarTitleDisplayMode(.inline)
    }
}
