import SwiftUI
import AturiCore

/// The repo page's ID tab, port of `IdentityTab.tsx`: the PLC document's
/// aliases, services and keys, with the raw document behind a disclosure.
/// Takes the `IdentityModel` the owner drives so the Log tab can share
/// the same fetch.
struct IdentitySection: View {
    private struct FieldRow: Identifiable {
        let id: String
        let value: String
    }

    let model: IdentityModel

    @Environment(\.aturiTheme) private var theme

    init(model: IdentityModel) {
        self.model = model
    }

    var body: some View {
        if !model.isPlc {
            EmptyState(
                title: "Not a did:plc",
                detail: IdentityModel.identityNotPlcMessage(for: model.did),
                systemImage: "person.text.rectangle"
            )
        } else {
            LoadableView(state: model.document, retry: { model.reload() }, skeleton: { IdentitySectionSkeleton() }) { _ in
                VStack(alignment: .leading, spacing: 20) {
                    section("Also known as") {
                        if model.alsoKnownAs.isEmpty {
                            dash
                        } else {
                            ForEach(model.alsoKnownAs, id: \.self) { alias in
                                IdentifierText(alias, lineLimit: 2, font: AturiFont.monoSmall)
                                    .foregroundStyle(theme.textPrimary)
                            }
                        }
                    }
                    section("Services") {
                        if model.services.isEmpty {
                            dash
                        } else {
                            ForEach(model.services, id: \.id) { service in
                                entryCard(id: service.id, rows: [
                                    FieldRow(id: "type", value: service.type),
                                    FieldRow(id: "endpoint", value: service.serviceEndpoint),
                                ])
                            }
                        }
                    }
                    section("Verification methods") {
                        if model.verificationMethods.isEmpty {
                            dash
                        } else {
                            ForEach(model.verificationMethods, id: \.id) { method in
                                entryCard(
                                    id: method.id,
                                    rows: [FieldRow(id: "type", value: method.type)]
                                        + (method.publicKeyMultibase.map { [FieldRow(id: "key", value: $0)] } ?? [])
                                )
                            }
                        }
                    }
                    if let raw = model.rawDocumentJSON {
                        DisclosureGroup("Raw DID document") {
                            Text(raw)
                                .font(AturiFont.monoSmall)
                                .foregroundStyle(theme.textSecondary)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.top, 6)
                        }
                        .font(AturiFont.footnote)
                        .foregroundStyle(theme.textSecondary)
                    }
                }
            }
        }
    }

    private var dash: some View {
        Text("\u{2014}")
            .font(AturiFont.monoSmall)
            .foregroundStyle(theme.textTertiary)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionHeader(title)
            content()
        }
    }

    private func entryCard(id: String, rows: [FieldRow]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            IdentifierText(id, lineLimit: 2, font: AturiFont.monoSmall)
                .foregroundStyle(theme.textPrimary)
            ForEach(rows) { row in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(row.id)
                        .aturiLabel()
                        .foregroundStyle(theme.textTertiary)
                        .frame(width: 70, alignment: .leading)
                    Text(row.value)
                        .font(AturiFont.monoSmall)
                        .foregroundStyle(theme.textSecondary)
                        .textSelection(.enabled)
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground()
    }
}

/// The ID tab before the PLC document arrives: an alias, a service and a
/// key under their headings, each card with the real rows' label column.
/// Not private: the repo page draws it for the frame before the tab's
/// model exists, so the hand-over to the section is seamless.
struct IdentitySectionSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader("Also known as")
                SkeletonLine(AturiFont.monoSmall, width: 170)
                    .skeletonPulse()
            }
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader("Services")
                entryCard(id: 110, values: [190, 210])
            }
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader("Verification methods")
                entryCard(id: 120, values: [180, 220])
            }
            // The "Raw DID document" disclosure.
            SkeletonLine(AturiFont.footnote, width: 140)
                .skeletonPulse()
        }
    }

    /// `entryCard`: the entry's id over its type and value rows.
    private func entryCard(id: CGFloat, values: [CGFloat]) -> some View {
        SkeletonCard(padding: 12) {
            VStack(alignment: .leading, spacing: 6) {
                SkeletonLine(AturiFont.monoSmall, width: id)
                ForEach(values.indices, id: \.self) { index in
                    HStack(spacing: 8) {
                        SkeletonLine(AturiFont.label, width: 40)
                            .frame(width: 70, alignment: .leading)
                        SkeletonLine(AturiFont.monoSmall, width: values[index])
                    }
                }
            }
        }
    }
}
