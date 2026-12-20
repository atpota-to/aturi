/**
 * OAuth scope definitions and helpers.
 *
 * Aturi advertises a superset of granular per-action scopes in its OAuth
 * client metadata and then lets users opt out of individual permissions
 * at sign-in time. Per the atproto OAuth PAR spec, the runtime-requested
 * scope must be a subset of what the metadata advertises — so the
 * metadata string is the union of every granular scope below.
 *
 * Repo reads aren't gated by a scope (records in the user's own repo
 * are public), but AppView RPC reads now require an explicit `rpc:`
 * grant since the granular-scope rollout — that one is bundled into
 * BASE_SCOPE below so it isn't optional. The picker exposes write-side
 * actions plus the four permissioned-data rows — two reads, a record
 * write, and space administration — which are the only granular scopes
 * that ship unticked, and one narrow space grant for syncing this app's own
 * settings privately (see PREFERENCES_SPACE_SCOPE).
 */

export type ScopeId =
  | 'create'
  | 'update'
  | 'delete'
  | 'blob'
  | 'spacesSelf'
  | 'spacesAll'
  | 'spacesWrite'
  | 'spacesManage'
  | 'preferences';

export type GranularScope = {
  id: ScopeId;
  scope: string;
  label: string;
  hint: string;
  /**
   * Whether the picker ticks this row when it opens. Absent means `true`:
   * the write-side actions have always defaulted on and still do.
   */
  defaultOn?: boolean;
};

/**
 * Permissioned data ("Spaces") — two read-only scopes, both default-off.
 * The write scope and the administration scope follow them below, and the
 * reasoning here about metadata, defaults and serialization governs all four.
 *
 * Spaces are the atproto proposal for records that live outside the public
 * repo: an authority grants members permission to write into a shared,
 * per-member permissioned repo, and reads are gated by a credential instead
 * of being world-readable. The explorer can render them, but only with an
 * OAuth grant carrying a `space:` token.
 *
 * Why both tokens go into the client metadata unconditionally: metadata
 * `scope` is never parsed token-by-token. The provider checks a charset
 * regex, that the string contains `atproto`, and that no token repeats.
 * Every character of `space:*?authority=*&action=read` is inside that
 * charset, so an authorization server that has never heard of spaces
 * accepts the metadata unchanged. Declaring both lets the picker offer
 * either one without a metadata redeploy, because the runtime-requested
 * scope is validated against the declared set by exact string membership.
 *
 * Why they are default-OFF in the picker: a `space:` token in the
 * *authorize* request does reach scope parsing. Providers drop tokens they
 * don't recognize on the same path that already carries aturi's `rpc:` /
 * `repo:` / `blob:` tokens, but that could not be verified against the exact
 * build running on bsky.social. With both rows unticked the requested scope
 * string is byte-identical to what this app sent before spaces existed, so
 * an ordinary Bluesky sign-in cannot regress: a `space:` token only ever
 * leaves the browser because a user ticked a box, and if their server
 * rejects it the picker's back button lets them retry without it. Flip a row
 * to `defaultOn: true` only after confirming that a space-token request
 * completes sign-in against a real PDS.
 *
 * Scope syntax notes (from @atproto/oauth-scopes space-permission.ts):
 *   - The type is the positional parameter and stays the wildcard `*`. The
 *     explorer is generic, so there is no list of types to name. (A concrete
 *     type with no `collection` also makes the provider require a published
 *     space-type lexicon, to expand the collections from; the alpha resolved
 *     it on every refresh as well. `space:*` is exempt from both.)
 *   - `authority` defaults to `self`, which would pin the grant to spaces
 *     the user themselves authors. Listing spaces and reading anyone else's
 *     space both match against an `authority` of `*`, so the wildcard here
 *     is load-bearing, not decorative.
 *   - `skey`, `collection` and `manage` are omitted deliberately. `skey`
 *     defaults to `*`; `collection` defaults to the empty list, which with
 *     `type=*` has no declaration to expand from, so create/update/delete
 *     can never match; `manage` defaults to empty. Both tokens are read-only.
 *   - Serialization is exact. Parameter order follows the schema (type →
 *     authority → skey → collection → action → manage), defaults are omitted
 *     by the formatter, and `*` is form-urlencoded-safe so it stays bare
 *     (never `%2A`). The declared-vs-requested check is a plain array
 *     membership test, so METADATA_SCOPE and the runtime string have to
 *     agree byte for byte — which is why both are generated from these two
 *     constants and the literals are never hand-copied anywhere else.
 *   - `read` implies `read_self` in the matcher, so `buildScopeString`
 *     drops `read_self` whenever `read` is selected.
 */
const SPACE_READ_SELF_SCOPE = 'space:*?authority=*&action=read_self';
const SPACE_READ_SCOPE = 'space:*?authority=*&action=read';

/**
 * Writing into a space: create, update and delete, over the whole of the
 * signed-in account's own permissioned repo.
 *
 * `collection=*` is the load-bearing part, and the reason this token can't be
 * folded into either read scope. The three write actions are the only ones the
 * matcher constrains by collection, and `collection` defaults to *the empty
 * list*, not to "all" — with `type=*` there is no space-type declaration to
 * expand that default from, so a token that omits it authorizes no write
 * target at all. The wildcard is also what keeps issuance cheap: a token that
 * names its collections skips the declaration lookup that
 * `withDefaultCollections` would otherwise do.
 *
 * A concrete collection list isn't an option here for the same reason the type
 * stays `*`. The explorer is generic — it renders whatever collection a space
 * happens to hold, including lexicons published after this build shipped — so
 * there is no set of NSIDs it could enumerate at sign-in that would still be
 * right at edit time.
 *
 * Actions are serialized in the matcher's own order (read_self, read, create,
 * update, delete) because its `normalize` re-sorts them into that order before
 * formatting, and the declared-vs-requested check is byte-exact.
 *
 * This is a write grant over permissioned data, so it ships `defaultOn: false`
 * like the two read rows, for the same reason: an unticked box means the
 * requested scope string is byte-identical to the pre-spaces one.
 */
const SPACE_WRITE_SCOPE =
  'space:*?authority=*&collection=*&action=create&action=update&action=delete';

/**
 * Administering a space: creating one, changing its two rules, deleting it, and
 * maintaining its member list.
 *
 * `manage` is a third axis, not a stronger `action`. The matcher branches on it
 * before it looks at actions or collections at all, so neither read scope nor
 * the write scope above authorizes any of this, and this scope authorizes no
 * read and no record write. The three ops map onto the methods as the PDS
 * asserts them: `create` for createSpace, `update` for updateSpace *and* both
 * member-list methods (membership is a space-level update), `delete` for
 * deleteSpace.
 *
 * `action=read_self` is load-bearing and is the narrowest action the syntax can
 * express. Omitting `action` does not mean "no actions" — it defaults to read
 * plus all three write verbs, so a manage token that named none would quietly
 * be a whole-space read grant as well. Upstream's own `scopeNeededFor` pairs a
 * manage op with `read_self` for exactly this reason.
 *
 * Its side effect is deliberate rather than tolerated: `listSpaces` asserts
 * `read_self` against a wildcard target, so this token alone is enough to see
 * the spaces you administer. Someone who grants management without granting a
 * read would otherwise be able to create a space and not find it again.
 *
 * `authority=*` matches the three tokens above, and costs nothing here: every
 * one of these methods is refused for anyone but the space's owner, and
 * `createSpace` anchors the new space on the caller's own DID with no parameter
 * that could name another. So the wildcard widens what the *string* says
 * without widening what the grant can do — while `self`, the parameter's
 * default, would pin the token to a resolved DID and stop satisfying the
 * wildcard target `listSpaces` asserts against.
 */
const SPACE_MANAGE_SCOPE =
  'space:*?authority=*&action=read_self&manage=create&manage=update&manage=delete';

/**
 * Syncing aturi's own settings through a personal space instead of a public
 * record.
 *
 * The other space rows are generic: they let the explorer browse and edit any
 * space. This one is the opposite. It names one space type, one collection,
 * and the single administrative op needed to bring that space into being, so
 * the consent screen can say plainly what it is for:
 *
 *   - `to.aturi.preferences` is the space type. A concrete type is safe in the
 *     beta because the token also names its collection: the provider only
 *     *requires* a published space-type lexicon for a token without one, and
 *     treats the lookup as optional (display only) otherwise. That is checked
 *     against `expandSpaceCollections` and `getSpaceTypes` in
 *     @atproto/oauth-provider's lexicon manager.
 *   - `authority` is left at its default, `self`, which the provider resolves
 *     to the user's DID at issuance. A grant for this app's settings has no
 *     business reaching anybody else's space.
 *   - `collection=to.aturi.actor.preferences` is the only write target. The
 *     action list is left at its default (read plus the three write verbs) so
 *     the string stays short; with the type and authority pinned, `read` only
 *     reaches the user's own settings space.
 *   - `manage=create` is there because writing into a space that doesn't exist
 *     fails with `SpaceNotFound`, so the first sync has to create it. No
 *     `update` or `delete`: the app never changes or removes the space.
 *
 * Default ON, unlike the generic rows, because it replaces something that was
 * already on by default (the public settings record) with a private version
 * of the same thing. The picker still only shows it when the account's PDS
 * reports spaces support, so the scope string sent to every other server is
 * unchanged.
 */
const PREFERENCES_SPACE_SCOPE =
  'space:to.aturi.preferences?collection=to.aturi.actor.preferences&manage=create';

/** The space type and collection the preferences scope names. */
export const PREFERENCES_SPACE_TYPE = 'to.aturi.preferences';
export const PREFERENCES_COLLECTION = 'to.aturi.actor.preferences';

export const GRANULAR_SCOPES: GranularScope[] = [
  {
    id: 'create',
    scope: 'repo:*?action=create',
    label: 'Create',
    hint: 'Add records to your repo.',
  },
  {
    id: 'update',
    scope: 'repo:*?action=update',
    label: 'Update',
    hint: 'Change records you already have.',
  },
  {
    id: 'delete',
    scope: 'repo:*?action=delete',
    label: 'Delete',
    hint: 'Delete records from your repo.',
  },
  {
    id: 'blob',
    scope: 'blob:*/*',
    label: 'Upload',
    hint: 'Attach images and other media.',
  },
  {
    id: 'spacesSelf',
    scope: SPACE_READ_SELF_SCOPE,
    label: 'Read your permissioned data',
    hint: 'Your spaces, and your own records in them.',
    defaultOn: false,
  },
  {
    id: 'spacesAll',
    scope: SPACE_READ_SCOPE,
    label: 'Read whole spaces',
    // The scope is `authority=*`: it authorizes this app to ask *any* space
    // authority, on your behalf, for a credential to read a whole space. The
    // PDS mints the delegation token without checking membership — that is the
    // authority's determination, not the PDS's — so "spaces you belong to" is
    // what you get in practice, not what the grant says. The hint says the
    // thing that is actually true.
    //
    // It is also the longest hint here on purpose. The picker used to carry
    // this warning in a paragraph above the group; that paragraph is gone for
    // height, so the row it was warning about states it itself.
    hint: 'Other members’ records too. Asks any authority, including one a link names, for a credential in your name.',
    defaultOn: false,
  },
  {
    id: 'spacesWrite',
    scope: SPACE_WRITE_SCOPE,
    // Only ever your own records: a space write is attributed to its author,
    // so the write methods take an OAuth token and nothing else, and a PDS
    // answers a write aimed at anyone else's repo the same way it answers a
    // read — as though the repo weren't there.
    label: 'Edit your permissioned records',
    hint: 'Write and delete your own records in a space.',
    defaultOn: false,
  },
  {
    id: 'spacesManage',
    scope: SPACE_MANAGE_SCOPE,
    // Only ever spaces you are the authority of: every one of these methods is
    // owner-only at the PDS, and a created space is always anchored on the
    // caller's own DID.
    label: 'Manage your own spaces',
    hint: 'Create spaces, set who may join, add and remove members, delete them.',
    defaultOn: false,
  },
  {
    id: 'preferences',
    scope: PREFERENCES_SPACE_SCOPE,
    label: 'Sync settings privately',
    hint: 'Keep your aturi settings in a private space on your server instead of a public record.',
    // On by default, but only offered where the PDS supports spaces; see the
    // block comment above PREFERENCES_SPACE_SCOPE.
    defaultOn: true,
  },
];

/**
 * The permissioned-data rows, so the picker can group them under their own
 * heading without hardcoding ids and `buildScopeString` can express the
 * read/read_self collapse in one place.
 */
export const SPACE_SCOPE_IDS: ReadonlySet<ScopeId> = new Set<ScopeId>([
  'spacesSelf',
  'spacesAll',
  'spacesWrite',
  'spacesManage',
  'preferences',
]);

/**
 * Reads from the Bluesky AppView (profile lookups, viewer state, known
 * followers, post threads, etc.) go through the user's PDS, which since
 * the granular-scope OAuth rollout requires an explicit `rpc:` grant
 * before it will proxy the call with a user-identifying service-auth
 * token. Without this the explorer's relationship strip silently gets
 * `viewer: {}` back from the AppView because the PDS forwards the
 * request anonymously.
 *
 * Scope syntax notes (from @atproto/oauth-scopes rpc-permission.ts):
 *   - The `lxm` parameter is either a literal `*` or a full NSID. NSID
 *     prefix wildcards (e.g. `app.bsky.*`) are NOT supported and get
 *     dropped during scope normalization, which is why an earlier
 *     attempt at `rpc:app.bsky.*?aud=...` left the PDS still throwing
 *     ScopeMissingError.
 *   - The `#` in the audience DID fragment MUST be URL-encoded as `%23`.
 *
 * `rpc:*` is read-only and core to the explorer working at all, so it's
 * bundled into BASE_SCOPE rather than exposed as a picker chip.
 */
const APPVIEW_RPC_SCOPE = 'rpc:*?aud=did:web:api.bsky.app%23bsky_appview';

export const BASE_SCOPE = ['atproto', APPVIEW_RPC_SCOPE].join(' ');

/** Superset string baked into oauth-client-metadata.json. */
export const METADATA_SCOPE = [
  BASE_SCOPE,
  ...GRANULAR_SCOPES.map((s) => s.scope),
].join(' ');

/**
 * Every granular id, including the two space rows. Nothing selects this as a
 * default — do not: it would opt users into whole-space reads without a box
 * having been ticked. `DEFAULT_SCOPE_IDS` is the "everything we ask for
 * unprompted" set.
 */
export const ALL_SCOPE_IDS: ReadonlySet<ScopeId> = new Set(
  GRANULAR_SCOPES.map((s) => s.id),
);

/**
 * What the picker ticks when it opens on a server without spaces: everything
 * except the space scopes. Requesting exactly this set produces the same scope
 * string this app sent before spaces existed, which is the guarantee that the
 * change is inert for anyone who doesn't opt in.
 *
 * The preferences row is default-on but is a space row, so it is not here: it
 * is added by {@link defaultScopeIdsFor} only once the server is known to
 * support spaces.
 */
export const DEFAULT_SCOPE_IDS: ReadonlySet<ScopeId> = new Set(
  GRANULAR_SCOPES.filter((s) => s.defaultOn !== false && !SPACE_SCOPE_IDS.has(s.id)).map(
    (s) => s.id,
  ),
);

/**
 * The defaults for an account whose PDS does (or does not) support spaces.
 * The generic space rows stay unticked either way; on a spaces server the
 * private-settings row joins the defaults.
 */
export function defaultScopeIdsFor(spacesServer: boolean): ReadonlySet<ScopeId> {
  if (!spacesServer) return DEFAULT_SCOPE_IDS;
  return new Set([
    ...DEFAULT_SCOPE_IDS,
    ...GRANULAR_SCOPES.filter((s) => s.defaultOn !== false && SPACE_SCOPE_IDS.has(s.id)).map(
      (s) => s.id,
    ),
  ]);
}

/** Build the runtime scope string from a set of selected granular IDs. */
export function buildScopeString(selected: ReadonlySet<ScopeId>): string {
  // `read` implies `read_self` in the space matcher, so asking for both only
  // makes the consent screen longer without widening anything.
  const effective =
    selected.has('spacesAll') && selected.has('spacesSelf')
      ? new Set([...selected].filter((id) => id !== 'spacesSelf'))
      : selected;

  const granular = GRANULAR_SCOPES.filter((s) => effective.has(s.id)).map(
    (s) => s.scope,
  );
  return [BASE_SCOPE, ...granular].join(' ');
}

/**
 * The inverse of `buildScopeString`: which granular ids a scope string names.
 *
 * The backend sign-in path takes a closed set of ids rather than a scope
 * string — an open string parameter reaching `authorize()` is a
 * privilege-escalation surface, and ids are validated by set membership. But
 * three call sites already hand the session's `signIn` a scope string, so
 * rather than change each of them (and every future one), the dispatch inverts
 * the string here and the call sites stay as they are.
 *
 * The round trip is stable at the string level, which is the level that
 * matters: `buildScopeString(scopeIdsFromString(s))` re-produces `s` for any
 * `s` this app generates. It is not stable at the *set* level, and cannot be —
 * `buildScopeString` drops `spacesSelf` whenever `spacesAll` is present,
 * because `read` implies `read_self` in the matcher, so that pair collapses on
 * the way out and only the survivor comes back.
 *
 * Tokens the app doesn't recognise are ignored rather than rejected. This
 * exists to reconstruct our own output, and the sole caller falls back to the
 * defaults when it recognises nothing.
 */
export function scopeIdsFromString(scopeString: string): Set<ScopeId> {
  const tokens = new Set(scopeString.split(/\s+/).filter(Boolean));
  return new Set(GRANULAR_SCOPES.filter((s) => tokens.has(s.scope)).map((s) => s.id));
}

/**
 * Action list a `space:` token carries when it names none. The parser's
 * default is read + the three write verbs, so a bare `space:*` is a read
 * grant even though it doesn't say so.
 */
const SPACE_DEFAULT_ACTIONS = ['read', 'create', 'update', 'delete'];

function allSpaceTokens(grantedScope: string | null | undefined): string[] {
  if (!grantedScope) return [];
  return grantedScope.split(' ').filter((token) => token.startsWith('space:'));
}

/**
 * The generic (wildcard-type) space tokens, which are the only ones the
 * explorer's capability checks read. The preferences token names one space
 * type and carries `read` and `manage=create` for it; counting it here would
 * light up whole-space browsing and a "create space" button for anyone who
 * only agreed to private settings sync.
 */
function spaceTokens(grantedScope: string | null | undefined): string[] {
  return allSpaceTokens(grantedScope).filter((token) => spaceTokenType(token) === '*');
}

/**
 * A token's query parameters. URLSearchParams decodes percent-escapes, which
 * matters for a granted token: the provider resolves `authority=self` to the
 * user's DID at issuance and its formatter may escape the DID's colons.
 */
function spaceTokenParams(token: string): URLSearchParams {
  const q = token.indexOf('?');
  return new URLSearchParams(q < 0 ? '' : token.slice(q + 1));
}

/** The positional space type: everything between `space:` and `?`. */
function spaceTokenType(token: string): string {
  const q = token.indexOf('?');
  const raw = token.slice('space:'.length, q < 0 ? undefined : q);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function spaceTokenActions(token: string): string[] {
  const actions = spaceTokenParams(token).getAll('action');
  return actions.length > 0 ? actions : SPACE_DEFAULT_ACTIONS;
}

/** True when a granted-scope string carries any space grant. */
export function hasSpaceScope(grantedScope: string | null | undefined): boolean {
  return spaceTokens(grantedScope).length > 0;
}

/**
 * The strongest space grant that survived authorization, read back off the
 * token's own `scope` claim.
 *
 * There is no pre-flight capability signal anywhere in atproto OAuth — an
 * authorization server's metadata says nothing about spaces — so this is the
 * only way to learn whether the grant actually happened. A server that
 * doesn't understand `space:` drops the token silently, and the answer here
 * is `null`, which the UI treats as "hide every space affordance".
 *
 * Only the action is inspected. This app requests `authority=*` and nothing
 * else, and a granted token round-trips through the provider's formatter
 * byte-identically, so a narrower authority would mean the server rewrote a
 * request rather than granting or dropping it — which no provider does.
 */
/** The three space actions that write. `read`/`read_self` are handled above. */
export type SpaceWriteAction = 'create' | 'update' | 'delete';

const SPACE_WRITE_ACTIONS: readonly SpaceWriteAction[] = ['create', 'update', 'delete'];

/**
 * Which collections a `space:` token authorizes writes into.
 *
 * The default is deliberately empty rather than "all", mirroring the matcher:
 * a token that names no collection confers no write target, even though its
 * default action list carries all three write verbs. So a bare `space:*`
 * grants nothing here, which is exactly what it grants at the PDS.
 */
function spaceTokenCollections(token: string): string[] {
  return spaceTokenParams(token).getAll('collection');
}

/**
 * The write actions a granted scope authorizes for one collection.
 *
 * Read back off the token rather than assumed from what was requested, for the
 * same reason `spaceGrantLevel` is: an authorization server that doesn't
 * understand `space:` drops the token silently, and a server that understands
 * it may still narrow the grant. An empty set means every write affordance
 * stays hidden.
 *
 * The collection is a parameter because the matcher checks it per record: this
 * app asks for `collection=*`, but a token that came back naming collections
 * authorizes writes to those and no others, and the difference is only visible
 * once you know which record is being edited.
 */
export function spaceWriteActionsFor(
  grantedScope: string | null | undefined,
  collection: string,
): ReadonlySet<SpaceWriteAction> {
  const granted = new Set<SpaceWriteAction>();
  for (const token of spaceTokens(grantedScope)) {
    const collections = spaceTokenCollections(token);
    if (!collections.includes('*') && !collections.includes(collection)) continue;
    const actions = spaceTokenActions(token);
    for (const action of SPACE_WRITE_ACTIONS) {
      if (actions.includes(action)) granted.add(action);
    }
  }
  return granted;
}

/**
 * Whether any space token carries a write action at all, ignoring which
 * collections it covers. For copy that explains a missing capability, where
 * naming one collection would be beside the point.
 */
export function hasSpaceWriteScope(grantedScope: string | null | undefined): boolean {
  return spaceTokens(grantedScope).some((token) => {
    if (spaceTokenCollections(token).length === 0) return false;
    const actions = spaceTokenActions(token);
    return SPACE_WRITE_ACTIONS.some((action) => actions.includes(action));
  });
}

/** The three administrative ops a `space:` token's `manage` parameter carries. */
export type SpaceManageOp = 'create' | 'update' | 'delete';

const SPACE_MANAGE_OPS: readonly SpaceManageOp[] = ['create', 'update', 'delete'];

/**
 * Which administrative ops a granted scope authorizes.
 *
 * `manage` is read on its own axis rather than folded into
 * {@link spaceWriteActionsFor}: the two parameters share the verbs `create`,
 * `update` and `delete` but mean different things by them, and a token can
 * carry either without the other. Reading `action=create` as permission to
 * create a *space* would put a create button in front of anyone who granted
 * record writes.
 *
 * The default is empty, matching the matcher: `manage` has no default op list
 * to fall back on, so a token that names none — including a bare `space:*` —
 * authorizes no administration at all.
 */
export function spaceManageOpsFor(
  grantedScope: string | null | undefined,
): ReadonlySet<SpaceManageOp> {
  const granted = new Set<SpaceManageOp>();
  for (const token of spaceTokens(grantedScope)) {
    const ops = spaceTokenParams(token).getAll('manage');
    for (const op of SPACE_MANAGE_OPS) {
      if (ops.includes(op)) granted.add(op);
    }
  }
  return granted;
}

export function spaceGrantLevel(
  grantedScope: string | null | undefined,
): 'read' | 'read_self' | null {
  let level: 'read' | 'read_self' | null = null;
  for (const token of spaceTokens(grantedScope)) {
    const actions = spaceTokenActions(token);
    if (actions.includes('read')) return 'read';
    if (actions.includes('read_self')) level = 'read_self';
  }
  return level;
}

/**
 * Whether a granted scope lets this app keep its settings in a personal space:
 * create the `to.aturi.preferences` space, and create and update the settings
 * record in it.
 *
 * Read back off the token rather than assumed from what was requested, like
 * every other check here. A wildcard-type token that happens to cover the same
 * ground (the generic write and manage rows together) counts too.
 *
 * Authority is not checked. The preferences token leaves it at `self`, which
 * the provider resolves to the user's own DID, and the generic tokens are
 * `*`; either way the user's own space is covered.
 */
export function hasPreferencesSpaceScope(grantedScope: string | null | undefined): boolean {
  let canCreateSpace = false;
  const writes = new Set<SpaceWriteAction>();
  for (const token of allSpaceTokens(grantedScope)) {
    const type = spaceTokenType(token);
    if (type !== '*' && type !== PREFERENCES_SPACE_TYPE) continue;
    const params = spaceTokenParams(token);
    if (params.getAll('manage').includes('create')) canCreateSpace = true;
    const collections = params.getAll('collection');
    if (!collections.includes('*') && !collections.includes(PREFERENCES_COLLECTION)) continue;
    const actions = spaceTokenActions(token);
    for (const action of SPACE_WRITE_ACTIONS) {
      if (actions.includes(action)) writes.add(action);
    }
  }
  return canCreateSpace && writes.has('create') && writes.has('update');
}
