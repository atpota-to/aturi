import SwiftUI
import Observation
import AturiCore

/// The collection page (`/explore/{repo}/{collection}`), port of
/// `CollectionExplorer.tsx` with `CollectionEditBar.tsx`: paged rows with
/// the TID date and a preview, a search over what has been fetched,
/// oldest-first and live toggles, the singleton jump to a collection's
/// only record, and for the repo's owner a selection mode whose bulk
/// delete runs in paced applyWrites batches with Stop and a progress bar.
///
/// Records can only be deleted from your own repository, so selection
/// mode is gated on the signed-in account owning this repo. The Edit
/// button is also offered to signed-out visitors: pressing it opens the
/// sign-in sheet prefilled with this repo's handle (mirroring the record
/// page) so the owner can sign in and start managing in two taps. Only
/// someone signed in as a different account sees no button.
struct CollectionView: View {
    @State private var model: CollectionModel
    @State private var confirmingDelete = false
    @State private var showsSignIn = false

    @Environment(AppRouter.self) private var router
    @Environment(\.sessionStore) private var session
    @Environment(\.aturiTheme) private var theme
    @AppStorage(CollectionsDisplay.storageKey) private var displayRaw = CollectionsDisplay.list.rawValue

    /// Records as file tiles rather than rows, the repo page's List / Files
    /// choice carried down.
    private var files: Bool { displayRaw == CollectionsDisplay.files.rawValue }

    init(repo: String, collection: String) {
        _model = State(initialValue: CollectionModel(repo: repo, collection: collection))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ExploreBreadcrumb(identity: model.identity.value, repo: model.repo, collection: model.collection)
                switch model.identity {
                case .idle, .loading:
                    /* The controls first, as they will stand, then the
                       rows, so the page does not shift when either lands. */
                    CollectionControlsSkeleton()
                    recordsSkeleton
                case .failed(let message):
                    ExploreNotFoundPanel(
                        eyebrow: RecordModel.identityFailureEyebrow,
                        headline: RecordModel.identityFailureHeadline,
                        message: model.notFoundMessage ?? message,
                        details: message,
                        query: model.repo
                    ) {
                        model.load()
                    }
                case .loaded:
                    controls
                    if model.isEditing {
                        editBar
                    }
                    list
                }
            }
            .padding(16)
            /* The identity, then the first page, each replace a
               placeholder. */
            .loadingTransition(model.identity.phase)
            .loadingTransition(model.awaitingFirstPage)
        }
        .background(theme.bgPrimary)
        .navigationTitle(model.collection)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                /* Icons only, as on the record page: the two share one
                   Liquid Glass capsule. */
                if showsEditButton {
                    Button {
                        editTapped()
                    } label: {
                        Label(model.isEditing ? "Done" : "Edit", systemImage: model.isEditing ? "checkmark" : "pencil")
                    }
                    .disabled(model.isDeleting)
                    .accessibilityHint(editHint)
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
            await model.load().value
        }
        /* The web replaces a one-record collection with its record page;
           here the record is pushed and the listing stays underneath. */
        .onChange(of: model.singleRecordRkey) { _, rkey in
            guard let rkey else { return }
            router.open(.record(repo: model.repo, collection: model.collection, rkey: rkey))
        }
        /* Signing out mid-edit takes the affordance away; leave the mode
           with it so the checkmarks do not linger on a page that can no
           longer act on them. */
        .onChange(of: canEdit) { _, can in
            if !can, model.isEditing {
                model.exitEditing()
            }
        }
        .onDisappear {
            model.stopLive()
        }
        .sheet(isPresented: $showsSignIn) {
            SignInSheet(defaultInput: model.identity.value.map { $0.handle ?? $0.did } ?? model.repo)
        }
        .confirmationDialog(
            model.deleteConfirmationMessage,
            isPresented: $confirmingDelete,
            titleVisibility: .visible
        ) {
            Button("Confirm delete", role: .destructive) {
                deleteSelected()
            }
        }
    }

    // MARK: Ownership

    /// The signed-in account owns this repo.
    private var canEdit: Bool {
        guard let did = session.state.did, let identity = model.identity.value else { return false }
        return did == identity.did
    }

    private var showsEditButton: Bool {
        model.identity.value != nil && (canEdit || !session.state.isSignedIn)
    }

    private var editHint: String {
        if canEdit {
            return model.isEditing ? "Leaves selection mode" : "Select records to delete"
        }
        return "Sign in to manage your records"
    }

    private func editTapped() {
        if canEdit {
            model.toggleEditing()
        } else {
            showsSignIn = true
        }
    }

    private var shareURL: URL? {
        URL(string: Endpoints.aturiBase.absoluteString + model.sharePath)
    }

    // MARK: Controls

    private var controls: some View {
        @Bindable var model = model
        return VStack(alignment: .leading, spacing: 8) {
            /* "Newest first" and "Oldest first" pushed the row past an
               iPhone's width. The short labels fit on one line there, and
               the stacked fallback covers large text sizes. */
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    controlButtons
                    Spacer(minLength: 0)
                }
                VStack(alignment: .leading, spacing: 8) { controlButtons }
            }
            ExploreFilterField("Search records", text: $model.filter, label: "Search records in this collection")
            HStack(spacing: 8) {
                Text(model.countLabel)
                    .font(AturiFont.monoSmall)
                    .foregroundStyle(theme.textTertiary)
                Spacer(minLength: 0)
                CollectionsDisplaySwitch()
            }
        }
    }

    /// Live, sort order and Lexicon, laid out by `controls` in a row or a
    /// column, whichever fits.
    @ViewBuilder
    private var controlButtons: some View {
        Button {
            model.toggleLive()
        } label: {
            Label("Live", systemImage: model.isLive ? "pause.fill" : "play.fill")
                .lineLimit(1)
                .foregroundStyle(model.isLive ? theme.textAccent : theme.textPrimary)
        }
        .buttonStyle(.aturiSecondary)
        .accessibilityLabel(model.isLive ? "Pause live stream" : "Stream new records as they arrive")
        Button {
            model.setReverse(!model.reverse)
        } label: {
            Label {
                /* Both words are laid out and only one shows, so the
                   button keeps the wider one's width and the Lexicon
                   button beside it doesn't shift when the order flips. */
                ZStack {
                    Text("Newest")
                        .opacity(model.reverse ? 0 : 1)
                        .accessibilityHidden(model.reverse)
                    Text("Oldest")
                        .opacity(model.reverse ? 1 : 0)
                        .accessibilityHidden(!model.reverse)
                }
            } icon: {
                Image(systemName: "arrow.up.arrow.down")
            }
            .lineLimit(1)
        }
        .buttonStyle(.aturiSecondary)
        .accessibilityLabel(model.reverse ? "Oldest first" : "Newest first")
        .accessibilityHint("Flips the listing order")
        /* The web's Lexicon button: this collection's usage across
           the network, on the lexicon's own page. */
        NavigationLink(value: Route.lexicon(nsid: model.collection)) {
            Label("Lexicon", systemImage: "book")
                .lineLimit(1)
        }
        .buttonStyle(.aturiSecondary)
        .accessibilityHint("This collection's lexicon and its usage across the network")
    }

    /// Port of `CollectionEditBar`: Select / Deselect, the running count,
    /// and the delete affordance, which walks through delete, confirm and
    /// in-flight (progress bar + Stop).
    private var editBar: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Button("Select") {
                    model.selectAllVisible()
                }
                .buttonStyle(.aturiSecondary)
                .disabled(model.visibleRows.isEmpty || model.allVisibleSelected || model.isDeleting)
                .accessibilityLabel("Select all visible records")
                Button("Deselect") {
                    model.deselectAll()
                }
                .buttonStyle(.aturiSecondary)
                .disabled(model.selectedCount == 0 || model.isDeleting)
                .accessibilityLabel("Deselect all records")
                Text("\(model.selectedCount) selected")
                    .font(AturiFont.footnote)
                    .monospacedDigit()
                    .foregroundStyle(theme.textTertiary)
                Spacer(minLength: 0)
                if !model.isDeleting {
                    Button {
                        confirmingDelete = true
                    } label: {
                        Image(systemName: "trash")
                            .foregroundStyle(theme.danger)
                    }
                    .buttonStyle(.aturiSecondary)
                    .disabled(model.selectedCount == 0 || !session.deleteAccess)
                    .accessibilityLabel(deleteLabel)
                }
            }
            if model.isDeleting, let progress = model.deleteProgress {
                HStack(spacing: 10) {
                    ProgressView(value: progress.fraction)
                        .tint(theme.danger)
                        .accessibilityLabel(progress.accessibilityLabel)
                    Text(progress.label)
                        .font(AturiFont.monoSmall)
                        .monospacedDigit()
                        .foregroundStyle(theme.textSecondary)
                    Button("Stop") {
                        model.stopDelete()
                    }
                    .buttonStyle(.aturiSecondary)
                    .accessibilityHint("Stops after the current batch")
                }
                if let status = model.deleteStatusLabel {
                    Text(status)
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textSecondary)
                }
            }
            if !session.deleteAccess {
                Text("This sign-in cannot delete records. Sign out and back in to grant it.")
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.textTertiary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let error = model.deleteError {
                Text(error)
                    .font(AturiFont.footnote)
                    .foregroundStyle(theme.danger)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel("Error: \(error)")
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
    }

    private var deleteLabel: String {
        let count = model.selectedCount
        guard count > 0 else { return "Delete selected records" }
        return "Delete \(count) selected record\(count == 1 ? "" : "s")"
    }

    private func deleteSelected() {
        let collection = model.collection
        model.deleteSelected { [session] rkeys in
            try await session.applyWrites(deletes: rkeys, collection: collection)
        }
    }

    // MARK: List

    @ViewBuilder
    private var list: some View {
        if let error = model.pageError {
            ErrorPanel(message: error) {
                if model.rows.isEmpty {
                    model.load()
                } else {
                    model.loadMore()
                }
            }
        }
        if model.awaitingFirstPage {
            recordsSkeleton
        } else if model.isEmpty {
            EmptyState(title: "No records in this collection.", systemImage: "tray")
        } else if let message = model.noMatchMessage {
            EmptyState(title: message, systemImage: "line.3.horizontal.decrease")
        } else if files {
            let kind = fileKind(of: model.collection)
            FilesGrid {
                ForEach(model.visibleRows) { row in
                    recordLink(row) { selected in
                        RecordFileTile(row: row, kind: kind, selected: selected)
                    }
                }
            }
        } else {
            LazyVStack(spacing: 0) {
                ForEach(Array(model.visibleRows.enumerated()), id: \.element.id) { index, row in
                    recordLink(row) { selected in
                        rowView(row, selected: selected)
                    }
                    .striped(index, theme: theme)
                    Divider()
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: AturiTheme.cardRadius, style: .continuous))
            .cardBackground()
        }
        /* The web's records foot: how much is in, and Load more while the
           PDS holds more. The label stays put; only a spinner joins it. */
        if let footer = model.footerLabel {
            HStack(spacing: 10) {
                Text(footer)
                    .font(AturiFont.footnote)
                    .monospacedDigit()
                    .foregroundStyle(theme.textTertiary)
                Spacer(minLength: 0)
                if model.canLoadMore {
                    Button {
                        model.loadMore()
                    } label: {
                        HStack(spacing: 6) {
                            if model.isLoadingPage {
                                ProgressView()
                                    .controlSize(.small)
                            }
                            Text("Load more")
                        }
                    }
                    .buttonStyle(.aturiSecondary)
                    .disabled(model.isLoadingPage)
                    .accessibilityHint("Fetches the next \(CollectionModel.recordsPerPage) records")
                }
            }
        }
    }

    /// The placeholder for the records, rows or tiles as they'll land.
    @ViewBuilder
    private var recordsSkeleton: some View {
        if files {
            FilesGridSkeleton(folders: false)
        } else {
            CollectionRowsSkeleton()
        }
    }

    /// A record as a row or a tile: a link to its page while browsing, a
    /// selection toggle while editing. `content` gets the selection state,
    /// nil outside selection mode.
    @ViewBuilder
    private func recordLink<Content: View>(_ row: CollectionRow, @ViewBuilder content: (Bool?) -> Content) -> some View {
        if model.isEditing {
            Button {
                model.toggleSelected(row.uri)
            } label: {
                content(model.isSelected(row.uri))
            }
            .buttonStyle(.plain)
            .disabled(model.isDeleting)
            .accessibilityAddTraits(model.isSelected(row.uri) ? AccessibilityTraits.isSelected : AccessibilityTraits())
            .accessibilityHint("Toggles selection")
        } else {
            NavigationLink(value: Route.record(repo: model.repo, collection: model.collection, rkey: row.rkey)) {
                content(nil)
            }
            .buttonStyle(.plain)
        }
    }

    /// One row; `selected` is nil outside selection mode, where the row
    /// carries no checkbox.
    private func rowView(_ row: CollectionRow, selected: Bool?) -> some View {
        HStack(alignment: .top, spacing: 12) {
            if let selected {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .font(AturiFont.body)
                    .foregroundStyle(selected ? theme.textAccent : theme.textTertiary)
                    .padding(.top, 1)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                /* The rkey is the record's identity, so a long one wraps
                   rather than losing its tail to an ellipsis. */
                Text(row.rkey)
                    .font(AturiFont.monoSmall)
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(2)
                if let date = row.tidDate {
                    RelativeDateText(date: date)
                        .font(AturiFont.caption2)
                        .foregroundStyle(theme.textTertiary)
                }
            }
            .frame(minWidth: 100, maxWidth: 160, alignment: .leading)
            Text(row.preview)
                .font(AturiFont.footnote)
                .foregroundStyle(theme.textSecondary)
                .lineLimit(2)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

// MARK: Placeholders

/* Each laid out like what it stands in for, as in ExploreSkeletons.swift:
   change one with the other. */

/// `controls`: the Live, order and Lexicon buttons in their row, the
/// search field, the count line.
private struct CollectionControlsSkeleton: View {
    @Environment(\.aturiTheme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                ControlBlockSkeleton(font: AturiFont.sans(.body, weight: .medium), width: 78, verticalPadding: 10)
                ControlBlockSkeleton(font: AturiFont.sans(.body, weight: .medium), width: 112, verticalPadding: 10)
                ControlBlockSkeleton(font: AturiFont.sans(.body, weight: .medium), width: 110, verticalPadding: 10)
                Spacer(minLength: 0)
            }
            ControlBlockSkeleton(font: AturiFont.monoSmall, width: nil, verticalPadding: 8)
            // The count, and the List / Files switch across from it.
            HStack(spacing: 8) {
                SkeletonLine(AturiFont.monoSmall, width: 120)
                Spacer(minLength: 0)
                CollectionsDisplaySwitch()
                    .hidden()
                    .overlay(RoundedRectangle(cornerRadius: AturiTheme.controlRadius, style: .continuous).fill(theme.skeletonFill))
            }
        }
        .skeletonPulse()
    }
}

/// A button or field that has not arrived: as tall as one line of `font`
/// plus the control's padding, so it follows Dynamic Type like the real
/// one. `width` nil fills the row.
private struct ControlBlockSkeleton: View {
    let font: Font
    let width: CGFloat?
    let verticalPadding: CGFloat

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        Text(verbatim: "Ag")
            .font(font)
            .hidden()
            .padding(.vertical, verticalPadding)
            .frame(maxWidth: width ?? .infinity, alignment: .leading)
            .frame(width: width)
            .background(
                theme.skeletonFill,
                in: RoundedRectangle(cornerRadius: AturiTheme.controlRadius, style: .continuous)
            )
            .accessibilityHidden(true)
    }
}

/// The records card: per row the rkey over its date in the left column,
/// two lines of preview beside it, a divider under each as in `list`.
private struct CollectionRowsSkeleton: View {
    var count: Int = 8

    private static let previewWidths: [CGFloat] = [120, 160, 90, 140, 70, 150]

    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(spacing: 0) {
                ForEach(0..<count, id: \.self) { index in
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            SkeletonLine(AturiFont.monoSmall, width: 104)
                            SkeletonLine(AturiFont.caption2, width: 56)
                        }
                        .frame(minWidth: 100, maxWidth: 160, alignment: .leading)
                        VStack(alignment: .leading, spacing: 0) {
                            SkeletonLine(AturiFont.footnote)
                            SkeletonLine(AturiFont.footnote, width: Self.previewWidths[index % Self.previewWidths.count])
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    Divider()
                }
            }
        }
    }
}
