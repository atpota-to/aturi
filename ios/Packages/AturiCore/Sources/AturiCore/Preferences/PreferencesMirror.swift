import Foundation

// Port of the remote half of src/components/PreferencesProvider.tsx: where a
// signed-in account's preferences are synced, the reconciliation on sign-in,
// and the move from the public record into a personal space. The store keeps
// the local half (PreferencesStore.swift); the app's session layer supplies
// the network calls through `PreferencesRemote` and owns the status UI.

/// Where signed-in preferences are synced. `space` is a personal space only
/// the account can read; `publicRecord` is an ordinary repo record anyone can
/// read, which is why the settings screen says so when this is where sync goes.
public enum PreferencesStorage: String, Hashable, Sendable {
    case space
    case publicRecord = "public"

    /// The storage decision: the space when the granted scope lets the app
    /// use one (`Scopes.hasPreferencesSpaceScope`), the public record
    /// otherwise. Sessions granted before the space scope existed keep
    /// working on the public record until the person signs in again.
    public static func decide(grantedScope: String?) -> PreferencesStorage {
        Scopes.hasPreferencesSpaceScope(grantedScope) ? .space : .publicRecord
    }
}

/// The calls the mirror makes against the account's PDS. `AuthenticatedPDS`
/// is the real one; the app wraps it so each call refreshes an expired token
/// first, and tests substitute a recorder.
public protocol PreferencesRemote: Sendable {
    /// The public `to.aturi.actor.preferences/self` value; nil only for
    /// `RecordNotFound`.
    func readPublicPreferences() async throws -> JSONValue?
    func writePublicPreferences(_ value: JSONValue) async throws
    func deletePublicPreferences() async throws
    /// The personal-space copy; nil only for a missing space, repo or record.
    func readSpacePreferences() async throws -> JSONValue?
    /// Creates the space when it does not exist yet.
    func writeSpacePreferences(_ value: JSONValue) async throws
}

extension AuthenticatedPDS: PreferencesRemote {
    public func readPublicPreferences() async throws -> JSONValue? {
        try await readPreferencesRecord()
    }

    public func writePublicPreferences(_ value: JSONValue) async throws {
        _ = try await writePreferencesRecord(value)
    }

    public func deletePublicPreferences() async throws {
        try await deletePublicPreferencesRecord()
    }

    public func readSpacePreferences() async throws -> JSONValue? {
        try await readPreferencesFromSpace()
    }

    public func writeSpacePreferences(_ value: JSONValue) async throws {
        try await writePreferencesToSpace(value)
    }
}

/// What a sign-in reconciliation left behind, for the settings screen.
public struct PreferencesSyncReport: Hashable, Sendable {
    public var storage: PreferencesStorage
    /// A public copy is still on the PDS after moving to a space: the
    /// session could not delete it (most likely the Delete permission was
    /// unticked).
    public var publicCopyRemains: Bool

    public init(storage: PreferencesStorage, publicCopyRemains: Bool = false) {
        self.storage = storage
        self.publicCopyRemains = publicCopyRemains
    }
}

public enum PreferencesMirrorError: Error, Equatable {
    /// The space copy was written but did not read back, so the public copy
    /// was left where it was rather than risk the account having neither.
    case spaceCopyDidNotReadBack
}

@MainActor
public enum PreferencesMirror {
    /// Reconcile the store with the PDS on sign-in (or launch).
    ///
    /// Public mode is the provider's original path: a missing record leaves
    /// local standing and pushes it up when it carries customisation; an
    /// existing record wins when it is at least as new, otherwise local is
    /// pushed if the two differ.
    ///
    /// Space mode reads both copies in parallel. If either read fails for a
    /// reason other than "not there", nothing is written anywhere: falling
    /// back to the public record on a transient error would publish settings
    /// the person chose to keep private. Otherwise the newest of space,
    /// public and local wins (local counts against a remote copy by
    /// `updatedAt`, and on its own only when it carries customisation), the
    /// winner is written to the space unless the space already holds it, and
    /// a public copy, if there was one, is deleted only after the space copy
    /// reads back. The public copy is folded in on every sign-in rather than
    /// once, because a client that has not moved yet may write it again.
    ///
    /// Throws on any read or write failure; the store keeps whatever it had
    /// adopted before the failure.
    @discardableResult
    public static func reconcile(
        _ store: PreferencesStore,
        remote: some PreferencesRemote,
        storage: PreferencesStorage
    ) async throws -> PreferencesSyncReport {
        switch storage {
        case .publicRecord:
            let value = try await remote.readPublicPreferences()
            let outcome = store.load(fromRemote: value.map { Preferences(recordValue: $0) })
            if case .keptLocal(pushToRemote: true) = outcome {
                try await remote.writePublicPreferences(store.prefs.toRecordValue())
            }
            return PreferencesSyncReport(storage: .publicRecord)

        case .space:
            async let spaceRead = remote.readSpacePreferences()
            async let publicRead = remote.readPublicPreferences()
            let (spaceValue, publicValue) = try await (spaceRead, publicRead)
            let space = spaceValue.map { Preferences(recordValue: $0) }
            let pub = publicValue.map { Preferences(recordValue: $0) }

            var newestRemote = space
            if let pub {
                newestRemote = newestRemote.map { Preferences.pickNewer($0, pub) } ?? pub
            }
            let winning: Preferences?
            switch store.load(fromRemote: newestRemote) {
            case .adoptedRemote:
                winning = newestRemote
            case .keptLocal(let push):
                winning = newestRemote == nil && !push ? nil : store.prefs
            }

            var spaceIsCurrent = false
            if let space, let winning {
                spaceIsCurrent = Preferences.preferencesAreEqual(space, winning)
            }
            if let winning, !spaceIsCurrent {
                try await remote.writeSpacePreferences(winning.toRecordValue())
            }

            var report = PreferencesSyncReport(storage: .space)
            if pub != nil {
                /* Read the space copy back before removing the public one, so a
                   write the host acknowledged but did not keep cannot leave the
                   account with no copy at all. */
                guard try await remote.readSpacePreferences() != nil else {
                    throw PreferencesMirrorError.spaceCopyDidNotReadBack
                }
                do {
                    try await remote.deletePublicPreferences()
                } catch {
                    report.publicCopyRemains = true
                }
            }
            return report
        }
    }

    /// One debounced write to wherever sync goes. The space path never falls
    /// back to the public record: that would undo the move silently and
    /// publish settings the person chose to keep private.
    public static func push(
        _ value: JSONValue,
        to remote: some PreferencesRemote,
        storage: PreferencesStorage
    ) async throws {
        switch storage {
        case .space:
            try await remote.writeSpacePreferences(value)
        case .publicRecord:
            try await remote.writePublicPreferences(value)
        }
    }
}
