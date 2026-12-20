import XCTest
@testable import AturiCore

final class ScopesTests: XCTestCase {
    /// Pinned against `IOS_METADATA_SCOPE` in `src/lib/__tests__/iosApp.test.ts`.
    /// If either side changes, the other must, or sign-in fails PAR
    /// validation with an unknown-scope error.
    func testMetadataScopeMatchesTheWebPin() {
        XCTAssertEqual(
            Scopes.metadataScope,
            "atproto rpc:*?aud=did:web:api.bsky.app%23bsky_appview repo:*?action=create repo:*?action=update repo:*?action=delete blob:*/* space:to.aturi.preferences?collection=to.aturi.actor.preferences&manage=create"
        )
    }

    func testBaseScopeIsAtprotoPlusAppViewRPC() {
        XCTAssertEqual(Scopes.baseScope, "atproto rpc:*?aud=did:web:api.bsky.app%23bsky_appview")
        XCTAssertTrue(Scopes.baseScope.hasPrefix("atproto "))
    }

    func testTableHasTheWriteRowsThenPrivateSettingsInPickerOrder() {
        XCTAssertEqual(Scopes.granular.map(\.id), [.create, .update, .delete, .blob, .preferences])
        XCTAssertEqual(Scopes.granular.map(\.scope), [
            "repo:*?action=create", "repo:*?action=update", "repo:*?action=delete", "blob:*/*",
            "space:to.aturi.preferences?collection=to.aturi.actor.preferences&manage=create",
        ])
        XCTAssertEqual(Scopes.granular.map(\.label), ["Create", "Update", "Delete", "Upload", "Sync settings privately"])
        XCTAssertTrue(Scopes.granular.allSatisfy(\.defaultOn))
        // The only space token is the narrow one for this app's own settings;
        // the web's generic explorer space rows never reach the iOS metadata.
        XCTAssertEqual(Scopes.granular.filter { $0.scope.hasPrefix("space:") }.map(\.id), [.preferences])
        XCTAssertEqual(Scopes.spaceScopeIds, [.preferences])
    }

    func testDefaultsLeaveOutThePrivateSettingsRowUntilTheServerHasSpaces() {
        XCTAssertEqual(Scopes.defaultScopeIds, [.create, .update, .delete, .blob])
        XCTAssertEqual(Scopes.defaultScopeIds(spacesServer: false), Scopes.defaultScopeIds)
        XCTAssertEqual(Scopes.defaultScopeIds(spacesServer: true), Set(ScopeId.allCases))
        XCTAssertEqual(Scopes.allScopeIds, Set(ScopeId.allCases))
    }

    func testPickerShowsThePrivateSettingsRowOnlyOnASpacesServer() {
        XCTAssertEqual(Scopes.pickerScopes(spacesServer: nil).map(\.id), [.create, .update, .delete, .blob])
        XCTAssertEqual(Scopes.pickerScopes(spacesServer: false).map(\.id), [.create, .update, .delete, .blob])
        XCTAssertEqual(Scopes.pickerScopes(spacesServer: true).map(\.id), [.create, .update, .delete, .blob, .preferences])
    }

    func testASpaceRowIsNeverRequestedFromAServerWithoutSpaces() {
        let all = Set(ScopeId.allCases)
        XCTAssertEqual(Scopes.requestedScopeIds(all, spacesServer: false), [.create, .update, .delete, .blob])
        XCTAssertEqual(Scopes.requestedScopeIds(all, spacesServer: true), all)
        // Without spaces the request is byte-identical to the pre-spaces one.
        XCTAssertFalse(Scopes.buildScopeString(Scopes.requestedScopeIds(all, spacesServer: false)).contains("space:"))
    }

    func testBuildScopeStringWithEverythingEqualsTheMetadataScope() {
        // The runtime request must be a subset of the metadata string; with
        // every row ticked it is the same string.
        XCTAssertEqual(Scopes.buildScopeString(Scopes.defaultScopeIds(spacesServer: true)), Scopes.metadataScope)
    }

    func testBuildScopeStringFollowsTableOrderNotSelectionOrder() {
        XCTAssertEqual(
            Scopes.buildScopeString([.blob, .create]),
            "atproto rpc:*?aud=did:web:api.bsky.app%23bsky_appview repo:*?action=create blob:*/*"
        )
    }

    func testBuildScopeStringWithNothingSelectedIsTheBaseScope() {
        XCTAssertEqual(Scopes.buildScopeString([]), Scopes.baseScope)
    }

    func testEveryRuntimeTokenIsDeclaredInTheMetadata() {
        let declared = Set(Scopes.metadataScope.split(separator: " "))
        for selection in [Set<ScopeId>([.create]), [.update, .delete], [.blob], Scopes.allScopeIds] {
            for token in Scopes.buildScopeString(selection).split(separator: " ") {
                XCTAssertTrue(declared.contains(token), "\(token) is not advertised")
            }
        }
    }

    func testGrantedScopeIdsReadsBackTheTokenScopeClaim() {
        XCTAssertEqual(
            Scopes.grantedScopeIds(from: "atproto rpc:*?aud=did:web:api.bsky.app%23bsky_appview repo:*?action=create blob:*/*"),
            [.create, .blob]
        )
        XCTAssertEqual(Scopes.grantedScopeIds(from: "atproto"), [])
        XCTAssertEqual(Scopes.grantedScopeIds(from: nil), [])
        XCTAssertEqual(Scopes.grantedScopeIds(from: ""), [])
        // A narrowed or rewritten token is not a granted row.
        XCTAssertEqual(Scopes.grantedScopeIds(from: "atproto repo:app.bsky.feed.post?action=create"), [])
    }

    /// The granted form of the preferences token comes back with `authority`
    /// resolved to the account's DID, which the provider may percent-encode.
    private let grantedPreferences =
        "atproto space:to.aturi.preferences?authority=did%3Aplc%3Aexample&collection=to.aturi.actor.preferences&manage=create"

    func testPrivateSettingsGrantIsRecognisedOnceGranted() {
        XCTAssertTrue(Scopes.hasPreferencesSpaceScope(grantedPreferences))
        XCTAssertTrue(Scopes.hasPreferencesSpaceScope(
            "atproto space:to.aturi.preferences?authority=did:plc:example&collection=to.aturi.actor.preferences&manage=create"
        ))
        XCTAssertTrue(Scopes.hasPreferencesSpaceScope(Scopes.buildScopeString([.preferences])))
        // The web's generic write and manage rows together cover the same ground.
        XCTAssertTrue(Scopes.hasPreferencesSpaceScope(
            "atproto space:*?authority=*&collection=*&action=create&action=update&action=delete space:*?authority=*&action=read_self&manage=create&manage=update&manage=delete"
        ))
        XCTAssertFalse(Scopes.hasPreferencesSpaceScope(
            "atproto space:*?authority=*&collection=*&action=create&action=update&action=delete"
        ))
        XCTAssertFalse(Scopes.hasPreferencesSpaceScope("atproto repo:*?action=create"))
        XCTAssertFalse(
            Scopes.hasPreferencesSpaceScope("atproto space:to.aturi.preferences?collection=to.aturi.actor.preferences"),
            "without manage=create the space cannot be brought into being"
        )
        XCTAssertFalse(Scopes.hasPreferencesSpaceScope(
            "atproto space:to.aturi.preferences?collection=to.aturi.actor.preferences&action=read&manage=create"
        ), "read-only on the collection cannot write the settings")
        XCTAssertFalse(Scopes.hasPreferencesSpaceScope(
            "atproto space:com.example.other?collection=to.aturi.actor.preferences&manage=create"
        ), "another space type is not this app's settings space")
        XCTAssertFalse(Scopes.hasPreferencesSpaceScope(nil))
    }

    func testGrantedPrivateSettingsRowIsReadByMeaningNotByString() {
        XCTAssertEqual(
            Scopes.grantedScopeIds(from: grantedPreferences + " repo:*?action=delete"),
            [.preferences, .delete]
        )
    }

    func testSpaceTokenParamsAreDecodedLikeURLSearchParams() {
        let parsed = Scopes.parseSpaceToken("space:to.aturi.preferences?authority=did%3Aplc%3Aabc&collection=a.b&collection=c.d&manage=create")
        XCTAssertEqual(parsed.type, "to.aturi.preferences")
        XCTAssertEqual(parsed.params["authority"], ["did:plc:abc"])
        XCTAssertEqual(parsed.params["collection"], ["a.b", "c.d"])
        XCTAssertEqual(Scopes.parseSpaceToken("space:*").type, "*")
        XCTAssertEqual(Scopes.parseSpaceToken("space:*").params, [:])
    }

    func testScopeNamesTheSameSpaceAndCollectionTheSettingsAreStoredIn() {
        // If these drifted, sign-in would grant one space and sync would
        // write to another.
        XCTAssertEqual(Scopes.preferencesSpaceType, AuthenticatedPDS.preferencesSpaceType)
        XCTAssertEqual(Scopes.preferencesCollection, AuthenticatedPDS.preferencesCollection)
        XCTAssertTrue(Scopes.preferencesSpaceScope.hasPrefix("space:\(AuthenticatedPDS.preferencesSpaceType)?"))
    }

    func testStorageDecisionFollowsTheGrantedScope() {
        XCTAssertEqual(PreferencesStorage.decide(grantedScope: grantedPreferences), .space)
        // A session granted before the space scope existed stays public until
        // the person signs in again.
        XCTAssertEqual(PreferencesStorage.decide(grantedScope: Scopes.buildScopeString(Scopes.defaultScopeIds)), .publicRecord)
        XCTAssertEqual(PreferencesStorage.decide(grantedScope: nil), .publicRecord)
    }

    func testHasBaseScope() {
        XCTAssertTrue(Scopes.hasBaseScope("atproto"))
        XCTAssertTrue(Scopes.hasBaseScope("repo:*?action=create atproto"))
        XCTAssertFalse(Scopes.hasBaseScope("atprotocol"))
        XCTAssertFalse(Scopes.hasBaseScope(nil))
        XCTAssertFalse(Scopes.hasBaseScope(""))
    }

    func testScopeIdRawValuesMatchTheWebIds() {
        XCTAssertEqual(ScopeId.allCases.map(\.rawValue), ["create", "update", "delete", "blob", "preferences"])
    }
}
