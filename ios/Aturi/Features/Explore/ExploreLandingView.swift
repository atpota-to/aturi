import SwiftUI
import UIKit
import Observation
import AppIntents
import AturiCore

/// The Explore tab's root. Reads the app's stores here and hands them to
/// the screen's initializer, since a `@State` model cannot be built from
/// the environment.
struct ExploreLandingView: View {
    @Environment(SearchHistoryStore.self) private var searchHistory
    @Environment(\.sessionStore) private var session

    var body: some View {
        ExploreLandingScreen(history: searchHistory, sessionState: session.state)
    }
}

/// Port of `ExploreLanding.tsx` + `SearchBox.tsx` + `SearchRecommendations.tsx`:
/// the headline, the search box with its typeahead and history, the "Try:"
/// chips, the atmospheric conditions, "This week in the Atmosphere" and the
/// live feed.
private struct ExploreLandingScreen: View {
    let sessionState: SessionState

    @State private var model: ExploreLandingModel
    @State private var conditions = AtmosphericConditionsModel()
    @State private var pulse = AtmospherePulseModel()
    @FocusState private var fieldFocused: Bool

    @Environment(AppRouter.self) private var router
    @Environment(\.openURL) private var openURL
    @Environment(\.aturiTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var sizeClass

    init(history: SearchHistoryStore, sessionState: SessionState) {
        self.sessionState = sessionState
        _model = State(initialValue: ExploreLandingModel(history: history, session: sessionState))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                header
                searchArea
                exampleChips
                RecentLinksSection()
                AtmosphericConditionsCard(model: conditions)
                AtmospherePulseSection(model: pulse)
                /* The explorer dashboard variant, as `ExploreLanding.tsx`
                   mounts it: every operation with its pill, the op and
                   collection filters and the rolling stats footer. The
                   compact strip is the homepage's. */
                JetstreamView(compact: false)
            }
            .padding(16)
            /* The conditions and pulse cards fade from their placeholders
               here, on the page, so the cards below them move as they grow
               instead of jumping. A metric or window change keeps the
               pulse's rows `.loaded`, and a new reading keeps `hasLoaded`,
               so neither fades. */
            .loadingTransition(LandingLoadPhases(
                conditionsLoaded: conditions.hasLoaded,
                top: pulse.top.phase,
                rising: pulse.rising.phase,
                new: pulse.newLexicons.phase
            ))
        }
        .scrollDismissesKeyboard(.interactively)
        .background(theme.bgPrimary)
        .navigationTitle("Explore")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            /* The web header carries the session menu on every page; the
               landing is where a visitor arrives, so this is the one place
               outside Settings that offers sign-in and shows who is signed
               in. */
            ToolbarItem(placement: .topBarTrailing) {
                SessionBadge()
            }
            /* The keyboard's own return key is Search, which submits; Done
               closes the keyboard and the history card without searching. */
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { fieldFocused = false }
            }
        }
        .task {
            if pulse.top.isIdle {
                pulse.load()
            }
        }
        .refreshable {
            model.history.reload()
            let reading = conditions.load()
            await pulse.load().value
            await reading.value
        }
        .onChange(of: sessionState) { _, next in
            model.session = next
        }
        .onChange(of: fieldFocused) { _, focused in
            if focused {
                model.focus()
            } else {
                model.dismissSuggestions()
            }
        }
        /* Free-text history entries know no avatar; the model backfills
           them from the AppView while the rows are on screen. */
        .task(id: model.showsRecommendations) {
            guard model.showsRecommendations else { return }
            await model.enrichRecommendationAvatars()
        }
        /* The "Open Copied Link" shortcut lands here. A cold launch shows
           this screen before the app is active, so every one of the three
           moments that could be the first with both (appearing, the
           request, the scene becoming active) gets to try. */
        .onAppear(perform: openRequestedClipboardLink)
        .onChange(of: router.clipboardLinkRequested) { _, _ in
            openRequestedClipboardLink()
        }
        .onChange(of: scenePhase) { _, _ in
            openRequestedClipboardLink()
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Atmosphere explorer", systemImage: "binoculars")
                .aturiLabel()
                .foregroundStyle(theme.textTertiary)
            Text("Browse any repository")
                .font(AturiFont.display)
                .tracking(AturiFont.displayTracking)
                .foregroundStyle(theme.textPrimary)
            /* The web's intro. */
            Text("Records, identity history, and backlinks for any account.")
                .font(AturiFont.body)
                .foregroundStyle(theme.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        /* Tapping the headline closes the keyboard and the history card,
           as tapping outside a focused field does on the web. Only on this
           static text: a gesture on the whole page would race the history
           rows' and chips' own taps. */
        .contentShape(Rectangle())
        .onTapGesture {
            fieldFocused = false
            /* Also close the card directly: when the field is already
               unfocused the line above changes nothing, so the onChange
               that normally closes it never fires. */
            model.dismissSuggestions()
        }
    }

    private var searchArea: some View {
        @Bindable var model = model
        let fieldShape = RoundedRectangle(cornerRadius: AturiTheme.controlRadius, style: .continuous)
        /* On a phone the button drops under the field, as the web's phone
           rule for `.fn-searchbox` does (src/app/globals.css), so the
           placeholder gets the full width instead of being cut short. */
        let compact = sizeClass == .compact
        let layout = compact ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        return VStack(alignment: .leading, spacing: 8) {
            layout {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(fieldFocused ? theme.textAccent : theme.textTertiary)
                    TextField("Handle, DID, at:// URI or URL", text: $model.query)
                        .font(AturiFont.body)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .submitLabel(.search)
                        .focused($fieldFocused)
                        .onSubmit(submit)
                        .accessibilityLabel("Search the Atmosphere")
                    if model.isTypeaheadPending {
                        ProgressView()
                            .controlSize(.small)
                    } else if !model.query.isEmpty {
                        /* Clearing puts the cursor back in the field, as
                           UIKit's clear button does. Setting the query also
                           opens the history card (queryDidChange), so the
                           focus has to follow or the card would stay open
                           over an unfocused field. */
                        Button {
                            model.query = ""
                            fieldFocused = true
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(theme.textTertiary)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Clear search")
                    }
                }
                .padding(.horizontal, 12)
                .frame(minHeight: 48)
                /* The web's search field (globals.css): the strong edge,
                   turning to the text accent with a 3pt soft halo while
                   focused. The web rounds it to 10px; here it takes the
                   control radius every other field and button uses, so it
                   matches the Look up button under it. */
                .background(theme.bgSecondary, in: fieldShape)
                .overlay(fieldShape.strokeBorder(fieldFocused ? theme.textAccent : theme.borderStrong, lineWidth: 1))
                .background(
                    RoundedRectangle(cornerRadius: AturiTheme.controlRadius + 3, style: .continuous)
                        .fill(theme.accentSoft)
                        .padding(-3)
                        .opacity(fieldFocused ? 1 : 0)
                )
                .animation(AturiMotion.animation(.easeOut(duration: AturiMotion.quick), reduceMotion: reduceMotion), value: fieldFocused)

                /* Paste sits beside Look up rather than inside the field:
                   the system paste button keeps its own filled look, which
                   read as a stray circle in a rectangular field. Here it
                   takes the control radius and size of the button next to
                   it. The width goes on the label, not the button: the
                   button style draws its background around the label. */
                HStack(spacing: 8) {
                    pasteAndGo
                    Button(action: submit) {
                        Text(model.isResolving ? "Looking\u{2026}" : "Look up")
                            .frame(maxWidth: compact ? .infinity : nil)
                    }
                    /* The system paste button keeps its own height (34pt at
                       the large size, whatever size is asked for), so Look
                       up comes down to it instead. */
                    .buttonStyle(SecondaryButtonStyle(verticalPadding: 6))
                    .disabled(model.isResolving)
                }
            }

            if model.showsSuggestionList {
                suggestionList
            } else if model.showsRecommendations {
                recommendations
            }
        }
    }

    private var suggestionList: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(model.suggestions.enumerated()), id: \.element.did) { index, actor in
                if index > 0 {
                    Divider()
                }
                Button {
                    pick(actor: actor)
                } label: {
                    HStack(spacing: 10) {
                        AvatarView(url: actor.avatar, size: 28)
                        VStack(alignment: .leading, spacing: 2) {
                            if let name = actor.displayName?.trimmingCharacters(in: .whitespaces), !name.isEmpty {
                                Text(name)
                                    .font(AturiFont.subtitle)
                                    .foregroundStyle(theme.textPrimary)
                                    .lineLimit(1)
                            }
                            Text("@\(actor.handle)")
                                .font(AturiFont.monoSmall)
                                .foregroundStyle(theme.textTertiary)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(actor.displayName.map { "\($0), @\(actor.handle)" } ?? "@\(actor.handle)")
            }
        }
        .cardBackground()
    }

    private var recommendations: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !model.recents.isEmpty {
                recommendationSection("Recent", systemImage: "clock", entries: model.recents, offersClear: true)
            }
            if !model.frequent.isEmpty {
                if !model.recents.isEmpty {
                    Divider()
                }
                recommendationSection("Frequent", systemImage: "chart.line.uptrend.xyaxis", entries: model.frequent, offersClear: model.recents.isEmpty)
            }
        }
        .cardBackground()
    }

    /// `offersClear` puts the Clear button in the first section's header,
    /// so the whole history can go in one tap.
    private func recommendationSection(_ title: String, systemImage: String, entries: [SearchHistoryEntry], offersClear: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Label(title, systemImage: systemImage)
                    .aturiLabel()
                    .foregroundStyle(theme.textTertiary)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if offersClear {
                    Button("Clear") { model.history.clear() }
                        .font(AturiFont.footnote)
                        .buttonStyle(.plain)
                        .foregroundStyle(theme.textSecondary)
                        .accessibilityLabel("Clear search history")
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, 4)
            ForEach(entries) { entry in
                Button {
                    pick(entry: entry)
                } label: {
                    HStack(spacing: 10) {
                        if let avatar = entry.avatar, !avatar.isEmpty {
                            AvatarView(url: avatar, size: 24)
                        } else {
                            Image(systemName: entry.path.hasPrefix("/explore/pds/") ? "server.rack" : "person")
                                .font(AturiFont.footnote)
                                .foregroundStyle(theme.textTertiary)
                                .frame(width: 24, height: 24)
                                .background(theme.bgTertiary, in: Circle())
                                .accessibilityHidden(true)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(entry.label)
                                .font(AturiFont.subtitle)
                                .foregroundStyle(theme.textPrimary)
                                .lineLimit(1)
                            if let sublabel = entry.sublabel, sublabel != entry.label {
                                Text(sublabel)
                                    .font(AturiFont.monoSmall)
                                    .foregroundStyle(theme.textTertiary)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                /* The same long-press menu as the Links tab's recents, so a
                   mistyped or unwanted search can go on its own. */
                .contextMenu {
                    Button {
                        UIPasteboard.general.string = "https://aturi.to\(entry.path)"
                    } label: {
                        Label("Copy link", systemImage: "doc.on.doc")
                    }
                    Button(role: .destructive) {
                        model.history.remove(entry)
                    } label: {
                        Label("Remove", systemImage: "trash")
                    }
                }
            }
        }
    }

    private var exampleChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Text("Try:")
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                    /* Like the headline, a dead spot that closes the keyboard;
                       the chips keep their own taps. */
                    .contentShape(Rectangle())
                    .onTapGesture { fieldFocused = false }
                if let mine = model.myRepo {
                    exampleChip(mine, systemImage: "person", accented: true)
                        .accessibilityLabel("Your repo, \(mine)")
                }
                ForEach(model.otherExampleRepos, id: \.self) { repo in
                    exampleChip(repo, systemImage: nil, accented: false)
                }
            }
            .padding(.vertical, 2)
        }
        .bleedingScrollRow()
    }

    private func exampleChip(_ repo: String, systemImage: String?, accented: Bool) -> some View {
        NavigationLink(value: Route.repo(repo)) {
            HStack(spacing: 4) {
                if let systemImage {
                    Image(systemName: systemImage)
                        .font(AturiFont.caption2)
                }
                Text(repo)
                    .font(AturiFont.monoSmall)
            }
            .foregroundStyle(accented ? theme.accentSoftFg : theme.textAccent)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(accented ? theme.accentSoft : theme.bgSecondary, in: Capsule())
            .overlay(
                Capsule()
                    .strokeBorder(accented ? theme.accentSoftBorder : theme.borderMedium, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }

    /// The web's Paste and go (5be4163), shown while the field is empty.
    /// The system paste button reads the clipboard without iOS's "allow
    /// paste" prompt. A pasted link or identifier goes straight through;
    /// text with spaces in it stays in the field to be edited.
    private var pasteAndGo: some View {
        PasteButton(payloadType: String.self) { strings in
            guard let text = strings.first?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return }
            Task { @MainActor in
                model.query = text
                if LinkInput.previewComponents(for: text) != nil {
                    /* Tells Siri this is something the person does, so it
                       can offer the "Open Copied Link" shortcut at the
                       moments they tend to. */
                    IntentDonationManager.shared.donate(intent: OpenCopiedLinkIntent())
                }
                if !text.contains(where: \.isWhitespace) {
                    submit()
                }
            }
        }
        .labelStyle(.titleAndIcon)
        .buttonBorderShape(.roundedRectangle(radius: AturiTheme.controlRadius))
        .controlSize(.large)
        .tint(theme.accent)
        .accessibilityLabel("Paste and go")
    }

    /* A web link (bsky.app, an aturi.to universal link, any catalog
       client) opens its preview and client list, the page the Links tab
       used to give it. Handles, DIDs, at:// URIs and free text search the
       explorer as before. */
    private func submit() {
        fieldFocused = false
        if let components = LinkInput.previewComponents(for: model.query) {
            model.dismissSuggestions()
            LinkInput.openPreview(components, router: router)
            return
        }
        Task { @MainActor in
            guard let destination = await model.submit() else { return }
            ExploreNavigator.open(destination, router: router, openURL: openURL)
        }
    }

    /* The shortcut's half of paste-and-go: the clipboard read, opened as a
       link from outside the app (an auto-redirect preference applies, as
       it does to the share sheet), and only once the app is active, since
       iOS asks before the read. A clipboard the router cannot place is
       left in the search box to be looked up or edited. */
    private func openRequestedClipboardLink() {
        guard scenePhase == .active, router.consumeClipboardLinkRequest() else { return }
        let board = UIPasteboard.general
        let text = (board.url?.absoluteString ?? board.string)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !text.isEmpty else { return }
        fieldFocused = false
        if !router.openLink(text) {
            model.query = text
        }
    }

    private func pick(actor: ActorTypeaheadResult) {
        let destination = model.pick(actor: actor)
        fieldFocused = false
        ExploreNavigator.open(destination, router: router, openURL: openURL)
    }

    private func pick(entry: SearchHistoryEntry) {
        let destination = model.pick(entry: entry)
        fieldFocused = false
        ExploreNavigator.open(destination, router: router, openURL: openURL)
    }
}

/// "Atmospheric conditions", port of `AtmosphericConditions.tsx` (6d89186,
/// slimmed in 3152ca8): the last minute of the whole firehose from
/// atpota.to's weather station in four stats, two to a row as the web lays
/// them out on a phone, with the reading's time and the way out to the full
/// report in the header.
///
/// A new reading every minute, and only while someone can see it: the
/// `.task(id:)` restarts when the card appears and when the scene changes
/// phase, asks for a reading if the last one is a minute old, then once a
/// minute while the scene stays active. SwiftUI cancels it when the scene
/// leaves `.active` or the landing is covered (a pushed page, another tab),
/// as the web stops asking for a hidden tab. A refresh that fails keeps the
/// last reading, whose time says how old it is.
private struct AtmosphericConditionsCard: View {
    let model: AtmosphericConditionsModel

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.aturiTheme) private var theme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider()
            if model.isDown {
                Text(AtmosphericConditionsModel.downMessage)
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
            } else if dynamicTypeSize.isAccessibilitySize {
                /* Accessibility sizes leave no room for two columns. */
                VStack(spacing: 0) {
                    ForEach(Array(model.stats.enumerated()), id: \.element.id) { index, stat in
                        if index > 0 {
                            Divider()
                        }
                        statCell(stat, order: index)
                    }
                }
            } else {
                VStack(spacing: 0) {
                    statRow(model.rightNow, model.againstUsual, firstOrder: 0)
                    Divider()
                    statRow(model.diversity, model.hosting, firstOrder: 2)
                }
            }
        }
        .cardBackground()
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            model.refreshIfStale()
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(AtmosphericConditionsModel.refreshInterval))
                guard !Task.isCancelled else { return }
                model.refreshIfStale()
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(AtmosphericConditionsModel.title)
                .font(AturiFont.subtitle)
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                if let measuredAt = model.measuredAt {
                    updatedLabel(measuredAt)
                }
                Spacer(minLength: 0)
                Button {
                    openURL(AtpotatoWeather.weatherReportURL)
                } label: {
                    HStack(spacing: 3) {
                        Text(AtmosphericConditionsModel.reportLinkLabel)
                        Image(systemName: "arrow.up.right")
                            .imageScale(.small)
                    }
                    .font(AturiFont.sans(.footnote, weight: .semibold))
                    .foregroundStyle(theme.textAccent)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens outside the app")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }

    /// "Updated 7:17 PM" in the device's own clock format, behind the live
    /// dot. The dot holds still and bounces once when a new reading lands;
    /// a refresh that failed keeps the old time, so it stays still.
    private func updatedLabel(_ measuredAt: Date) -> some View {
        HStack(spacing: 5) {
            Image(systemName: "circle.fill")
                .font(AturiFont.caption2)
                .imageScale(.small)
                .foregroundStyle(theme.statusLive)
                .symbolEffect(.bounce, options: .nonRepeating, value: reduceMotion ? "" : (model.reading?.measuredAt ?? ""))
                .accessibilityHidden(true)
            Text("Updated \(measuredAt, format: .dateTime.hour().minute())")
                .font(AturiFont.caption)
                .monospacedDigit()
                .foregroundStyle(theme.textTertiary)
        }
    }

    /// Two stats side by side with a hairline between, the row as tall as
    /// the taller of them.
    private func statRow(_ leading: AtmosphericStat, _ trailing: AtmosphericStat, firstOrder: Int) -> some View {
        HStack(alignment: .top, spacing: 0) {
            statCell(leading, order: firstOrder)
            Divider()
            statCell(trailing, order: firstOrder + 1)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// One stat: the label, then the figure with its level and the line
    /// under it, or skeleton bars until the first load lands. When it does,
    /// each stat's figures rise into place 70ms after the one before, as
    /// the web's `Stat` does; Reduce Motion drops the rise.
    private func statCell(_ stat: AtmosphericStat, order: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(stat.label)
                .font(AturiFont.sans(.caption, weight: .semibold))
                .foregroundStyle(theme.textTertiary)
            if model.hasLoaded {
                VStack(alignment: .leading, spacing: 4) {
                    valueLine(stat)
                    Text(stat.note)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .transition(AnyTransition.opacity.combined(with: AnyTransition.offset(y: 4)))
            } else {
                /* The figure's line and two of the note's, which wraps in
                   a half-width column. */
                VStack(alignment: .leading, spacing: 4) {
                    SkeletonLine(AturiFont.title, width: 72)
                    SkeletonLine(AturiFont.footnote)
                    SkeletonLine(AturiFont.footnote, width: 80)
                }
                .skeletonPulse()
                .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 12)
        .padding(.bottom, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .animation(
            AturiMotion.animation(AturiMotion.soft(AturiMotion.panel).delay(Double(order) * 0.07), reduceMotion: reduceMotion),
            value: model.hasLoaded
        )
        .accessibilityElement(children: .combine)
    }

    /// The figure, a dash when its part is missing, with its level beside
    /// it. Figures roll to each new reading; the condition is a word.
    private func valueLine(_ stat: AtmosphericStat) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(stat.value ?? "\u{2013}")
                .font(AturiFont.sans(.title2, weight: .bold))
                .tracking(-0.4)
                .monospacedDigit()
                .foregroundStyle(stat.value == nil ? theme.textTertiary : theme.textPrimary)
                .contentTransition(.numericText())
                .animation(AturiMotion.animation(AturiMotion.soft(AturiMotion.arrive), reduceMotion: reduceMotion), value: stat.value)
            if stat.value != nil, let level = stat.level {
                Text(level)
                    .font(AturiFont.sans(.footnote, weight: .semibold))
                    .foregroundStyle(theme.textAccent)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
        }
    }
}

/// "This week in the Atmosphere", port of `AtmospherePulse.tsx`: one metric
/// and one window control over three cards, Most active (a log-scaled bar
/// and the change against the window before), Rising ("prior → now") and
/// New this week. Each card's foot leads to the Lexicons tab, where the
/// full strip and its sparklines live. The web lays the cards side by side;
/// a phone stacks them.
private struct AtmospherePulseSection: View {
    let model: AtmospherePulseModel

    @Environment(AppRouter.self) private var router
    @Environment(\.aturiTheme) private var theme

    var body: some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(model.heading)
                    .font(AturiFont.title)
                    .tracking(AturiFont.titleTracking)
                    .foregroundStyle(theme.textPrimary)
                Text(model.headingDetail)
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            AturiSegmented("Metric", selection: $model.metric, fills: true) { $0.label }
            AturiSegmented("Time window", selection: $model.window, fills: true) {
                AtmospherePulseModel.windowLabel($0)
            }

            pulseCard(title: "Most active", subtitle: model.topSubtitle) {
                cardBody(rows: model.visibleTop, error: model.topErrorMessage, empty: AtmospherePulseModel.rankingEmptyMessage, skeleton: .active) { rows in
                    let max = rows.map(\.value).max() ?? 1
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 { Divider() }
                        activeRow(row, rank: index + 1, max: max)
                    }
                }
            } foot: {
                cardFoot(
                    toggle: model.showsTopToggle ? (model.topToggleLabel, { self.model.topExpanded.toggle() }) : nil,
                    linkLabel: "All lexicons",
                    lexiconList: "top"
                )
            }

            pulseCard(title: "Rising", subtitle: model.risingSubtitle) {
                cardBody(rows: model.visibleRising, error: model.risingErrorMessage, empty: AtmospherePulseModel.rankingEmptyMessage, skeleton: .rising) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 { Divider() }
                        risingRow(row, rank: index + 1)
                    }
                }
            } foot: {
                cardFoot(
                    toggle: model.showsRisingToggle ? (model.risingToggleLabel, { self.model.risingExpanded.toggle() }) : nil,
                    linkLabel: "All rising lexicons"
                )
            }

            pulseCard(title: model.newTitle, subtitle: model.newSubtitle) {
                cardBody(rows: model.visibleNew, error: model.newErrorMessage, empty: AtmospherePulseModel.newEmptyMessage, skeleton: .new) { rows in
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, lexicon in
                        if index > 0 { Divider() }
                        newRow(lexicon, rank: index + 1)
                    }
                }
            } foot: {
                cardFoot(
                    toggle: model.showsNewToggle ? (model.newToggleLabel, { self.model.newExpanded.toggle() }) : nil,
                    linkLabel: "All new lexicons",
                    lexiconList: "new"
                )
            }

            MicrocosmCredit()
        }
    }

    // MARK: Card frame

    private func pulseCard<Content: View, Foot: View>(
        title: String,
        subtitle: String,
        @ViewBuilder content: () -> Content,
        @ViewBuilder foot: () -> Foot
    ) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(AturiFont.subtitle)
                    .foregroundStyle(theme.textPrimary)
                Text(subtitle)
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Divider()
            content()
            Divider()
            foot()
        }
        .cardBackground()
    }

    /// The previous rows stay up while a toggle refetches; the skeleton is
    /// for the first load only.
    @ViewBuilder
    private func cardBody<Row, Rows: View>(
        rows: [Row]?,
        error: String?,
        empty: String,
        skeleton: PulseRowSkeleton.Kind,
        @ViewBuilder content: @escaping ([Row]) -> Rows
    ) -> some View {
        if let error {
            ErrorPanel(message: error) {
                model.load()
            }
            .padding(12)
        } else if let rows {
            if rows.isEmpty {
                Text(empty)
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(14)
            } else {
                VStack(spacing: 0) {
                    content(rows)
                }
            }
        } else {
            LexiconSkeletonRows(count: skeleton == .new ? AtmospherePulseModel.newResultCount : AtmospherePulseModel.resultCount) { index in
                PulseRowSkeleton(kind: skeleton, index: index)
            }
        }
    }

    /// `lexiconList` names the lexicon browser's list to open on, the web's
    /// `/explore/lexicons#new` and friends: "new" for the New section, any
    /// other name for that list, nil for the browser as it opens by default.
    private func cardFoot(toggle: (String, () -> Void)?, linkLabel: String, lexiconList: String? = nil) -> some View {
        HStack(spacing: 12) {
            if let toggle {
                Button(toggle.0, action: toggle.1)
                    .font(AturiFont.sans(.footnote, weight: .semibold))
                    .buttonStyle(.plain)
                    .foregroundStyle(theme.textSecondary)
            }
            Spacer(minLength: 0)
            Button {
                switch lexiconList {
                case nil:
                    router.open(.lexicons, in: .explore)
                case "new":
                    router.showNewLexicons()
                case let list?:
                    router.showLexicons(list: list)
                }
            } label: {
                Text(linkLabel)
                    .font(AturiFont.sans(.footnote, weight: .semibold))
                    .foregroundStyle(theme.textAccent)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the lexicon browser")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    // MARK: Rows

    private func rankText(_ rank: Int) -> some View {
        Text("\(rank)")
            .font(AturiFont.monoSmall)
            .monospacedDigit()
            .foregroundStyle(theme.textTertiary)
            .frame(minWidth: 20, alignment: .leading)
    }

    /// Rank, the NSID over its log-scaled bar, the full count and the
    /// change against the window before.
    private func activeRow(_ row: LexiconRankingRow, rank: Int, max: Int) -> some View {
        NavigationLink(value: Route.lexicon(nsid: row.nsid)) {
            HStack(spacing: 10) {
                rankText(rank)
                VStack(alignment: .leading, spacing: 5) {
                    NsidSplitText(row.nsid)
                    Capsule()
                        .fill(theme.bgTertiary)
                        .frame(height: 3)
                        .overlay(alignment: .leading) {
                            GeometryReader { geometry in
                                Capsule()
                                    .fill(theme.accent)
                                    .frame(width: geometry.size.width * AtmospherePulseModel.barFraction(row.value, max: max))
                            }
                        }
                        .accessibilityHidden(true)
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 3) {
                    Text(row.value.formatted())
                        .font(AturiFont.monoSmall)
                        .monospacedDigit()
                        .foregroundStyle(theme.textPrimary)
                        .contentTransition(.numericText(value: Double(row.value)))
                    DeltaText(pct: row.deltaPct)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu { LexiconRowMenu(nsid: row.nsid) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(rank), \(row.nsid), \(row.value.formatted()) \(model.metricUnit)\(row.deltaLabel.map { ", \($0)" } ?? "")")
    }

    /// Rank, the NSID, and "prior → now".
    private func risingRow(_ row: LexiconRankingRow, rank: Int) -> some View {
        let prior = row.prior ?? 0
        return NavigationLink(value: Route.lexicon(nsid: row.nsid)) {
            HStack(spacing: 10) {
                rankText(rank)
                NsidSplitText(row.nsid)
                Spacer(minLength: 6)
                HStack(spacing: 4) {
                    Text("\(prior.formatted()) \u{2192}")
                        .foregroundStyle(theme.textTertiary)
                    Text(row.value.formatted())
                        .fontWeight(.semibold)
                        .foregroundStyle(theme.textPrimary)
                }
                .font(AturiFont.monoSmall)
                .monospacedDigit()
                .lineLimit(1)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu { LexiconRowMenu(nsid: row.nsid) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(rank), \(row.nsid), \(prior.formatted()) to \(row.value.formatted()) \(model.metricUnit)")
    }

    /// Rank, the NSID and how many accounts wrote it.
    private func newRow(_ lexicon: NewLexicon, rank: Int) -> some View {
        NavigationLink(value: Route.lexicon(nsid: lexicon.nsid)) {
            HStack(spacing: 10) {
                rankText(rank)
                NsidSplitText(lexicon.nsid)
                Spacer(minLength: 6)
                Text(lexicon.didsEstimate.formatted())
                    .font(AturiFont.monoSmall)
                    .monospacedDigit()
                    .foregroundStyle(theme.textPrimary)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu { LexiconRowMenu(nsid: lexicon.nsid) }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(rank), \(lexicon.nsid), \(lexicon.didsEstimate.formatted()) accounts, \(lexicon.creates.formatted()) records")
    }
}

/// What the landing's loading cards are waiting on, for
/// `loadingTransition`.
private struct LandingLoadPhases: Hashable {
    let conditionsLoaded: Bool
    let top: LoadPhase
    let rising: LoadPhase
    let new: LoadPhase
}

/// A pulse card's row before it arrives, laid out as `activeRow`,
/// `risingRow` or `newRow`: the rank, the split NSID and the card's own
/// figures.
private struct PulseRowSkeleton: View {
    enum Kind {
        /// Most active: the NSID over its bar, the count over the delta.
        case active
        /// Rising: "prior → now".
        case rising
        /// New this week: the accounts.
        case new
    }

    let kind: Kind
    let index: Int

    var body: some View {
        HStack(spacing: 10) {
            SkeletonLine(AturiFont.monoSmall, width: 12)
                .frame(minWidth: 20, alignment: .leading)
            switch kind {
            case .active:
                VStack(alignment: .leading, spacing: 5) {
                    NsidSplitSkeleton(index)
                    SkeletonBar(height: 3)
                }
                Spacer(minLength: 6)
                VStack(alignment: .trailing, spacing: 3) {
                    SkeletonLine(AturiFont.monoSmall, width: 52)
                    SkeletonLine(.caption2.weight(.medium), width: 38)
                }
            case .rising:
                NsidSplitSkeleton(index)
                Spacer(minLength: 6)
                SkeletonLine(AturiFont.monoSmall, width: 96)
            case .new:
                NsidSplitSkeleton(index)
                Spacer(minLength: 6)
                SkeletonLine(AturiFont.monoSmall, width: 36)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }
}
