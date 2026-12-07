/**
 * The `com.atproto.space.*` and `com.atproto.memberspace.*` methods: the reads,
 * the record writes, and the administrative procedures at the bottom of the
 * file.
 *
 * Three things about these calls are easy to get wrong and expensive to debug,
 * so all three are encoded here rather than left to call sites:
 *
 * **Which host.** A space is served by two different roles. The *space host* is
 * the authority's own PDS and answers for the space as a whole (`listWriters`,
 * `getSpace`, the member list). A *repo host* is each member's own PDS and
 * answers for that member's repo in the space (`getRecord`, `listRecords`,
 * `getLatestCommit`, `listRepoOps`). Sending a repo read to the space host
 * reaches a service with no such repo. `listSpaces` is a third case again: it
 * only ever reads the caller's own PDS.
 *
 * **Which credential, presented to whom.** An OAuth token reaches only the
 * signed-in user's own repo — the host compares the token's DID against the
 * requested repo *first* and answers `RepoNotFound` when they differ, which is
 * deliberately the same error an absent repo gets. Reading another member's
 * repo always goes through a space credential, never through a broader OAuth
 * grant, and every credential-bearing request names its *audience*: the repo's
 * account for a repo method, the authority for a space-host method.
 *
 * **MACs.** A credential-bearing read of a record or a commit must ask for a
 * response MAC, or the host refuses it (`InvalidSpaceMac`). This client always
 * asks, and verifies what comes back whenever the author has published a KEM
 * key (see ./spaceSignature). The result says which happened.
 *
 * Everything is raw fetch. No released `@atproto/api` registers these lexicons,
 * and its client resolves a lexicon before it touches the network, so an agent
 * call throws before it can even be wrong — which is also why this needs no
 * new dependency.
 */

import {
  forgetSpaceCredential,
  joinXrpcUrl,
  readSpaceXrpcError,
  spaceFetch,
  type SpaceCredential,
  type SpaceXrpcError,
} from './spaceCredential';
import { resolveKemKey } from './spaceIdentity';
import {
  createSpaceMacRequest,
  SpaceMacError,
  verifySpaceCommitMac,
  verifySpaceRecordMac,
  type SpaceMacProfile,
} from './spaceSignature';

export type { SpaceXrpcError };

/* -------------------------------------------------------------------------- *
 * Wire types
 * -------------------------------------------------------------------------- */

/**
 * One of the caller's spaces. `repoRev` is absent when the caller is only the
 * space's authority and has never written to it; nothing else about the space
 * — no name, no counts — is carried, so a listing parses the rest back out of
 * the ref or resolves the space type's declaration.
 */
export type SpaceView = {
  space: string;
  repoRev?: string;
  spaceRev?: string;
};

export type SpaceRecordRow = {
  collection: string;
  rkey: string;
  cid: string;
  /** Inlined by default; absent when `excludeValues` was set. */
  value?: Record<string, unknown>;
};

export const SPACE_REPO_WRITE = 'com.atproto.space.defs#repoWrite';
export const SPACE_REPO_REMOVED = 'com.atproto.space.defs#repoRemoved';

/**
 * One entry in a space's writer set: the latest thing that happened to one
 * repo. A removed repo stays listed for a while (the host may forget removals
 * after 72 hours) so a syncer can drop its copy; it is no longer part of the
 * space.
 */
export type SpaceWriterEntry =
  | {
      $type: typeof SPACE_REPO_WRITE;
      repo: string;
      repoRev: string;
      /** `bytes`, i.e. `{ $bytes: '<base64>' }`: the repo's state hash. */
      data: unknown;
      spaceRev: string;
      prevSpaceRev?: string;
    }
  | {
      $type: typeof SPACE_REPO_REMOVED;
      repo: string;
      spaceRev: string;
      prevSpaceRev?: string;
    };

export type SpaceOpEntry = {
  rev: string;
  collection: string;
  rkey: string;
  /** null ⇒ delete */
  cid: string | null;
  /** null ⇒ create */
  prev: string | null;
  value?: Record<string, unknown>;
};

/**
 * A space repo's commit. Not signed: its host authenticates it to a reader with
 * a MAC instead, so a leaked commit proves nothing to a third party. `data` is
 * `bytes`, i.e. `{ $bytes: '<base64>' }`.
 */
export type SpaceCommit = {
  ver: number;
  repo: string;
  space: string;
  rev: string;
  data: unknown;
};

/**
 * Whether a read's MAC was checked. `true` verified, `false` requested but not
 * checkable (the author has no KEM key published yet), `null` not applicable:
 * a read of your own repo over OAuth carries no MAC at all.
 */
export type SpaceMacStatus = boolean | null;

/* -------------------------------------------------------------------------- *
 * Policies
 * -------------------------------------------------------------------------- */

/**
 * The three baseline policies every spaces-capable PDS implements. A host may
 * implement others, which is why reads keep `$type` as a bare string.
 */
export const SPACE_POLICY = {
  personal: 'com.atproto.personalspace.policy',
  member: 'com.atproto.memberspace.policy',
  managed: 'com.atproto.managedspace.policy',
} as const;

/**
 * A space's policy as read. Every field beyond `$type` belongs to one variant:
 *
 *   - personalspace: none. Only the authority, through apps it authorizes.
 *   - memberspace: `publicRead` / `publicWrite` open either half to everyone;
 *     `allowedApps` limits which OAuth clients may read (absent: any); the two
 *     `publish*` flags make the policy and the member list readable records.
 *   - managedspace: `managingApp` is a `did#service` that answers access checks.
 */
export type SpacePolicy = {
  $type: string;
  publicRead?: boolean;
  publicWrite?: boolean;
  allowedApps?: string[];
  publishPolicy?: boolean;
  publishMembers?: boolean;
  managingApp?: string;
};

/** The policy unions as a *writer* names them: closed, so a typo is a compile error. */
export type SpacePolicyInput =
  | { $type: typeof SPACE_POLICY.personal }
  | {
      $type: typeof SPACE_POLICY.member;
      publicRead?: boolean;
      publicWrite?: boolean;
      allowedApps?: string[];
      publishPolicy?: boolean;
      publishMembers?: boolean;
    }
  | { $type: typeof SPACE_POLICY.managed; managingApp: string; publishPolicy?: boolean };

export type SpaceMember = { did: string; read: boolean; write: boolean };

/* -------------------------------------------------------------------------- *
 * Transports
 * -------------------------------------------------------------------------- */

/**
 * Where a space call is sent and what authenticates it.
 *  - 'oauth'      : the signed-in user's OWN PDS, OAuth DPoP token. `host` and
 *                   `audience` ignored.
 *  - 'credential' : any host in the space, space credential presented to
 *                   `audience`.
 */
export type SpaceTransport = {
  kind: 'oauth' | 'credential';
  call: (host: string, path: string, audience: string, init?: RequestInit) => Promise<Response>;
  /**
   * Present only on a credential transport that knows how to re-mint. Used for
   * the single reactive retry when a credential is refused mid-page; see
   * {@link isCredentialStaleError}.
   */
  renew?: () => Promise<SpaceTransport>;
  /** Whether the credential came without a delegation token. */
  anonymous?: boolean;
};

export function oauthTransport(session: {
  fetchHandler(path: string, init?: RequestInit): Promise<Response>;
}): SpaceTransport {
  return {
    kind: 'oauth',
    // The OAuth session resolves paths against the token's own audience, so the
    // host argument is meaningless here and is deliberately dropped.
    call: (_host, path, _audience, init) => session.fetchHandler(path, init),
  };
}

/**
 * A credential transport addresses whichever host each method names. Pass
 * `renew` — typically a bound `acquireSpaceCredential(..., { forceRefresh: true })`
 * — to enable the one reactive re-mint; without it a refused credential
 * surfaces as an error for the caller to handle.
 *
 * The credential lives in a mutable cell rather than being closed over, and
 * `renew` swaps it in place and hands the *same* transport back. That is what
 * makes one re-mint enough: the component holding this transport keeps holding
 * it, so the next request goes out with the fresh credential instead of
 * re-failing on the stale one and minting again.
 *
 * Concurrent re-mints collapse onto one promise for the same reason: a page
 * that fires three reads at once gets three 401s at once.
 */
export function credentialTransport(
  cred: SpaceCredential,
  renew?: () => Promise<SpaceCredential>,
): SpaceTransport {
  let current = cred;
  let renewing: Promise<SpaceCredential> | null = null;

  const startRenew = (mint: () => Promise<SpaceCredential>): Promise<SpaceCredential> => {
    // Drop the stale entry here rather than trusting the caller's `renew` to
    // have asked for a forced refresh — otherwise a plain
    // `acquireSpaceCredential` would hand back the very credential the host
    // just rejected.
    forgetSpaceCredential(current);
    const pending = mint().finally(() => {
      if (renewing === pending) renewing = null;
    });
    renewing = pending;
    return pending;
  };

  const transport: SpaceTransport = {
    kind: 'credential',
    anonymous: cred.anonymous,
    call: (host, path, audience, init) => spaceFetch(current, joinXrpcUrl(host, path), audience, init),
    renew: renew
      ? async () => {
          current = await (renewing ?? startRenew(renew));
          transport.anonymous = current.anonymous;
          return transport;
        }
      : undefined,
  };
  return transport;
}

/* -------------------------------------------------------------------------- *
 * Errors
 * -------------------------------------------------------------------------- */

/**
 * The machine-readable XRPC `error` string, or null. Branch on this, never on
 * the HTTP status: the same `RepoNotFound` arrives as a 400 from one code path,
 * and a bare `NotAuthorized` may stand in for either of the two more specific
 * refusals, and neither distinction is visible in the status line.
 */
export function spaceErrorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null;
  const code = (err as SpaceXrpcError).xrpcError;
  return typeof code === 'string' && code ? code : null;
}

/**
 * The text to show a person: the host's own `message` where there was one, the
 * error's message otherwise, and null for anything that isn't an Error at all.
 *
 * Never `Error.message` first. That string is built for a console — status,
 * URL, and the first 200 bytes of the body — and putting it in front of a user
 * reads as a crash rather than as the sentence the host actually wrote.
 */
export function spaceErrorMessage(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null;
  const message = (err as SpaceXrpcError).xrpcMessage;
  if (typeof message === 'string' && message) return message;
  return err instanceof Error ? err.message : null;
}

function spaceErrorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
  const status = (err as SpaceXrpcError).status;
  return typeof status === 'number' ? status : null;
}

/**
 * True for the 403 an authorization server's scope check raises when the
 * session was never granted a covering `space:` scope. It is matched on the
 * error the scope checker names, and on its message for hosts that send none.
 */
export function isScopeMissingError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (spaceErrorCode(err) === 'ScopeMissingError') return true;
  if (spaceErrorStatus(err) !== 403) return false;
  return err.message.includes('Missing required scope');
}

/**
 * Whether a host refused the credential itself rather than the request. Every
 * credential failure is a 401 — expired, revoked, a signature that no longer
 * verifies — and every one of them is fixed by a fresh credential, so the
 * status is the test, the same one the reference client uses. A 401 never
 * means "you may not read this": that is `SpaceNotFound` or `NotAuthorized`,
 * which a fresh credential does not fix.
 */
export function isCredentialStaleError(err: unknown): boolean {
  return spaceErrorStatus(err) === 401;
}

/**
 * A space read failure, reduced to the cases a UI actually distinguishes.
 *
 * Three of these are worth reading twice:
 *
 *   - `space-not-found` is overloaded by design. A space that does not exist
 *     and a space that exists but won't admit you are the same answer, so that
 *     a refusal discloses nothing about the space. It never means "this
 *     address is wrong" for certain.
 *   - `repo-not-found` is overloaded the same way. A member who has never
 *     written to the space and a repo you may not read are this one error. It
 *     never means "this account has no data" and must not be rendered as such.
 *   - `not-authorized` is a policy verdict, never a transient failure, and
 *     `reason` is a hint, never a thing to retry against.
 */
export type SpaceReadFailure =
  | { kind: 'space-not-found' }
  | { kind: 'space-deleted' }
  | { kind: 'repo-not-found' }
  | { kind: 'repo-unavailable'; state: 'takendown' | 'suspended' | 'deactivated' }
  | { kind: 'record-not-found' }
  | { kind: 'not-authorized'; reason: 'user' | 'app' | 'unknown' }
  | { kind: 'invalid-credential' }
  | { kind: 'credential-stale' }
  | { kind: 'verification-failed' }
  | { kind: 'scope-missing' }
  | { kind: 'other'; code: string | null };

/**
 * Map a thrown error onto the declared lexicon errors. `RepoSuspended` is
 * declared by every repo-scoped method but is handled here only defensively,
 * and no UI should be built around it specifically.
 */
export function classifySpaceError(err: unknown): SpaceReadFailure {
  if (err instanceof SpaceMacError) return { kind: 'verification-failed' };
  if (isScopeMissingError(err)) return { kind: 'scope-missing' };

  switch (spaceErrorCode(err)) {
    case 'SpaceNotFound':
      return { kind: 'space-not-found' };
    case 'SpaceDeleted':
      return { kind: 'space-deleted' };
    case 'RepoNotFound':
      return { kind: 'repo-not-found' };
    case 'RepoTakendown':
      return { kind: 'repo-unavailable', state: 'takendown' };
    case 'RepoSuspended':
      return { kind: 'repo-unavailable', state: 'suspended' };
    case 'RepoDeactivated':
      return { kind: 'repo-unavailable', state: 'deactivated' };
    case 'RecordNotFound':
      return { kind: 'record-not-found' };
    case 'AccountNotAuthorized':
    case 'UserNotAuthorized':
      return { kind: 'not-authorized', reason: 'user' };
    case 'AppNotAuthorized':
      return { kind: 'not-authorized', reason: 'app' };
    case 'NotAuthorized':
      return { kind: 'not-authorized', reason: 'unknown' };
    case 'InvalidCredential':
    case 'InvalidDelegationToken':
    case 'BadJwtCnf':
      return { kind: 'invalid-credential' };
    case 'InvalidSpaceMac':
      return { kind: 'verification-failed' };
    default:
      break;
  }

  if (isCredentialStaleError(err)) return { kind: 'credential-stale' };
  return { kind: 'other', code: spaceErrorCode(err) };
}

/* -------------------------------------------------------------------------- *
 * Request plumbing
 * -------------------------------------------------------------------------- */

type QueryParams = Record<string, string | number | boolean | undefined>;

/**
 * A space ref carries `:` and `/`, and a record key may carry `:` and `~`, so
 * every parameter goes through URLSearchParams rather than template
 * interpolation. Undefined values are dropped so a method can pass its optional
 * parameters through unconditionally.
 */
function buildQuery(params: QueryParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    search.set(key, String(value));
  }
  return search.toString();
}

type MacCheck<T> = {
  profile: SpaceMacProfile;
  /** The account whose KEM key the host answers with: the repo's. */
  repo: string;
  verify: (
    req: Awaited<ReturnType<typeof createSpaceMacRequest>>,
    headers: Headers,
    body: T,
  ) => Promise<boolean>;
};

/**
 * One GET, with the single reactive re-mint for a refused credential and, when
 * `mac` is given and the transport carries a credential, a MAC requested and
 * checked. A MAC that fails is retried once with the author's KEM key
 * re-resolved, since a rotated key is the likeliest innocent cause; a second
 * failure is thrown, never shown.
 */
async function query<T>(
  t: SpaceTransport,
  host: string,
  audience: string,
  nsid: string,
  params: QueryParams,
  mac?: MacCheck<T>,
): Promise<{ body: T; verified: SpaceMacStatus }> {
  const search = buildQuery(params);
  const path = `/xrpc/${nsid}${search ? `?${search}` : ''}`;
  const wantsMac = !!mac && t.kind === 'credential';

  let transport = t;
  let renewed = false;
  let refreshedKem = false;

  for (;;) {
    const macReq = wantsMac
      ? await createSpaceMacRequest(mac!.profile, await resolveKemKey(mac!.repo, refreshedKem))
      : null;
    const headers: Record<string, string> = { accept: 'application/json' };
    if (macReq) headers['accept-signature'] = macReq.header;

    const res = await transport.call(host, path, audience, { headers });
    if (!res.ok) {
      const err = await readSpaceXrpcError(res, res.url || path);
      // Exactly one reactive re-mint, and only for a credential the host has
      // told us is no longer good. Never a loop, and never for a policy verdict.
      if (!renewed && transport.renew && isCredentialStaleError(err)) {
        transport = await transport.renew();
        renewed = true;
        continue;
      }
      throw err;
    }

    const body = (await res.json()) as T;
    if (!macReq) return { body, verified: null };
    try {
      return { body, verified: await mac!.verify(macReq, res.headers, body) };
    } catch (err) {
      if (!refreshedKem && err instanceof SpaceMacError) {
        refreshedKem = true;
        continue;
      }
      throw err;
    }
  }
}

function assertTransport(t: SpaceTransport, kind: SpaceTransport['kind'], nsid: string): void {
  if (t.kind !== kind) {
    throw new Error(`${nsid} requires a ${kind} transport, got ${t.kind}`);
  }
}

/* -------------------------------------------------------------------------- *
 * Reads
 * -------------------------------------------------------------------------- */

/**
 * Caller's OWN PDS only: the spaces the caller has written to *or* is the
 * authority of, newest first. A member who has never written does not appear.
 *
 * An unfiltered listing asserts against a wildcard space type, so it needs a
 * `space:*` grant; filtering by `spaceType` needs only a grant for that type.
 */
export async function listSpaces(
  t: SpaceTransport,
  params: { spaceType?: string; spaceDid?: string; limit?: number; cursor?: string } = {},
): Promise<{ cursor?: string; spaces: SpaceView[] }> {
  assertTransport(t, 'oauth', 'com.atproto.space.listSpaces');
  const { body } = await query<{ cursor?: string; spaces: SpaceView[] }>(
    t,
    '',
    '',
    'com.atproto.space.listSpaces',
    {
      spaceType: params.spaceType,
      spaceDid: params.spaceDid,
      limit: params.limit,
      cursor: params.cursor,
    },
  );
  return body;
}

/**
 * REPO HOST — the member's own PDS, not the space host. Not covered by a MAC
 * (the lexicon has none for listings), so the values here are as trustworthy
 * as the TLS connection that carried them.
 */
export async function listSpaceRecords(
  t: SpaceTransport,
  host: string,
  params: {
    space: string;
    repo: string;
    collection?: string;
    limit?: number;
    cursor?: string;
    excludeValues?: boolean;
  },
): Promise<{ cursor?: string; records: SpaceRecordRow[] }> {
  const { body } = await query<{ cursor?: string; records: SpaceRecordRow[] }>(
    t,
    host,
    params.repo,
    'com.atproto.space.listRecords',
    {
      space: params.space,
      repo: params.repo,
      collection: params.collection,
      limit: params.limit,
      cursor: params.cursor,
      excludeValues: params.excludeValues,
    },
  );
  return body;
}

type RecordBody = { uri: string; cid: string; value: Record<string, unknown> };

/** REPO HOST. MAC-checked when read with a credential. */
export async function getSpaceRecord(
  t: SpaceTransport,
  host: string,
  params: { space: string; repo: string; collection: string; rkey: string },
): Promise<RecordBody & { verified: SpaceMacStatus }> {
  const { body, verified } = await query<RecordBody>(
    t,
    host,
    params.repo,
    'com.atproto.space.getRecord',
    {
      space: params.space,
      repo: params.repo,
      collection: params.collection,
      rkey: params.rkey,
    },
    {
      profile: 'atproto-space-record',
      repo: params.repo,
      verify: (req, headers, b) => verifySpaceRecordMac(req, headers, b),
    },
  );
  return { ...body, verified };
}

/**
 * REPO HOST. Throws `RepoNotFound` for a member who has never written to the
 * space — that is the absence of a commit, not the absence of a member.
 */
export async function getSpaceLatestCommit(
  t: SpaceTransport,
  host: string,
  params: { space: string; repo: string },
): Promise<{ commit: SpaceCommit; verified: SpaceMacStatus }> {
  const { body, verified } = await query<{ commit: SpaceCommit }>(
    t,
    host,
    params.repo,
    'com.atproto.space.getLatestCommit',
    { space: params.space, repo: params.repo },
    {
      profile: 'atproto-space-commit',
      repo: params.repo,
      verify: (req, headers, b) => verifySpaceCommitMac(req, headers, b.commit),
    },
  );
  return { commit: body.commit, verified };
}

/**
 * SPACE HOST. Credential transport ONLY — there is no OAuth path at all, so
 * this is how anyone, the authority included, enumerates a space's writers.
 *
 * What it returns is the *writer set*, maintained by the authority from write
 * notifications: the sync boundary, not an access-control list. It enumerates
 * writers, never readers, and the authority's copy may lag each repo's host.
 */
export async function listSpaceWriters(
  t: SpaceTransport,
  host: string,
  params: { space: string; authority: string; limit?: number; cursor?: string },
): Promise<{ cursor?: string; repos: SpaceWriterEntry[] }> {
  assertTransport(t, 'credential', 'com.atproto.space.listWriters');
  const { body } = await query<{ cursor?: string; repos: SpaceWriterEntry[] }>(
    t,
    host,
    params.authority,
    'com.atproto.space.listWriters',
    { space: params.space, limit: params.limit, cursor: params.cursor },
  );
  return body;
}

/**
 * REPO HOST. The oplog is a transport optimization with no history guarantee —
 * a host may compact or drop it — so omitting `since` returns whatever window
 * is retained, not the repo's full history. The commit it ends on is
 * MAC-checked when read with a credential.
 */
export async function listSpaceRepoOps(
  t: SpaceTransport,
  host: string,
  params: {
    space: string;
    repo: string;
    since?: string;
    limit?: number;
    cursor?: string;
    excludeValues?: boolean;
  },
): Promise<{ ops: SpaceOpEntry[]; commit?: SpaceCommit; cursor?: string; verified: SpaceMacStatus }> {
  const { body, verified } = await query<{ ops: SpaceOpEntry[]; commit?: SpaceCommit; cursor?: string }>(
    t,
    host,
    params.repo,
    'com.atproto.space.listRepoOps',
    {
      space: params.space,
      repo: params.repo,
      since: params.since,
      limit: params.limit,
      cursor: params.cursor,
      excludeValues: params.excludeValues,
    },
    {
      profile: 'atproto-space-commit',
      repo: params.repo,
      verify: async (req, headers, b) => (b.commit ? verifySpaceCommitMac(req, headers, b.commit) : false),
    },
  );
  return { ...body, verified };
}

/**
 * SPACE HOST, OAuth, and authority-only: a space's policy is the authority's
 * own state. Everyone else learns the policy only if the authority publishes
 * it as a record (`publishPolicy`), or by what a credential request answers.
 */
export async function getSpace(
  t: SpaceTransport,
  params: { space: string },
): Promise<{ space: string; policy: SpacePolicy }> {
  assertTransport(t, 'oauth', 'com.atproto.space.getSpace');
  const { body } = await query<{ space: string; policy: SpacePolicy }>(
    t,
    '',
    '',
    'com.atproto.space.getSpace',
    { space: params.space },
  );
  return body;
}

/**
 * SPACE HOST, OAuth, authority-only, and memberspace-only: any other policy
 * answers `PolicyMismatch`. The list carries each member's read and write
 * access separately.
 */
export async function listSpaceMembers(
  t: SpaceTransport,
  params: { space: string; limit?: number; cursor?: string },
): Promise<{ cursor?: string; members: SpaceMember[] }> {
  assertTransport(t, 'oauth', 'com.atproto.memberspace.listMembers');
  const { body } = await query<{ cursor?: string; members: SpaceMember[] }>(
    t,
    '',
    '',
    'com.atproto.memberspace.listMembers',
    { space: params.space, limit: params.limit, cursor: params.cursor },
  );
  return body;
}

/**
 * REPO HOST. A blob a record in the space references. It needs the same
 * credential a record read does, so it is fetched through the transport and
 * handed back as a Blob, never as a URL an `<img>` could load without one.
 */
export async function getSpaceBlob(
  t: SpaceTransport,
  host: string,
  params: { space: string; repo: string; cid: string },
): Promise<Blob> {
  const path = `/xrpc/com.atproto.space.getBlob?${buildQuery(params)}`;
  let res = await t.call(host, path, params.repo);
  if (res.status === 401 && t.renew) {
    res = await (await t.renew()).call(host, path, params.repo);
  }
  if (!res.ok) throw await readSpaceXrpcError(res, res.url || path);
  return res.blob();
}

/* -------------------------------------------------------------------------- *
 * Writes
 * -------------------------------------------------------------------------- */

/**
 * The write half of the space methods.
 *
 * Three properties separate these from every read above, and all three come
 * from the same fact: a write is attributed to its author.
 *
 * **OAuth only, and no host.** A space credential is a capability to *read* a
 * space; it never authorizes a write. An OAuth token addresses its own
 * audience, which is the caller's PDS, which is where their repo in the space
 * lives — so unlike the reads there is no host to choose and none is taken.
 *
 * **Own repo only.** `repo` is required and must be the authenticated member.
 * It is still passed rather than inferred because the lexicon requires it.
 *
 * **Collection-scoped grant.** Reads are authorized per space; writes are
 * authorized per collection *within* a space. See `spaceWriteActionsFor` in
 * `@/lib/oauth/scopes` for reading that back.
 *
 * **The space must exist.** Writing to a space nobody created fails with
 * `SpaceNotFound`; the alpha's "writing materializes the space" is gone.
 */
async function post(
  t: SpaceTransport,
  nsid: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const res = await t.call('', `/xrpc/${nsid}`, '', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });

  // No stale-credential retry, unlike `query`: that retry re-mints a space
  // credential, and these methods never carry one. An OAuth token that needs
  // refreshing is the session layer's job and happens under `call`.
  if (!res.ok) throw await readSpaceXrpcError(res, res.url || `/xrpc/${nsid}`);
  return res;
}

async function procedure<T>(
  t: SpaceTransport,
  nsid: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await post(t, nsid, body);
  return (await res.json()) as T;
}

/**
 * A procedure whose lexicon declares no output. The server answers 200 with an
 * empty body and no content type, so the response is never read — parsing it
 * as JSON would throw on the success path, which is the failure mode this
 * exists to avoid.
 */
async function procedureVoid(
  t: SpaceTransport,
  nsid: string,
  body: Record<string, unknown>,
): Promise<void> {
  await post(t, nsid, body);
}

export type SpaceWriteResult = {
  uri: string;
  cid: string;
  validationStatus?: string;
};

/**
 * Create or update one record. `validate` is left unset deliberately: the PDS
 * then validates against a lexicon when it knows one and accepts the record
 * when it doesn't, which is what an explorer wants.
 */
export function putSpaceRecord(
  t: SpaceTransport,
  params: {
    space: string;
    repo: string;
    collection: string;
    rkey: string;
    record: Record<string, unknown>;
  },
): Promise<SpaceWriteResult> {
  assertTransport(t, 'oauth', 'com.atproto.space.putRecord');
  return procedure(t, 'com.atproto.space.putRecord', {
    space: params.space,
    repo: params.repo,
    collection: params.collection,
    rkey: params.rkey,
    record: params.record,
  });
}

/**
 * Create one record, letting the PDS assign the key when none is given.
 * Refuses with `RecordAlreadyExists` when a key is given and taken, which is
 * the difference from {@link putSpaceRecord}.
 */
export function createSpaceRecord(
  t: SpaceTransport,
  params: {
    space: string;
    repo: string;
    collection: string;
    rkey?: string;
    record: Record<string, unknown>;
  },
): Promise<SpaceWriteResult> {
  assertTransport(t, 'oauth', 'com.atproto.space.createRecord');
  return procedure(t, 'com.atproto.space.createRecord', {
    space: params.space,
    repo: params.repo,
    collection: params.collection,
    ...(params.rkey ? { rkey: params.rkey } : {}),
    record: params.record,
  });
}

/**
 * Delete one record. Succeeds whether or not it was there, so a double-submit
 * is not an error and the caller needs no existence check first.
 */
export function deleteSpaceRecord(
  t: SpaceTransport,
  params: { space: string; repo: string; collection: string; rkey: string },
): Promise<Record<string, never>> {
  assertTransport(t, 'oauth', 'com.atproto.space.deleteRecord');
  return procedure(t, 'com.atproto.space.deleteRecord', {
    space: params.space,
    repo: params.repo,
    collection: params.collection,
    rkey: params.rkey,
  });
}

/* -------------------------------------------------------------------------- *
 * Space administration
 * -------------------------------------------------------------------------- */

/**
 * The space lifecycle: create a space, replace its policy, delete it, maintain
 * a memberspace's member list, and drop a repo from the writer set.
 *
 * These are governed by a `manage` op on the `space:` scope, which is a
 * separate axis from reads and record writes: a grant covering every read and
 * write in a space still cannot create, reconfigure or delete one. See
 * `spaceManageOpsFor` in `@/lib/oauth/scopes`.
 *
 * All are OAuth-only and take no host. Only the space's own authority may call
 * them, and the authority's OAuth token addresses its own PDS — which is the
 * space host.
 */

/**
 * Create a space under the signed-in account, which becomes its authority.
 * Omitting `skey` has the host mint a TID; space types whose key is a literal
 * (`literal:self`) need it passed. Collides with `SpaceAlreadyExists` when the
 * (type, key) pair is taken.
 */
export function createSpace(
  t: SpaceTransport,
  params: { spaceType: string; skey?: string; policy: SpacePolicyInput },
): Promise<{ space: string }> {
  assertTransport(t, 'oauth', 'com.atproto.space.createSpace');
  return procedure(t, 'com.atproto.space.createSpace', {
    spaceType: params.spaceType,
    ...(params.skey ? { skey: params.skey } : {}),
    policy: params.policy,
  });
}

/**
 * Replace a space's policy wholesale (last write wins). The same `$type` is a
 * configuration change; a different one migrates the space and discards what
 * the old policy held, such as a member list, so migrating back does not
 * restore it.
 */
export function updateSpace(
  t: SpaceTransport,
  params: { space: string; policy: SpacePolicyInput },
): Promise<void> {
  assertTransport(t, 'oauth', 'com.atproto.space.updateSpace');
  return procedureVoid(t, 'com.atproto.space.updateSpace', {
    space: params.space,
    policy: params.policy,
  });
}

/**
 * Delete a space, along with the authority's own repo in it. Idempotent, and
 * not undoable. Other members' repos live on their own PDSes and are not erased
 * by this — it ends the space without erasing what its members wrote.
 */
export function deleteSpace(t: SpaceTransport, params: { space: string }): Promise<void> {
  assertTransport(t, 'oauth', 'com.atproto.space.deleteSpace');
  return procedureVoid(t, 'com.atproto.space.deleteSpace', { space: params.space });
}

/**
 * Add members to a memberspace, or change existing members' access, in one
 * commit (at most 100). Taking write away also drops the member from the
 * writer set. Nobody is notified: membership is a permission, not an
 * invitation.
 */
export function putSpaceMembers(
  t: SpaceTransport,
  params: { space: string; members: SpaceMember[] },
): Promise<void> {
  assertTransport(t, 'oauth', 'com.atproto.memberspace.putMembers');
  return procedureVoid(t, 'com.atproto.memberspace.putMembers', {
    space: params.space,
    members: params.members,
  });
}

/**
 * Remove members (at most 100). This governs future credentials and writes; a
 * credential already in someone's hands stays good until it expires, and what
 * they wrote stays in their own repo.
 */
export function removeSpaceMembers(
  t: SpaceTransport,
  params: { space: string; dids: string[] },
): Promise<void> {
  assertTransport(t, 'oauth', 'com.atproto.memberspace.removeMembers');
  return procedureVoid(t, 'com.atproto.memberspace.removeMembers', {
    space: params.space,
    dids: params.dids,
  });
}

/**
 * Drop a repo from the writer set. The account is added back the next time it
 * makes an authorized write, so this is a sync-boundary tool, not a ban.
 */
export function removeSpaceWriter(
  t: SpaceTransport,
  params: { space: string; repo: string },
): Promise<void> {
  assertTransport(t, 'oauth', 'com.atproto.space.removeWriter');
  return procedureVoid(t, 'com.atproto.space.removeWriter', {
    space: params.space,
    repo: params.repo,
  });
}

/* -------------------------------------------------------------------------- *
 * Pagination
 * -------------------------------------------------------------------------- */

/**
 * Walk a paginated space listing to the end.
 *
 * A short page is the primary terminator and the cursor the secondary one, so a
 * host that hands back a cursor on its last page cannot spin this forever.
 *
 * `max` bounds the total pulled so a page can't be walked into a space with a
 * million writers.
 */
export async function collectSpacePages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ cursor?: string; items: T[] }>,
  opts: { limit: number; max?: number },
): Promise<{ items: T[]; complete: boolean }> {
  const { limit, max = 1000 } = opts;
  const items: T[] = [];
  let cursor: string | undefined;

  while (items.length < max) {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    if (page.items.length < limit || !page.cursor) {
      return { items, complete: true };
    }
    cursor = page.cursor;
  }

  return { items, complete: false };
}
