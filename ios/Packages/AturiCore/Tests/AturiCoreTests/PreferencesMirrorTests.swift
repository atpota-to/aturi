import Foundation
import XCTest
@testable import AturiCore

/// The remote half of the web's PreferencesProvider: the storage decision's
/// two paths on sign-in, the move from the public record into the personal
/// space, and where debounced writes go.
@MainActor
final class PreferencesMirrorTests: XCTestCase {
    private struct Failure: Error {}

    /// A PDS with one public record slot and one space slot. Records every
    /// call; a write lands in its slot unless `spaceDropsWrites` is set, so
    /// the read-back can be made to fail.
    private final class FakeRemote: PreferencesRemote, @unchecked Sendable {
        enum Call: Equatable {
            case readPublic, writePublic, deletePublic, readSpace, writeSpace
        }

        private let lock = NSLock()
        private var _calls: [Call] = []
        var publicRecord: JSONValue?
        var spaceRecord: JSONValue?
        var publicReadFails = false
        var spaceReadFails = false
        var spaceWriteFails = false
        var deleteFails = false
        var spaceDropsWrites = false
        private(set) var lastSpaceWrite: JSONValue?
        private(set) var lastPublicWrite: JSONValue?

        var calls: [Call] {
            lock.lock(); defer { lock.unlock() }
            return _calls
        }

        private func log(_ call: Call) {
            lock.lock(); defer { lock.unlock() }
            _calls.append(call)
        }

        func readPublicPreferences() async throws -> JSONValue? {
            log(.readPublic)
            if publicReadFails { throw Failure() }
            return publicRecord
        }

        func writePublicPreferences(_ value: JSONValue) async throws {
            log(.writePublic)
            lastPublicWrite = value
            publicRecord = value
        }

        func deletePublicPreferences() async throws {
            log(.deletePublic)
            if deleteFails { throw Failure() }
            publicRecord = nil
        }

        func readSpacePreferences() async throws -> JSONValue? {
            log(.readSpace)
            if spaceReadFails { throw Failure() }
            return spaceRecord
        }

        func writeSpacePreferences(_ value: JSONValue) async throws {
            log(.writeSpace)
            if spaceWriteFails { throw Failure() }
            lastSpaceWrite = value
            if !spaceDropsWrites { spaceRecord = value }
        }
    }

    nonisolated(unsafe) private var suiteName = ""
    nonisolated(unsafe) private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "AturiCoreTests.mirror.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        super.tearDown()
    }

    /// 2025-09-19T10:00:00Z, so local edits are stamped mid-range.
    private static let localNow = Date(timeIntervalSince1970: 1_758_276_000)

    private func makeStore() -> PreferencesStore {
        PreferencesStore(defaults: defaults, debounce: 0, now: { Self.localNow })
    }

    private func record(_ scheme: ColorScheme, at date: String) -> JSONValue {
        var prefs = Preferences.defaults
        prefs.colorScheme = scheme
        return prefs.toRecordValue(now: Formatting.isoDate(date)!)
    }

    private let writes: Set<FakeRemote.Call> = [.writePublic, .writeSpace, .deletePublic]

    // MARK: Space mode

    func testASpaceReadErrorWritesNothingAnywhere() async {
        let store = makeStore()
        store.update { $0.colorScheme = .tide }
        let remote = FakeRemote()
        remote.spaceReadFails = true
        remote.publicRecord = record(.bloom, at: "2025-01-01T00:00:00.000Z")
        do {
            try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
            XCTFail("expected the read error to surface")
        } catch {}
        XCTAssertTrue(writes.isDisjoint(with: remote.calls), "\(remote.calls)")
        XCTAssertNotNil(remote.publicRecord)
    }

    func testAPublicReadErrorWritesNothingAnywhere() async {
        let store = makeStore()
        store.update { $0.colorScheme = .tide }
        let remote = FakeRemote()
        remote.publicReadFails = true
        do {
            try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
            XCTFail("expected the read error to surface")
        } catch {}
        XCTAssertTrue(writes.isDisjoint(with: remote.calls), "\(remote.calls)")
        XCTAssertNil(remote.spaceRecord)
    }

    func testAPublicCopyIsMovedIntoTheSpaceThenDeletedAfterReadBack() async throws {
        let store = makeStore()
        let remote = FakeRemote()
        remote.publicRecord = record(.ember, at: "2025-06-01T00:00:00.000Z")

        let report = try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)

        XCTAssertEqual(report, PreferencesSyncReport(storage: .space, publicCopyRemains: false))
        XCTAssertEqual(store.prefs.colorScheme, .ember, "the public copy was newer than a fresh install")
        XCTAssertEqual(remote.spaceRecord?["colorScheme"]?.stringValue, "ember")
        XCTAssertNil(remote.publicRecord)
        // Both first reads run in parallel; after them the order is fixed:
        // write, read back, and only then delete.
        XCTAssertEqual(Set(remote.calls.prefix(2)), [.readPublic, .readSpace])
        XCTAssertEqual(Array(remote.calls.dropFirst(2)), [.writeSpace, .readSpace, .deletePublic])
        XCTAssertFalse(remote.calls.contains(.writePublic))
    }

    func testThePublicCopyStaysWhenTheSpaceCopyDoesNotReadBack() async {
        let store = makeStore()
        let remote = FakeRemote()
        remote.publicRecord = record(.ember, at: "2025-06-01T00:00:00.000Z")
        remote.spaceDropsWrites = true
        do {
            try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
            XCTFail("expected spaceCopyDidNotReadBack")
        } catch {
            XCTAssertEqual(error as? PreferencesMirrorError, .spaceCopyDidNotReadBack)
        }
        XCTAssertFalse(remote.calls.contains(.deletePublic))
        XCTAssertNotNil(remote.publicRecord)
    }

    func testThePublicCopyStaysWhenTheSpaceWriteFails() async {
        let store = makeStore()
        let remote = FakeRemote()
        remote.publicRecord = record(.ember, at: "2025-06-01T00:00:00.000Z")
        remote.spaceWriteFails = true
        do {
            try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
            XCTFail("expected the write error")
        } catch {}
        XCTAssertFalse(remote.calls.contains(.deletePublic))
        XCTAssertFalse(remote.calls.contains(.writePublic), "no fallback to the public record")
    }

    func testAFailedDeleteIsReportedRatherThanThrown() async throws {
        let store = makeStore()
        let remote = FakeRemote()
        remote.publicRecord = record(.ember, at: "2025-06-01T00:00:00.000Z")
        remote.deleteFails = true
        let report = try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
        XCTAssertTrue(report.publicCopyRemains)
        XCTAssertEqual(remote.spaceRecord?["colorScheme"]?.stringValue, "ember")
    }

    func testTheNewestOfSpaceAndPublicWinsAndACurrentSpaceIsNotRewritten() async throws {
        let store = makeStore()
        let remote = FakeRemote()
        let space = record(.dusk, at: "2025-08-01T00:00:00.000Z")
        remote.spaceRecord = space
        remote.publicRecord = record(.ember, at: "2025-06-01T00:00:00.000Z")

        let report = try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)

        XCTAssertFalse(report.publicCopyRemains)
        XCTAssertEqual(store.prefs.colorScheme, .dusk)
        XCTAssertFalse(remote.calls.contains(.writeSpace), "the space already holds the winner")
        XCTAssertEqual(remote.spaceRecord, space)
        XCTAssertEqual(remote.calls.last, .deletePublic)
    }

    func testANewerPublicCopyFromAnUnmovedClientReplacesTheSpaceCopy() async throws {
        let store = makeStore()
        let remote = FakeRemote()
        remote.spaceRecord = record(.dusk, at: "2025-06-01T00:00:00.000Z")
        remote.publicRecord = record(.noir, at: "2025-08-01T00:00:00.000Z")
        try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
        XCTAssertEqual(store.prefs.colorScheme, .noir)
        XCTAssertEqual(remote.spaceRecord?["colorScheme"]?.stringValue, "noir")
        XCTAssertNil(remote.publicRecord)
    }

    func testNewerLocalChangesAreWrittenToTheSpace() async throws {
        let store = makeStore()
        store.update { $0.colorScheme = .tide }
        let remote = FakeRemote()
        remote.spaceRecord = record(.dusk, at: "2025-01-01T00:00:00.000Z")
        try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
        XCTAssertEqual(store.prefs.colorScheme, .tide)
        XCTAssertEqual(remote.lastSpaceWrite?["colorScheme"]?.stringValue, "tide")
        XCTAssertFalse(remote.calls.contains(.deletePublic), "there was no public copy to delete")
    }

    func testUncustomisedLocalWithNothingRemoteWritesNothing() async throws {
        let store = makeStore()
        let remote = FakeRemote()
        try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
        XCTAssertEqual(Set(remote.calls), [.readSpace, .readPublic])
    }

    func testCustomisedLocalWithNothingRemoteSeedsTheSpace() async throws {
        let store = makeStore()
        store.update { $0.colorScheme = .sol }
        let remote = FakeRemote()
        try await PreferencesMirror.reconcile(store, remote: remote, storage: .space)
        XCTAssertEqual(remote.spaceRecord?["colorScheme"]?.stringValue, "sol")
        XCTAssertNil(remote.publicRecord)
    }

    func testDebouncedWritesInSpaceModeNeverFallBackToThePublicRecord() async {
        let remote = FakeRemote()
        remote.spaceWriteFails = true
        do {
            try await PreferencesMirror.push(record(.sol, at: "2025-01-01T00:00:00.000Z"), to: remote, storage: .space)
            XCTFail("expected the write error")
        } catch {}
        XCTAssertEqual(remote.calls, [.writeSpace])
        XCTAssertNil(remote.publicRecord)
    }

    // MARK: Public mode

    func testPublicModeIsUnchangedAndNeverTouchesTheSpace() async throws {
        let store = makeStore()
        store.update { $0.colorScheme = .tide }
        let remote = FakeRemote()
        let report = try await PreferencesMirror.reconcile(store, remote: remote, storage: .publicRecord)
        XCTAssertEqual(report, PreferencesSyncReport(storage: .publicRecord))
        XCTAssertEqual(remote.calls, [.readPublic, .writePublic])
        XCTAssertEqual(remote.lastPublicWrite?["colorScheme"]?.stringValue, "tide")

        try await PreferencesMirror.push(record(.sol, at: "2025-10-01T00:00:00.000Z"), to: remote, storage: .publicRecord)
        XCTAssertEqual(remote.calls.last, .writePublic)
        XCTAssertFalse(remote.calls.contains(.readSpace) || remote.calls.contains(.writeSpace))
    }

    func testPublicModeAdoptsANewerRecordWithoutWriting() async throws {
        let store = makeStore()
        let remote = FakeRemote()
        remote.publicRecord = record(.ember, at: "2025-06-01T00:00:00.000Z")
        try await PreferencesMirror.reconcile(store, remote: remote, storage: .publicRecord)
        XCTAssertEqual(store.prefs.colorScheme, .ember)
        XCTAssertEqual(remote.calls, [.readPublic])
    }
}
