import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_SCOPE_IDS,
  DEFAULT_SCOPE_IDS,
  GRANULAR_SCOPES,
  METADATA_SCOPE,
  buildScopeString,
  defaultScopeIdsFor,
  hasPreferencesSpaceScope,
  hasSpaceScope,
  scopeIdsFromString,
  spaceGrantLevel,
  spaceManageOpsFor,
  PREFERENCES_COLLECTION,
  PREFERENCES_SPACE_TYPE,
  type ScopeId,
} from '@/lib/oauth/scopes';
import {
  PREFERENCES_NSID,
  PREFERENCES_SPACE_TYPE as STORED_SPACE_TYPE,
} from '@/utils/atproto/preferencesPds';
import {
  BROWSER_CLIENT_METADATA_PATH,
  CLIENT_METADATA_PATH,
  buildClientMetadata,
} from '@/lib/oauth/clientMetadata';

/**
 * The backend sign-in path takes permission ids and rebuilds the scope string
 * with `buildScopeString`, while three call sites still hand it the string.
 * If the inversion ever stops reproducing its input, users silently get a
 * different set of permissions than the picker showed them.
 */
test('a scope string round-trips through its permission ids', () => {
  const cases: ScopeId[][] = [
    [],
    ['create'],
    ['create', 'update', 'delete', 'blob'],
    ['spacesSelf'],
    ['spacesAll', 'spacesWrite'],
    [...ALL_SCOPE_IDS],
    [...DEFAULT_SCOPE_IDS],
  ];
  for (const ids of cases) {
    const built = buildScopeString(new Set(ids));
    assert.equal(
      buildScopeString(scopeIdsFromString(built)),
      built,
      `round trip changed the scope string for [${ids.join(',')}]`,
    );
  }
});

test('the read/read_self collapse survives the round trip', () => {
  // buildScopeString drops spacesSelf when spacesAll is present, because
  // `read` implies `read_self`. Inverting can only recover the survivor — but
  // the string must still be identical, which is what the server compares.
  const both = buildScopeString(new Set<ScopeId>(['spacesSelf', 'spacesAll']));
  const ids = scopeIdsFromString(both);
  assert.ok(ids.has('spacesAll'));
  assert.ok(!ids.has('spacesSelf'));
  assert.equal(buildScopeString(ids), both);
});

test('unknown tokens are ignored rather than throwing', () => {
  const ids = scopeIdsFromString('atproto totally:made-up?x=1 repo:*?action=create');
  assert.deepEqual([...ids], ['create']);
});

/**
 * The authorization server checks each requested scope against the metadata
 * document with a plain string membership test, so anything the picker can
 * request must appear in what the metadata route serves. Both are generated
 * from the same constants; this asserts they have not drifted apart.
 */
test('every requestable scope is declared in the client metadata', () => {
  const declared = new Set(METADATA_SCOPE.split(/\s+/).filter(Boolean));
  for (const requested of buildScopeString(ALL_SCOPE_IDS).split(/\s+/).filter(Boolean)) {
    assert.ok(declared.has(requested), `${requested} is not declared in METADATA_SCOPE`);
  }
});

test('the confidential metadata serves exactly METADATA_SCOPE', () => {
  assert.equal(buildClientMetadata('https://aturi.to').scope, METADATA_SCOPE);
});

test('the confidential client is a confidential client', () => {
  const m = buildClientMetadata('https://aturi.to');
  assert.equal(m.token_endpoint_auth_method, 'private_key_jwt');
  // Mandatory with private_key_jwt, and the library rejects RS256.
  assert.equal(m.token_endpoint_auth_signing_alg, 'ES256');
  assert.equal(m.jwks_uri, 'https://aturi.to/oauth/jwks.json');
  assert.equal(m.dpop_bound_access_tokens, true);
});

test('the confidential redirect does not collide with the public client page', () => {
  // /oauth/callback is the existing public client's page. Registering it here
  // too would break that flow; /api/oauth/callback is this client's own.
  const m = buildClientMetadata('https://aturi.to');
  assert.deepEqual(m.redirect_uris, ['https://aturi.to/api/oauth/callback']);
  assert.equal(m.client_id, 'https://aturi.to/oauth-client-metadata.json');
});

test('the confidential client_id is the one the consent screen names by host', () => {
  // The same test the reference authorization server's consent screen applies
  // (`isConventionalOAuthClientId` in @atproto/oauth-provider-ui) before it
  // shows a bare hostname instead of the full URL.
  const url = new URL(buildClientMetadata('https://aturi.to').client_id);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.pathname, '/oauth-client-metadata.json');
  assert.equal(url.port, '');
  assert.equal(url.search, '');
});

test('the two clients never share a client_id', () => {
  // A client_id is the URL its document is served from. If both clients
  // claimed one path, one route would shadow the other and every session of
  // the shadowed client would fail at its next refresh.
  assert.notEqual(CLIENT_METADATA_PATH, BROWSER_CLIENT_METADATA_PATH);
});

test('the picker defaults exclude every permissioned-data scope', () => {
  // An unticked box must mean the request is byte-identical to what this app
  // sent before spaces existed.
  for (const s of GRANULAR_SCOPES) {
    if (s.defaultOn === false) assert.ok(!DEFAULT_SCOPE_IDS.has(s.id));
  }
  // The private-settings row is default-on but is a space row, so it is held
  // back until the server is known to support spaces.
  assert.ok(!DEFAULT_SCOPE_IDS.has('preferences'));
});

test('a spaces server adds only the private-settings row to the defaults', () => {
  const withSpaces = defaultScopeIdsFor(true);
  assert.ok(withSpaces.has('preferences'));
  for (const id of ['spacesSelf', 'spacesAll', 'spacesWrite', 'spacesManage'] as ScopeId[]) {
    assert.ok(!withSpaces.has(id), `${id} should not be a default`);
  }
  assert.deepEqual([...defaultScopeIdsFor(false)], [...DEFAULT_SCOPE_IDS]);
});

// A granted token comes back with `authority=self` resolved to the user's DID,
// which the provider's formatter may percent-encode.
const GRANTED_PREFS =
  'atproto space:to.aturi.preferences?authority=did%3Aplc%3Aexample&collection=to.aturi.actor.preferences&manage=create';

test('the private-settings grant is recognised once granted', () => {
  assert.ok(hasPreferencesSpaceScope(GRANTED_PREFS));
  assert.ok(hasPreferencesSpaceScope(buildScopeString(new Set<ScopeId>(['preferences']))));
  // The generic write and manage rows together cover the same ground.
  assert.ok(
    hasPreferencesSpaceScope(buildScopeString(new Set<ScopeId>(['spacesWrite', 'spacesManage']))),
  );
  assert.ok(!hasPreferencesSpaceScope(buildScopeString(new Set<ScopeId>(['spacesWrite']))));
  assert.ok(!hasPreferencesSpaceScope('atproto repo:*?action=create'));
  assert.ok(
    !hasPreferencesSpaceScope(
      'atproto space:to.aturi.preferences?collection=to.aturi.actor.preferences',
    ),
    'without manage=create the space cannot be brought into being',
  );
});

test('the scope names the same space and collection the settings are stored in', () => {
  // The two constants live apart so the scope module stays free of the space
  // client. If they drifted, sign-in would grant one space and sync would
  // write to another.
  assert.equal(PREFERENCES_SPACE_TYPE, STORED_SPACE_TYPE);
  assert.equal(PREFERENCES_COLLECTION, PREFERENCES_NSID);
});

test('the private-settings grant does not light up the explorer', () => {
  // It carries `read` and `manage=create`, but for one space type only.
  assert.equal(hasSpaceScope(GRANTED_PREFS), false);
  assert.equal(spaceGrantLevel(GRANTED_PREFS), null);
  assert.equal(spaceManageOpsFor(GRANTED_PREFS).size, 0);
});
