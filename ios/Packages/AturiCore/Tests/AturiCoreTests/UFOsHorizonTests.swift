import XCTest
@testable import AturiCore

/// `UFOsClient.rollupHorizon` against the same cases as the web's
/// src/utils/__tests__/ufosHorizon.test.ts, so the app's windows end where the
/// site's do.
final class UFOsHorizonTests: XCTestCase {
    /// 2026-11-30T23:34:09Z.
    private let now = Date(timeIntervalSince1970: 1_796_081_649)
    /// 2026-11-29T06:34:12.080Z, as /meta spells it: microseconds.
    private let rollupMicros = 1_795_934_052_080_461.0

    private func iso(_ date: Date?) -> String? {
        date.map(Formatting.isoTimestamp)
    }

    func testTheCountsEndAtTheLastWholeHourTheRollUpHasReached() {
        let meta = UFOsMeta(
            consumer: .object(["jetstream": .object(["latest_cursor": .number(1_796_081_649_909_821)])]),
            storage: .object(["rollup_cursor": .number(rollupMicros)]),
            storageName: "fjall"
        )
        XCTAssertEqual(iso(UFOsClient.rollupHorizon(meta, now: now)), "2026-11-29T06:00:00.000Z")
        // Read from the consumer when storage doesn't carry it.
        let consumerOnly = UFOsMeta(
            consumer: .object(["jetstream": .object(["rollup_cursor": .number(rollupMicros)])]),
            storageName: "fjall"
        )
        XCTAssertEqual(iso(UFOsClient.rollupHorizon(consumerOnly, now: now)), "2026-11-29T06:00:00.000Z")
    }

    func testACursorAheadOfTheClockIsHeldToTheCurrentHour() {
        let ahead = (now.timeIntervalSince1970 + 3 * 3600) * 1_000_000
        let meta = UFOsMeta(storage: .object(["rollup_cursor": .number(ahead)]), storageName: "fjall")
        XCTAssertEqual(iso(UFOsClient.rollupHorizon(meta, now: now)), "2026-11-30T23:00:00.000Z")
    }

    func testNoUsableCursorIsNoHorizon() {
        XCTAssertNil(UFOsClient.rollupHorizon(nil, now: now))
        XCTAssertNil(UFOsClient.rollupHorizon(UFOsMeta(storage: .object([:]), storageName: ""), now: now))
        XCTAssertNil(UFOsClient.rollupHorizon(
            UFOsMeta(storage: .object(["rollup_cursor": .string("1795934052080461")]), storageName: ""),
            now: now
        ))
        XCTAssertNil(UFOsClient.rollupHorizon(
            UFOsMeta(storage: .object(["rollup_cursor": .number(0)]), storageName: ""),
            now: now
        ))
    }

    func testAWindowEndingAtTheHorizonAndTheOneBeforeAreTheSameLength() {
        let end = Date(timeIntervalSince1970: 1_795_932_000) // 2026-11-29T06:00:00Z
        XCTAssertEqual(UFOsClient.isoAgo(hours: 24 * 7, now: end), "2026-11-22T06:00:00.000Z")
        XCTAssertEqual(UFOsClient.isoAgo(hours: 24 * 14, now: end), "2026-11-15T06:00:00.000Z")
        XCTAssertEqual(iso(UFOsClient.hourFloor(now)), "2026-11-30T23:00:00.000Z")
    }
}
