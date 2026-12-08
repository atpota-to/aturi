import SwiftUI
import AturiCore

/// The repo page's Log tab, port of `AuditTab.tsx`: PLC operations newest
/// first, each with the diff against the operation before it and the raw
/// operation behind a disclosure.
struct AuditSection: View {
    let model: IdentityModel

    @Environment(\.aturiTheme) private var theme

    init(model: IdentityModel) {
        self.model = model
    }

    var body: some View {
        if !model.isPlc {
            EmptyState(title: IdentityModel.auditNotPlcMessage, systemImage: "clock.arrow.circlepath")
        } else {
            LoadableView(state: model.auditLog, retry: { model.reload() }, skeleton: { AuditSectionSkeleton() }) { _ in
                if model.hasNoOperations {
                    EmptyState(title: IdentityModel.noOperationsMessage, systemImage: "clock.arrow.circlepath")
                } else {
                    VStack(spacing: 10) {
                        ForEach(model.auditEntries) { entry in
                            entryCard(entry)
                        }
                    }
                }
            }
        }
    }

    private func entryCard(_ entry: PlcAuditEntryView) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                /* The web shows the operation type as a lowercase pill;
                   aturiLabel's uppercase tracking turned plc_operation
                   into a shouted, hard-to-read heading. */
                Chip(entry.type, style: .accent)
                if entry.isNullified {
                    Chip("nullified", style: .danger)
                }
                Spacer(minLength: 8)
                if let date = entry.timestamp {
                    Text(date, format: .dateTime.year().month(.abbreviated).day().hour().minute())
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textTertiary)
                } else {
                    Text(entry.createdAt)
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textTertiary)
                }
            }
            if !entry.changes.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(entry.changes.enumerated()), id: \.offset) { _, change in
                        Text(change)
                            .font(AturiFont.monoSmall)
                            .foregroundStyle(theme.textSecondary)
                            .textSelection(.enabled)
                    }
                }
            }
            DisclosureGroup("Raw operation") {
                Text(entry.rawJSON)
                    .font(AturiFont.monoSmall)
                    .foregroundStyle(theme.textSecondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 6)
            }
            .font(AturiFont.footnote)
            .foregroundStyle(theme.textTertiary)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
        /* The web marks each entry with an accent rule on its left edge. */
        .overlay(alignment: .leading) {
            RoundedRectangle(cornerRadius: 1.5)
                .fill(theme.accent)
                .frame(width: 3)
                .padding(.vertical, 10)
        }
    }
}

/// The Log tab before the audit log arrives: entry cards with the type
/// pill and timestamp, a line or two of changes and the raw disclosure.
/// Not private: the repo page draws it for the frame before the tab's
/// model exists.
struct AuditSectionSkeleton: View {
    /// Widths of each entry's change lines.
    private static let entries: [[CGFloat]] = [[200, 160], [180], [220]]

    var body: some View {
        VStack(spacing: 10) {
            ForEach(Self.entries.indices, id: \.self) { index in
                SkeletonCard(padding: 12) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            // The type `Chip`: a caption line in 4pt of padding.
                            SkeletonLine(AturiFont.label, width: 92)
                                .padding(.vertical, 4)
                            Spacer(minLength: 8)
                            SkeletonLine(AturiFont.monoSmall, width: 120)
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            ForEach(Self.entries[index], id: \.self) { width in
                                SkeletonLine(AturiFont.monoSmall, width: width)
                            }
                        }
                        SkeletonLine(AturiFont.footnote, width: 110)
                    }
                }
            }
        }
    }
}
