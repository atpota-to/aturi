import SwiftUI
import Observation
import AturiCore

/// The live Jetstream feed, port of `JetstreamFeed.tsx`. Compact is the
/// landing strip: a short, calm list of creates with the throughput and a
/// pause button. Full is the explorer dashboard: every operation with its
/// pill, an op filter, a collection filter and the rolling stats footer.
///
/// Nothing connects until the person taps play: the feed is a firehose,
/// and opening Explore should not start pulling it by itself. Once on, the
/// socket runs only while the section is on screen and the scene is
/// active: `.task(id:)` reconnects on appear and when the scene returns to
/// the foreground, and it stops when the scene backgrounds or the view
/// goes away, the way the web closes the socket for a hidden tab. Pause
/// closes the socket too; the rows and counters stay where they were.
struct JetstreamView: View {
    let compact: Bool

    @State private var model: JetstreamModel
    @State private var collectionFilter = ""
    /// The person's play/pause choice, which outlives the socket: leaving
    /// the screen or backgrounding the app closes it, and coming back
    /// reopens it only if this is still on.
    @State private var wantsLive = false

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.aturiTheme) private var theme
    @Environment(\.displayScale) private var displayScale

    /// The landing strip keeps a handful of rows so the page under it does
    /// not crawl; the dashboard keeps the web's `maxVisible` (20). The
    /// model's 200-row window is for a screen of its own; embedded in a
    /// scrolling page, a list that long buries everything beneath it.
    private static let compactRows = 8
    private static let dashboardRows = 20

    /// `collections` narrows the socket to those NSIDs, as a lexicon's
    /// Watch does on the web (the stream monitor with `?collection=`), and
    /// `startsLive` opens it at once since that is what Watch was asked for.
    init(compact: Bool, collections: [String] = [], startsLive: Bool = false) {
        self.compact = compact
        _model = State(initialValue: JetstreamModel(
            collections: collections,
            ops: compact ? [.create] : JetstreamOperation.allCases,
            maxRows: compact ? JetstreamView.compactRows : JetstreamView.dashboardRows
        ))
        /* The field shows the filter in force, so a Watch opened for one
           lexicon reads as already narrowed rather than as an empty box. */
        _collectionFilter = State(initialValue: collections.joined(separator: ", "))
        _wantsLive = State(initialValue: startsLive)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Divider()
            if !compact {
                filters
                Divider()
            }
            rows
            if !compact {
                Divider()
                statsFooter
            }
        }
        .cardBackground()
        /* Prompt to skeleton to rows. Flushes once rows are up change no
           phase, so arrivals keep landing without a fade. */
        .loadingTransition(rowsPhase)
        .task(id: scenePhase) {
            switch scenePhase {
            case .active:
                if wantsLive {
                    model.start()
                }
            case .background:
                model.stop()
            default:
                break
            }
        }
        .onDisappear {
            model.stop()
        }
    }

    // MARK: Header

    private func setLive(_ on: Bool) {
        wantsLive = on
        if on {
            model.resume()
            model.start()
        } else {
            model.stop()
        }
    }

    private var isLive: Bool {
        wantsLive && model.isRunning
    }

    /// The line under the title: what the feed is doing, with the rate
    /// once events arrive.
    private var statusText: String {
        if isLive {
            if let rate = model.rateLabel {
                return "Live · \(rate)"
            }
            return "Connecting…"
        }
        return model.rows.isEmpty ? "Off" : "Paused"
    }

    /// A feed narrowed to collections names them in the title; "across
    /// the Atmosphere" would be wrong for a single lexicon's Watch.
    private var headerTitle: String {
        model.collections.isEmpty ? JetstreamModel.title : "Live in " + model.collections.joined(separator: ", ")
    }

    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: "waveform.path.ecg")
                .font(AturiFont.footnote)
                .foregroundStyle(isLive ? theme.statusLive : theme.textTertiary)
                /* The web dropped its continuous pulse (50beaa7): the dot
                   holds still and answers once each time data lands. */
                .symbolEffect(.bounce, options: .nonRepeating, value: reduceMotion ? 0 : model.stats.total)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(headerTitle)
                    .aturiLabel()
                    .foregroundStyle(theme.textTertiary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .truncationMode(.middle)
                Text(statusText)
                    .font(AturiFont.monoSmall)
                    .monospacedDigit()
                    .foregroundStyle(isLive ? theme.textAccent : theme.textTertiary)
                    .lineLimit(1)
                    .contentTransition(.numericText())
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 4)
            playButton
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    /// A round play/pause button. Play is filled in the accent so the
    /// off state reads as an invitation; pause sits back in the neutral
    /// fill once the feed is running.
    private var playButton: some View {
        Button {
            setLive(!wantsLive)
        } label: {
            Image(systemName: wantsLive ? "pause.fill" : "play.fill")
                .font(AturiFont.sans(.footnote, weight: .semibold))
                .foregroundStyle(wantsLive ? theme.textPrimary : theme.textOnAccent)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: 34, height: 34)
                .background(wantsLive ? theme.bgSecondary : theme.accent, in: Circle())
                .overlay(Circle().strokeBorder(theme.borderMedium, lineWidth: AturiTheme.hairline(displayScale: displayScale)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(wantsLive ? "Pause the live feed" : "Start the live feed")
    }

    // MARK: Filters (full mode)

    private var opsSummary: String {
        if model.ops.count == JetstreamOperation.allCases.count { return "All operations" }
        return model.ops.map(opLabel).joined(separator: ", ")
    }

    private func opLabel(_ op: JetstreamOperation) -> String {
        switch op {
        case .create: return "Creates"
        case .update: return "Updates"
        case .delete: return "Deletes"
        }
    }

    /// One toggle per operation. An empty list means creates only on the
    /// model, which would silently re-enable a toggle the person just
    /// turned off, so the last remaining operation cannot be removed.
    private func opBinding(_ op: JetstreamOperation) -> Binding<Bool> {
        Binding(
            get: { model.ops.contains(op) },
            set: { on in
                var next = model.ops
                if on {
                    if !next.contains(op) {
                        next.append(op)
                    }
                } else {
                    next.removeAll { $0 == op }
                    if next.isEmpty { return }
                }
                model.setOps(JetstreamOperation.allCases.filter { next.contains($0) })
            }
        )
    }

    private var filters: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Menu {
                    ForEach(JetstreamOperation.allCases, id: \.self) { op in
                        Toggle(isOn: opBinding(op)) {
                            Text(opLabel(op))
                        }
                    }
                    /* Checkmark items, not the root's moss switch style. */
                    .toggleStyle(.automatic)
                } label: {
                    Label(opsSummary, systemImage: "line.3.horizontal.decrease.circle")
                        .font(AturiFont.footnote)
                        .lineLimit(1)
                }
                .accessibilityLabel("Operations, \(opsSummary)")
                Spacer(minLength: 0)
                /* The field already shows the filter once it is submitted;
                   the readout only earns its place while the field holds an
                   edit that has not been applied yet, so the two can differ. */
                if !model.collections.isEmpty && Self.parseCollections(collectionFilter) != model.collections {
                    Text(model.collections.joined(separator: ", "))
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textTertiary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .accessibilityLabel("Filtered to \(model.collections.joined(separator: ", "))")
                }
            }
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                TextField("Collection, e.g. app.bsky.feed.post or app.bsky.*", text: $collectionFilter)
                    .font(AturiFont.monoSmall)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .submitLabel(.done)
                    .onSubmit(applyCollectionFilter)
                    .accessibilityLabel("Filter by collection")
                    .accessibilityHint("Applies when submitted")
                    .accessibilityValue(model.collections.isEmpty ? "All collections" : model.collections.joined(separator: ", "))
                if !collectionFilter.isEmpty || !model.collections.isEmpty {
                    Button {
                        collectionFilter = ""
                        model.setCollections([])
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .foregroundStyle(theme.textTertiary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear collection filter")
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(theme.bgTertiary, in: RoundedRectangle(cornerRadius: AturiTheme.controlRadius, style: .continuous))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    /// Commas and whitespace both separate NSIDs; a trailing `*` on any
    /// entry is passed through for the model's namespace match.
    private static func parseCollections(_ text: String) -> [String] {
        text
            .split(whereSeparator: { $0 == "," || $0.isWhitespace })
            .map { String($0) }
            .filter { !$0.isEmpty }
    }

    private func applyCollectionFilter() {
        model.setCollections(Self.parseCollections(collectionFilter))
    }

    // MARK: Rows

    private enum RowsPhase: Hashable {
        case prompt
        case skeleton
        case rows
    }

    /// Which of `rows`' three branches is showing.
    private var rowsPhase: RowsPhase {
        if model.rows.isEmpty && !wantsLive { return .prompt }
        return model.showsSkeleton ? .skeleton : .rows
    }

    @ViewBuilder
    private var rows: some View {
        if model.rows.isEmpty && !wantsLive {
            idlePrompt
        } else if model.showsSkeleton {
            VStack(spacing: 0) {
                ForEach(0..<(compact ? 5 : 8), id: \.self) { index in
                    if index > 0 {
                        Divider()
                    }
                    JetstreamRowSkeleton(index: index, showsOp: !compact)
                }
            }
            .skeletonPulse()
        } else {
            /* Rows only re-render when a flush lands, so a paused list would
               freeze its ages; the timeline ticks them along regardless. */
            TimelineView(.periodic(from: .now, by: 30)) { context in
                LazyVStack(spacing: 0) {
                    ForEach(Array(model.rows.enumerated()), id: \.element.id) { index, row in
                        if index > 0 {
                            Divider()
                        }
                        JetstreamRowView(row: row, showsOp: !compact, now: context.date)
                    }
                }
            }
        }
    }

    /// Shown until the feed is first started, in place of the skeleton,
    /// which would suggest something is already loading.
    private var idlePrompt: some View {
        Button {
            setLive(true)
        } label: {
            VStack(spacing: 6) {
                Text(compact
                     ? "New records as they\u{2019}re created."
                     : "Every create, update and delete, as it happens.")
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Label("Start live feed", systemImage: "play.fill")
                    .font(AturiFont.sans(.footnote, weight: .medium))
                    .foregroundStyle(theme.textAccent)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 24)
            .padding(.vertical, 20)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: Stats footer (full mode)

    /// One row when it fits, two when it does not. A sideways scroll with
    /// no indicator hid the counters past the card's edge with nothing to
    /// say they were there, which is what a narrow card or a larger text
    /// size produced.
    private var statsFooter: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) {
                summaryStats
                operationStats
            }
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 16) {
                    summaryStats
                }
                HStack(spacing: 16) {
                    operationStats
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }

    @ViewBuilder
    private var summaryStats: some View {
        ForEach(model.statItems) { item in
            statItem(item.value, item.label, hint: item.hint)
        }
    }

    @ViewBuilder
    private var operationStats: some View {
        statItem(model.stats.creates.formatted(), "creates", hint: "Creates seen since the feed loaded")
        statItem(model.stats.updates.formatted(), "updates", hint: "Updates seen since the feed loaded")
        statItem(model.stats.deletes.formatted(), "deletes", hint: "Deletes seen since the feed loaded")
        statItem(model.eventsPerMinute.formatted(), "/min", hint: "Arrivals over the last minute")
    }

    private func statItem(_ value: String, _ label: String, hint: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(value)
                .font(AturiFont.monoSmall)
                .monospacedDigit()
                .foregroundStyle(theme.textPrimary)
            Text(label)
                .font(AturiFont.monoSmall)
                .foregroundStyle(theme.textTertiary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(value) \(label)")
        .accessibilityHint(hint)
    }
}

/// `JetstreamRowView` before the first flush: the op pill, the collection
/// tail and DID, a preview on most rows (records without text have none)
/// and the age.
private struct JetstreamRowSkeleton: View {
    let index: Int
    let showsOp: Bool

    @Environment(\.aturiTheme) private var theme

    private static let tailWidths: [CGFloat] = [64, 48, 80, 56, 72]
    private static let didWidths: [CGFloat] = [120, 140, 100, 130, 110]

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if showsOp {
                /* A hidden glyph in the pill's font, so the pill sits on the
                   row's first baseline as the real one does. */
                Text(verbatim: "+")
                    .font(AturiFont.monoSmall)
                    .hidden()
                    .frame(width: 18, height: 18)
                    .background(theme.skeletonFill, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    SkeletonLine(AturiFont.monoSmall, width: Self.tailWidths[index % Self.tailWidths.count])
                    SkeletonLine(AturiFont.monoSmall, width: Self.didWidths[index % Self.didWidths.count])
                }
                if index % 3 != 2 {
                    SkeletonLine(AturiFont.footnote)
                }
            }
            Spacer(minLength: 4)
            SkeletonLine(AturiFont.monoSmall, width: 24)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
    }
}

/// One feed row: the op pill, the collection tail over the DID, a
/// one-line preview and the age. Tapping opens the record page when the
/// commit forms a valid AT URI; a delete of an odd rkey renders plain.
private struct JetstreamRowView: View {
    let row: JetstreamRow
    let showsOp: Bool
    let now: Date

    @Environment(\.aturiTheme) private var theme

    private var age: String {
        Formatting.relative(row.time, now: now)
    }

    private var accessibilityLabel: String {
        var label = "\(row.opTitle) in \(row.collection) by \(row.didLabel)"
        if !row.preview.isEmpty {
            label += ", \(row.preview)"
        }
        return label + ", \(age)"
    }

    var body: some View {
        if let path = row.explorerPath, let route = Route(explorePath: path) {
            NavigationLink(value: route) {
                content
            }
            .buttonStyle(.plain)
        } else {
            content
        }
    }

    private var content: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if showsOp {
                opPill
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(row.collectionTail)
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textAccent)
                        .lineLimit(1)
                    Text(row.didLabel)
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textTertiary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                if !row.preview.isEmpty {
                    Text(row.preview)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textSecondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            Text(age)
                .font(AturiFont.monoSmall)
                .foregroundStyle(theme.textTertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
    }

    /// `+` create, `~` update, `x` delete: creates in the accent so a wall
    /// of them reads green and the rarer updates and deletes stand out
    /// without shouting.
    private var opPill: some View {
        Text(row.opSymbol)
            .font(AturiFont.monoSmall)
            .foregroundStyle(row.op == .create ? theme.accentSoftFg : theme.textPrimary)
            .frame(width: 18, height: 18)
            .background(
                row.op == .create ? theme.accentSoft : theme.bgTertiary,
                in: RoundedRectangle(cornerRadius: 4, style: .continuous)
            )
            .accessibilityLabel(row.opTitle)
    }
}
