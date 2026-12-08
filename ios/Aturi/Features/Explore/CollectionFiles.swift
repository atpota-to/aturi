import AturiCore
import SwiftUI

/* The Files display: a repository's collections as a file browser, with
   namespaces (`app.bsky`) and collections as folders and a collection's
   records as files. Port of CollectionFolders.tsx, FileIcons.tsx and
   RecordFile.tsx; the List display is the tree in RepoView and the rows
   in CollectionView. */

// MARK: - The choice

/// List or Files: how the repo page draws its collections, and with them a
/// collection's records (`src/lib/explorerView.ts`). Kept on the device
/// under the web's own key rather than synced, as on the web: a phone and
/// a desk can reasonably differ.
enum CollectionsDisplay: String, CaseIterable {
    case list
    case files

    static let storageKey = "aturi.explorerCollectionsDisplay"

    var label: String {
        switch self {
        case .list: "List"
        case .files: "Files"
        }
    }
}

/// The List / Files switch, on the Collections tab and above a
/// collection's records, so either place can change it.
struct CollectionsDisplaySwitch: View {
    @AppStorage(CollectionsDisplay.storageKey) private var raw = CollectionsDisplay.list.rawValue

    var body: some View {
        /* Two marks rather than two words: it sits at the end of a row of
           filters, where it reads as the view, not as another filter. */
        AturiSegmented("Show collections as", selection: selection, options: [
            SegmentedOption(value: .list, label: "List", systemImage: "list.bullet"),
            SegmentedOption(value: .files, label: "Files", systemImage: "square.grid.2x2"),
        ])
        .fixedSize()
    }

    private var selection: Binding<CollectionsDisplay> {
        Binding {
            CollectionsDisplay(rawValue: raw) ?? .list
        } set: { display in
            withAnimation(.easeOut(duration: 0.2)) {
                raw = display.rawValue
            }
        }
    }
}

// MARK: - Glyphs

/// `FolderGlyph`'s back: the folder with its tab, drawn in the SVG's
/// 64×52 box and scaled to whatever frame it gets.
private struct FolderBackShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 2, y: 9))
        path.addArc(tangent1End: CGPoint(x: 2, y: 3), tangent2End: CGPoint(x: 8, y: 3), radius: 6)
        path.addLine(to: CGPoint(x: 21.2, y: 3))
        path.addQuadCurve(to: CGPoint(x: 25.5, y: 4.8), control: CGPoint(x: 23.7, y: 3.1))
        path.addLine(to: CGPoint(x: 27.9, y: 7.2))
        path.addQuadCurve(to: CGPoint(x: 32.2, y: 9), control: CGPoint(x: 29.7, y: 8.9))
        path.addLine(to: CGPoint(x: 56, y: 9))
        path.addArc(tangent1End: CGPoint(x: 62, y: 9), tangent2End: CGPoint(x: 62, y: 15), radius: 6)
        path.addLine(to: CGPoint(x: 62, y: 44))
        path.addArc(tangent1End: CGPoint(x: 62, y: 50), tangent2End: CGPoint(x: 56, y: 50), radius: 6)
        path.addLine(to: CGPoint(x: 8, y: 50))
        path.addArc(tangent1End: CGPoint(x: 2, y: 50), tangent2End: CGPoint(x: 2, y: 44), radius: 6)
        path.closeSubpath()
        return path.applying(svgBox(fitting: rect, box: CGSize(width: 64, height: 52)))
    }
}

/// `FolderGlyph`'s front flap.
private struct FolderFrontShape: Shape {
    func path(in rect: CGRect) -> Path {
        Path(roundedRect: CGRect(x: 2, y: 15, width: 60, height: 35), cornerRadius: 6)
            .applying(svgBox(fitting: rect, box: CGSize(width: 64, height: 52)))
    }
}

/// `FileGlyph`'s sheet, its top right corner cut for the fold, in the
/// SVG's 48×60 box.
private struct FilePageShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 5, y: 6))
        path.addArc(tangent1End: CGPoint(x: 5, y: 1), tangent2End: CGPoint(x: 10, y: 1), radius: 5)
        path.addLine(to: CGPoint(x: 29.3, y: 1))
        path.addQuadCurve(to: CGPoint(x: 32.1, y: 2.2), control: CGPoint(x: 30.9, y: 1.2))
        path.addLine(to: CGPoint(x: 41.8, y: 11.9))
        path.addQuadCurve(to: CGPoint(x: 43, y: 14.7), control: CGPoint(x: 42.9, y: 13.1))
        path.addLine(to: CGPoint(x: 43, y: 54))
        path.addArc(tangent1End: CGPoint(x: 43, y: 59), tangent2End: CGPoint(x: 38, y: 59), radius: 5)
        path.addLine(to: CGPoint(x: 10, y: 59))
        path.addArc(tangent1End: CGPoint(x: 5, y: 59), tangent2End: CGPoint(x: 5, y: 54), radius: 5)
        path.closeSubpath()
        return path.applying(svgBox(fitting: rect, box: CGSize(width: 48, height: 60)))
    }
}

/// `FileGlyph`'s folded corner.
private struct FileFoldShape: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 30, y: 1.6))
        path.addLine(to: CGPoint(x: 30, y: 10))
        path.addArc(tangent1End: CGPoint(x: 30, y: 14), tangent2End: CGPoint(x: 34, y: 14), radius: 4)
        path.addLine(to: CGPoint(x: 42.4, y: 14))
        return path.applying(svgBox(fitting: rect, box: CGSize(width: 48, height: 60)))
    }
}

private func svgBox(fitting rect: CGRect, box: CGSize) -> CGAffineTransform {
    CGAffineTransform(translationX: rect.minX, y: rect.minY)
        .scaledBy(x: rect.width / box.width, y: rect.height / box.height)
}

/// A folder: a namespace or a collection. `prefix` puts its site's icon on
/// the front, as a folder in a file browser wears its app's.
struct FolderGlyph: View {
    var prefix: String?
    var width: CGFloat = 64

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        ZStack {
            FolderBackShape().fill(theme.folderBack)
            FolderFrontShape().fill(theme.folderFront)
            FolderFrontShape().stroke(theme.folderBack, lineWidth: 1)
        }
        .frame(width: width, height: width * 52 / 64)
        .overlay(alignment: .top) {
            if let prefix {
                // Centred on the flap, 62% of the way down.
                NamespaceFavicon(prefix: prefix, size: 20)
                    .offset(y: width * 52 / 64 * 0.62 - 10)
            }
        }
        .accessibilityHidden(true)
    }
}

/// A file: one record. Its kind (the lexicon's last segment) is drawn by
/// `RecordFileTile`, since the tag may run wider than the sheet.
struct FileGlyph: View {
    var width: CGFloat = 46

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        ZStack {
            FilePageShape().fill(theme.filePage)
            FilePageShape().stroke(theme.borderStrong, lineWidth: 1.5)
            FileFoldShape().stroke(theme.borderStrong, style: StrokeStyle(lineWidth: 1.5, lineJoin: .round))
        }
        .frame(width: width, height: width * 60 / 48)
        .accessibilityHidden(true)
    }
}

/// `LexiconFavicon`: the icon of the site a namespace reverses to
/// (`app.bsky` → bsky.app), served by aturi.to's `/api/favicon`, which
/// reads the site for its declared icons. A namespace that names no site,
/// or whose icon doesn't arrive (or is an SVG, which `AsyncImage` can't
/// draw), gets a letter tile in the same slot.
struct NamespaceFavicon: View {
    let prefix: String
    var size: CGFloat = 14

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        Group {
            if let url {
                AsyncImage(url: url) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFit()
                    } else if case .failure = phase {
                        letterTile
                    } else {
                        Color.clear
                    }
                }
            } else {
                letterTile
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.22, style: .continuous))
        .accessibilityHidden(true)
    }

    private var url: URL? {
        guard let domain = NSID.appDomainFor(prefix) else { return nil }
        var components = URLComponents(url: Endpoints.aturiBase, resolvingAgainstBaseURL: false)
        components?.path = "/api/favicon"
        components?.queryItems = [URLQueryItem(name: "domain", value: domain)]
        return components?.url
    }

    private var letterTile: some View {
        let labels = prefix.split(separator: ".")
        let source = labels.count > 1 ? labels[1] : (labels.first ?? "?")
        return Text(String(source.prefix(1)).uppercased())
            .font(.system(size: size * 0.62, weight: .semibold, design: .rounded))
            .foregroundStyle(theme.textSecondary)
            .frame(width: size, height: size)
            .background(theme.bgTertiary)
    }
}

// MARK: - Tiles

/// The grid every Files view lays its tiles in: as many 104pt columns as
/// fit, as `.fx-fd-grid` does on a phone, 4pt apart.
struct FilesGrid<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 4, alignment: .top)], spacing: 4) {
            content
        }
        .padding(8)
        .frame(maxWidth: .infinity)
        .cardBackground()
    }
}

/// One tile: the glyph, then the name, an optional two-line caption and a
/// quiet detail line, centred, as `.fx-fd-tile` lays them out.
private struct FileTileLayout<Glyph: View, Meta: View>: View {
    let name: String
    var caption: String?
    var selected = false
    @ViewBuilder var glyph: Glyph
    @ViewBuilder var meta: Meta

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        VStack(spacing: 5) {
            glyph
                .padding(.bottom, 3)
            /* A zero-width space after each dot lets a long NSID wrap at its
               segments (`feed.` / `generator`) instead of cutting a word
               wherever the line runs out. */
            Text(name.replacingOccurrences(of: ".", with: ".\u{200B}"))
                .font(AturiFont.monoFont(.caption, weight: .medium))
                .foregroundStyle(theme.textPrimary)
                .multilineTextAlignment(.center)
                .lineLimit(3)
            if let caption, !caption.isEmpty {
                Text(caption)
                    .font(AturiFont.sans(.caption))
                    .foregroundStyle(theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
            }
            meta
                .font(AturiFont.sans(.caption2))
                .foregroundStyle(theme.textTertiary)
                .monospacedDigit()
        }
        .padding(EdgeInsets(top: 12, leading: 8, bottom: 10, trailing: 8))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(selected ? theme.accentSoft : Color.clear, in: shape)
        .overlay(shape.strokeBorder(selected ? theme.accentSoftBorder : Color.clear, lineWidth: 1))
        .contentShape(shape)
    }
}

/// A namespace or a collection as a folder tile.
struct FolderTile: View {
    let name: String
    let detail: String
    var prefix: String?

    var body: some View {
        FileTileLayout(name: name) {
            FolderGlyph(prefix: prefix)
        } meta: {
            Text(detail)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name), \(detail)")
    }
}

/// One record as a file (`RecordFile`): its kind tagged across the foot of
/// the sheet, its record key as the name, then what it says and when it
/// was made. `selected` is nil outside selection mode.
struct RecordFileTile: View {
    let row: CollectionRow
    let kind: String
    var selected: Bool?

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        FileTileLayout(name: row.rkey, caption: caption, selected: selected == true) {
            /* The tag may be as wide as the tile, not just the sheet, so it
               sits in a full-width stack over the glyph rather than in the
               glyph's own overlay, which would cap it at 46pt. */
            ZStack(alignment: .bottom) {
                FileGlyph()
                Text(kind)
                    .font(AturiFont.monoFont(.caption2, weight: .semibold))
                    .foregroundStyle(theme.accentSoftFg)
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .padding(.horizontal, 4)
                    .padding(.vertical, 1)
                    .background(theme.accentSoft, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    .padding(.bottom, 46 * 60 / 48 * 0.14)
            }
            .frame(maxWidth: .infinity)
        } meta: {
            if let date = row.tidDate {
                RelativeDateText(date: date)
            }
        }
        .overlay(alignment: .topLeading) {
            if let selected {
                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                    .font(AturiFont.body)
                    .foregroundStyle(selected ? theme.textAccent : theme.textTertiary)
                    .padding(8)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
    }

    /// A record with nothing to say for itself previews as its timestamp,
    /// which on a tile only repeats the date below it.
    private var caption: String {
        let preview = row.preview
        let timestamp = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?$/
        return preview.wholeMatch(of: timestamp) == nil ? preview : ""
    }

    private var accessibilityText: String {
        [row.rkey, caption].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// The last segment of an NSID: the "extension" a record's file wears.
func fileKind(of collection: String) -> String {
    collection.split(separator: ".").last.map(String.init) ?? collection
}

// MARK: - The repo's folders

/// The Collections tab as a file browser: the repo's namespaces as folders,
/// a namespace's collections as folders inside it, and a collection opening
/// on its own page with its records as files. A repository has no folders
/// of its own; these read the collections' names as paths.
///
/// Opening a namespace changes `namespace` in place rather than pushing a
/// page, as the web rewrites `?ns=` rather than navigating: the tabs and
/// the filter stay as they are, and the path bar steps back out.
///
/// The filter narrows what's shown. At the top it looks through every
/// collection rather than the namespace names, so typing `post` finds the
/// collections called that wherever they are.
struct CollectionFoldersView: View {
    let collections: [String]
    let filter: String
    let repoIdentifier: String
    let accountLabel: String
    @Binding var namespace: String?

    @Environment(\.aturiTheme) private var theme

    private struct Folder: Identifiable {
        var id: String
        var name: String
        var detail: String
        var prefix: String?
        /// The collection it opens, or nil for a namespace folder.
        var collection: String?
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let namespace {
                pathBar(namespace)
            }
            if let namespace, open == nil {
                EmptyState(title: "This repo has nothing under \(namespace).", systemImage: "folder")
            } else if folders.isEmpty {
                EmptyState(title: "Nothing here matches \(filter.trimmingCharacters(in: .whitespaces)).", systemImage: "line.3.horizontal.decrease")
            } else {
                FilesGrid {
                    ForEach(folders) { folder in
                        if let collection = folder.collection {
                            NavigationLink(value: Route.collection(repo: repoIdentifier, collection: collection)) {
                                FolderTile(name: folder.name, detail: folder.detail)
                            }
                            .buttonStyle(.plain)
                        } else {
                            Button {
                                withAnimation(.easeOut(duration: 0.2)) {
                                    namespace = folder.id
                                }
                            } label: {
                                FolderTile(name: folder.name, detail: folder.detail, prefix: folder.prefix)
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Opens the folder")
                        }
                    }
                }
            }
        }
    }

    /// Where you are, as a file browser's path bar: the account, then the
    /// folder. The account is the way back to the top.
    private func pathBar(_ namespace: String) -> some View {
        HStack(spacing: 6) {
            Button {
                withAnimation(.easeOut(duration: 0.2)) {
                    self.namespace = nil
                }
            } label: {
                HStack(spacing: 5) {
                    FolderGlyph(width: 16)
                    Text(accountLabel)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .foregroundStyle(theme.textAccent)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back to all of \(accountLabel)'s folders")
            Image(systemName: "chevron.right")
                .font(AturiFont.caption2)
                .foregroundStyle(theme.textTertiary)
                .accessibilityHidden(true)
            HStack(spacing: 5) {
                FolderGlyph(width: 16)
                Text(namespace)
                    .lineLimit(1)
                    .foregroundStyle(theme.textPrimary)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
        }
        .font(AturiFont.monoSmall)
    }

    private var namespaces: [(ns: String, items: [String])] {
        Dictionary(grouping: collections, by: Self.namespaceOf)
            .map { (ns: $0.key, items: $0.value.sorted()) }
            .sorted { $0.ns < $1.ns }
    }

    private var open: (ns: String, items: [String])? {
        guard let namespace else { return nil }
        return namespaces.first { $0.ns == namespace }
    }

    private var folders: [Folder] {
        let query = filter.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let matches = { (nsid: String) in query.isEmpty || nsid.lowercased().contains(query) }
        func collectionFolder(_ nsid: String, under: String?) -> Folder {
            var name = nsid
            if let under, nsid.count > under.count + 1 {
                name = String(nsid.dropFirst(under.count + 1))
            }
            return Folder(id: nsid, name: name, detail: "\(fileKind(of: nsid)) records", collection: nsid)
        }
        if let open {
            return open.items.filter(matches).map { collectionFolder($0, under: open.ns) }
        }
        if !query.isEmpty {
            return collections.filter(matches).sorted().map { collectionFolder($0, under: nil) }
        }
        return namespaces.map { group in
            let count = group.items.count
            return Folder(id: group.ns, name: group.ns, detail: "\(count) collection\(count == 1 ? "" : "s")", prefix: group.ns)
        }
    }

    /// `app.bsky.feed.post` → `app.bsky`. A one-segment name is its own
    /// namespace.
    static func namespaceOf(_ nsid: String) -> String {
        let segments = nsid.split(separator: ".")
        return segments.count >= 2 ? "\(segments[0]).\(segments[1])" : nsid
    }
}

// MARK: - Placeholders

/// A screenful of tiles while the collections or the first page of records
/// are on their way: the glyph's block, then the name and detail lines.
struct FilesGridSkeleton: View {
    var tiles = 9
    var folders = true

    @Environment(\.aturiTheme) private var theme

    var body: some View {
        SkeletonCard(padding: 8) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 4, alignment: .top)], spacing: 4) {
                ForEach(0..<tiles, id: \.self) { _ in
                    VStack(spacing: 5) {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(theme.skeletonFill)
                            .frame(width: folders ? 60 : 40, height: folders ? 48 : 56)
                            .frame(height: folders ? 52 : 57.5)
                            .padding(.bottom, 3)
                        SkeletonLine(AturiFont.monoFont(.caption, weight: .medium), width: 70)
                        SkeletonLine(AturiFont.sans(.caption2), width: 52)
                    }
                    .padding(EdgeInsets(top: 12, leading: 8, bottom: 10, trailing: 8))
                    .frame(maxWidth: .infinity)
                }
            }
        }
    }
}
