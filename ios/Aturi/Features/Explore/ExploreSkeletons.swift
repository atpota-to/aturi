import SwiftUI

/* Placeholders for the explorer pages, each laid out like the card it
   stands in for: the same padding, row heights and fonts (through
   `SkeletonLine`), so the page keeps its shape when the content lands and
   `loadingTransition` only has to fade, not jump. When a card's layout
   changes, change its placeholder here with it. */

/// `RepoProfileCard`: avatar and name, handle, a line of bio, the three
/// counts and the "Open profile in…" foot.
struct ProfileCardSkeleton: View {
    var body: some View {
        SkeletonCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 14) {
                    SkeletonCircle(size: 64)
                    VStack(alignment: .leading, spacing: 4) {
                        SkeletonLine(AturiFont.title, width: 130)
                        SkeletonLine(AturiFont.monoSmall, width: 110)
                    }
                }
                VStack(alignment: .leading, spacing: 4) {
                    SkeletonLine(AturiFont.footnote)
                    SkeletonLine(AturiFont.footnote, width: 180)
                }
                /* On a phone the three counts only share a row when
                   they're all short; established accounts stack them,
                   so the placeholder does too. */
                VStack(alignment: .leading, spacing: 6) {
                    SkeletonLine(AturiFont.footnote, width: 96)
                    SkeletonLine(AturiFont.footnote, width: 86)
                    SkeletonLine(AturiFont.footnote, width: 70)
                }
                Divider()
                SkeletonLine(AturiFont.footnote, width: 140)
            }
        }
    }
}

/// `RepoIdentityRow`: Handle, DID and PDS copy rows, then the browse row.
struct IdentityCardSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(spacing: 0) {
                copyRow(valueWidth: 120)
                Divider()
                copyRow(valueWidth: 240)
                Divider()
                copyRow(valueWidth: 190)
                Divider()
                SkeletonLine(AturiFont.footnote, width: 170)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
        }
    }

    /// `CopyRow`: the label over a mono value.
    private func copyRow(valueWidth: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            SkeletonLine(AturiFont.label, width: 50)
            SkeletonLine(AturiFont.monoSmall, width: valueWidth)
        }
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// `AccountChecksCard`: the Labels and Visibility rows.
struct ChecksCardSkeleton: View {
    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(spacing: 0) {
                row
                Divider()
                row
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
        }
    }

    private var row: some View {
        HStack(spacing: 8) {
            SkeletonLine(AturiFont.label, width: 64)
                .frame(width: 78, alignment: .leading)
            SkeletonLine(AturiFont.footnote, width: 150)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 10)
    }
}

/// A list card of records or collections: a mono key over a caption.
struct RecordRowsSkeleton: View {
    var count: Int = 6

    private static let widths: [CGFloat] = [150, 210, 120, 180, 160, 200]

    var body: some View {
        SkeletonCard(padding: 0) {
            VStack(spacing: 0) {
                ForEach(0..<max(count, 1), id: \.self) { index in
                    if index > 0 {
                        Divider()
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        SkeletonLine(AturiFont.monoSmall, width: Self.widths[index % Self.widths.count])
                        SkeletonLine(AturiFont.caption, width: 80)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }
}

/// The whole repo page before the identity resolves, in the page's own
/// order: profile card (unless hidden), identity, checks, the waypoint
/// buttons, the tab strip and the start of the collections list.
struct RepoPageSkeleton: View {
    var showsProfile: Bool = true

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            /* The profile section: the card and the "Hide rich preview"
               switch under it, 8pt apart as in `profileSection`. */
            if showsProfile {
                VStack(alignment: .leading, spacing: 8) {
                    ProfileCardSkeleton()
                    SkeletonLine(AturiFont.caption, width: 100)
                        .skeletonPulse()
                }
            }
            IdentityCardSkeleton()
            ChecksCardSkeleton()
            HStack(spacing: 8) {
                ForEach([96, 84, 104] as [CGFloat], id: \.self) { width in
                    SkeletonBar(width: width, height: 44, cornerRadius: AturiTheme.controlRadius)
                }
            }
            .skeletonPulse()
            HStack(spacing: 8) {
                ForEach([110, 84, 96, 88] as [CGFloat], id: \.self) { width in
                    SkeletonBar(width: width, height: 36)
                }
            }
            .skeletonPulse()
            RecordRowsSkeleton(count: 4)
        }
    }
}
