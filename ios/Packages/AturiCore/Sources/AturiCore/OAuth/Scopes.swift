import Foundation

/// The granular OAuth scopes the sign-in picker offers, port of
/// `src/lib/oauth/scopes.ts`. Of the web's five permissioned-data (`space:`)
/// rows only `preferences` is here: the app has no explorer UI for spaces, so
/// its metadata never advertises the four generic ones and the runtime
/// request can never include one (`src/lib/iosApp.ts`).
public enum ScopeId: String, Codable, CaseIterable, Sendable, Hashable {
    case create
    case update
    case delete
    case blob
    case preferences
}

public struct GranularScope: Identifiable, Sendable, Hashable {
    public let id: ScopeId
    /// The exact token that goes on the wire. Never hand-copied elsewhere:
    /// the declared-vs-requested check at the authorization server is a
    /// byte-exact membership test against the metadata string.
    public let scope: String
    public let label: String
    public let hint: String
    /// Whether the picker ticks this row when it opens. The write-side
    /// actions have always defaulted on, and so does `preferences`, but only
    /// once the account's PDS is known to serve spaces (`defaultScopeIds(spacesServer:)`).
    public let defaultOn: Bool

    public init(id: ScopeId, scope: String, label: String, hint: String, defaultOn: Bool = true) {
        self.id = id
        self.scope = scope
        self.label = label
        self.hint = hint
        self.defaultOn = defaultOn
    }
}

public enum Scopes {
    /// Reads from the Bluesky AppView (profile lookups, viewer state, post
    /// threads) go through the user's PDS, which requires an explicit `rpc:`
    /// grant before it proxies the call with a user-identifying service-auth
    /// token. `lxm` must be a literal `*` or a full NSID (prefix wildcards are
    /// dropped during scope normalization) and the `#` in the audience DID
    /// fragment must be URL-encoded as `%23`. Read-only and core to the
    /// explorer working at all, so it is part of the base scope rather than
    /// a picker row.
    public static let appViewRPCScope = "rpc:*?aud=did:web:api.bsky.app%23bsky_appview"

    /// `BASE_SCOPE`: what every sign-in asks for regardless of the picker.
    public static let baseScope = ["atproto", appViewRPCScope].joined(separator: " ")

    /// `PREFERENCES_SPACE_SCOPE`: syncing the app's own settings through a
    /// personal space instead of a public record. It names one space type,
    /// one collection, and the single administrative op needed to bring the
    /// space into being:
    ///
    ///   - The concrete type is safe because the token also names its
    ///     collection; without one the provider tries to resolve a lexicon
    ///     for the space type and fails.
    ///   - `authority` is left at its default, `self`, which the provider
    ///     resolves to the account's DID at issuance (so the granted token
    ///     comes back with `authority=did:…`, possibly percent-encoded).
    ///   - `manage=create` because the first write into a space that does not
    ///     exist fails with `SpaceNotFound`.
    ///
    /// Requested only from a PDS that serves spaces: a space token sent to
    /// one that does not may fail authorization.
    public static let preferencesSpaceScope =
        "space:to.aturi.preferences?collection=to.aturi.actor.preferences&manage=create"
    /// The space type and collection the preferences scope names. They must
    /// match `AuthenticatedPDS.preferencesSpaceType` and
    /// `preferencesCollection`; a test checks that.
    public static let preferencesSpaceType = "to.aturi.preferences"
    public static let preferencesCollection = "to.aturi.actor.preferences"

    /// `GRANULAR_SCOPES` minus the four generic space rows, in picker order.
    public static let granular: [GranularScope] = [
        GranularScope(
            id: .create,
            scope: "repo:*?action=create",
            label: "Create",
            hint: "Add records to your repo."
        ),
        GranularScope(
            id: .update,
            scope: "repo:*?action=update",
            label: "Update",
            hint: "Change records you already have."
        ),
        GranularScope(
            id: .delete,
            scope: "repo:*?action=delete",
            label: "Delete",
            hint: "Delete records from your repo."
        ),
        GranularScope(
            id: .blob,
            scope: "blob:*/*",
            label: "Upload",
            hint: "Attach images and other media."
        ),
        GranularScope(
            id: .preferences,
            scope: preferencesSpaceScope,
            label: "Sync settings privately",
            hint: "Keep your aturi settings in a private space on your server instead of a public record."
        ),
    ]

    /// `SPACE_SCOPE_IDS`, as far as this port has them: rows shown and
    /// requested only when the account's PDS serves spaces.
    public static let spaceScopeIds: Set<ScopeId> = [.preferences]

    /// `IOS_METADATA_SCOPE`: the superset string baked into
    /// `/oauth-client-metadata-ios.json`. Per the atproto PAR rules the
    /// runtime-requested scope must be a subset of this, so it is the union
    /// of every granular scope above. `src/lib/__tests__/iosApp.test.ts`
    /// pins the same literal on the web side.
    public static let metadataScope = ([baseScope] + granular.map(\.scope)).joined(separator: " ")

    /// Every granular id. Nothing should select this as a default without
    /// checking `defaultOn`; `defaultScopeIds` is the "everything we ask for
    /// unprompted" set.
    public static let allScopeIds: Set<ScopeId> = Set(granular.map(\.id))

    /// What the picker ticks when it opens, before it knows whether the
    /// account's PDS serves spaces: everything but the space rows, which is
    /// the scope string this app sent before spaces existed.
    public static let defaultScopeIds: Set<ScopeId> = Set(
        granular.filter { $0.defaultOn && !spaceScopeIds.contains($0.id) }.map(\.id)
    )

    /// `defaultScopeIdsFor`: on a spaces server the private-settings row
    /// joins the defaults, because it replaces the public settings record
    /// that was already on by default.
    public static func defaultScopeIds(spacesServer: Bool) -> Set<ScopeId> {
        guard spacesServer else { return defaultScopeIds }
        return defaultScopeIds.union(granular.filter { $0.defaultOn && spaceScopeIds.contains($0.id) }.map(\.id))
    }

    /// The rows a picker shows. The space rows appear only once the PDS is
    /// known to serve spaces (`true`); while that is unknown (`nil`) or on a
    /// server without them, a permission that would do nothing is not offered.
    public static func pickerScopes(spacesServer: Bool?) -> [GranularScope] {
        guard spacesServer == true else { return granular.filter { !spaceScopeIds.contains($0.id) } }
        return granular
    }

    /// What actually goes into the request: rows that were not shown are not
    /// sent. A space token reaching a server without spaces would at best
    /// lengthen the consent screen and at worst fail authorization.
    public static func requestedScopeIds(_ selected: Set<ScopeId>, spacesServer: Bool) -> Set<ScopeId> {
        spacesServer ? selected : selected.subtracting(spaceScopeIds)
    }

    /// Build the runtime scope string from a set of selected granular ids.
    /// Order follows the table, not the selection, so the result is stable
    /// and every token is one the metadata declares.
    public static func buildScopeString(_ selected: Set<ScopeId>) -> String {
        let chosen = granular.filter { selected.contains($0.id) }.map(\.scope)
        return ([baseScope] + chosen).joined(separator: " ")
    }

    /// The granular ids a granted `scope` claim carries, read back off the
    /// token rather than assumed from what was requested: an authorization
    /// server may narrow a grant, and the account screen shows what was
    /// actually granted.
    ///
    /// The preferences row is matched by meaning, not by string: the granted
    /// token comes back with `authority` resolved to the account's DID, so it
    /// never equals the requested one byte for byte.
    public static func grantedScopeIds(from grantedScope: String?) -> Set<ScopeId> {
        guard let grantedScope, !grantedScope.isEmpty else { return [] }
        let tokens = Set(grantedScope.split(separator: " ").map(String.init))
        var granted = Set(granular.filter { tokens.contains($0.scope) }.map(\.id))
        if hasPreferencesSpaceScope(grantedScope) {
            granted.insert(.preferences)
        }
        return granted
    }

    // MARK: Space grants

    /// The action list a `space:` token carries when it names none: read
    /// plus the three write verbs, so a bare `space:*` is a read grant even
    /// though it does not say so.
    private static let spaceDefaultActions = ["read", "create", "update", "delete"]

    /// `hasPreferencesSpaceScope`: whether a granted scope lets this app keep
    /// its settings in a personal space, that is create the
    /// `to.aturi.preferences` space and create and update the settings record
    /// in it. Read back off the token rather than assumed from what was
    /// requested. A wildcard-type token that covers the same ground (the web's
    /// generic write and manage rows together) counts too.
    ///
    /// Authority is not checked: the preferences token leaves it at `self`,
    /// which the provider resolves to the user's own DID (and may
    /// percent-encode), and the generic tokens are `*`. Either way the user's
    /// own space is covered.
    public static func hasPreferencesSpaceScope(_ grantedScope: String?) -> Bool {
        guard let grantedScope else { return false }
        var canCreateSpace = false
        var writes = Set<String>()
        for token in grantedScope.split(whereSeparator: \.isWhitespace).map(String.init) where token.hasPrefix("space:") {
            let (type, params) = parseSpaceToken(token)
            guard type == "*" || type == preferencesSpaceType else { continue }
            if params["manage", default: []].contains("create") {
                canCreateSpace = true
            }
            let collections = params["collection", default: []]
            guard collections.contains("*") || collections.contains(preferencesCollection) else { continue }
            let actions = params["action", default: []].isEmpty ? spaceDefaultActions : params["action", default: []]
            for action in ["create", "update", "delete"] where actions.contains(action) {
                writes.insert(action)
            }
        }
        return canCreateSpace && writes.contains("create") && writes.contains("update")
    }

    /// A `space:` token's positional type and its query parameters, decoded
    /// the way `URLSearchParams` decodes them (`+` is a space, percent-escapes
    /// are undone). A granted token's DID may arrive as `did%3Aplc%3A…`.
    static func parseSpaceToken(_ token: String) -> (type: String, params: [String: [String]]) {
        let body = token.dropFirst("space:".count)
        let parts = body.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let rawType = String(parts.first ?? "")
        let type = rawType.removingPercentEncoding ?? rawType
        var params: [String: [String]] = [:]
        if parts.count > 1 {
            for pair in parts[1].split(separator: "&") {
                let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                let name = decodeFormComponent(String(kv[0]))
                let value = kv.count > 1 ? decodeFormComponent(String(kv[1])) : ""
                params[name, default: []].append(value)
            }
        }
        return (type, params)
    }

    private static func decodeFormComponent(_ raw: String) -> String {
        let spaced = raw.replacingOccurrences(of: "+", with: " ")
        return spaced.removingPercentEncoding ?? spaced
    }

    /// Whether a granted scope string carries the base grant at all; a token
    /// without `atproto` was not issued for an atproto client.
    public static func hasBaseScope(_ grantedScope: String?) -> Bool {
        guard let grantedScope else { return false }
        return grantedScope.split(separator: " ").contains("atproto")
    }
}
