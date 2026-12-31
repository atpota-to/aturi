/**
 * Obtaining and holding space credentials.
 *
 * Reading a space beyond your own repo in it takes a **space credential**: a
 * JWT the space authority signs, bound to a P-256 key this app generates, that
 * every repo host in the space accepts. Getting one is
 * `com.atproto.space.authorizeSpaceSync` on the authority's PDS, sent with the
 * `did:key` to bind to and, unless the space is publicly readable, a
 * **delegation token**: `getDelegationToken` on the *signed-in user's own PDS*,
 * over OAuth, attesting "this app is acting for this user, for this space".
 * Single use, ~60 seconds. The authority decides whether to issue.
 *
 * A space whose policy grants public read issues a credential with no
 * delegation token at all, which is what lets a signed-out visitor browse one.
 * {@link acquireSpaceCredential} takes no own-PDS fetch in that case and asks
 * nobody but the authority.
 *
 * A credential reads private data belonging to *other people* — every member's
 * repo in the space — so this module is deliberately the only one that holds
 * one, and holds it as conservatively as it can:
 *
 *   - **Memory only.** No localStorage, no sessionStorage, no IndexedDB. Any of
 *     those is plaintext-readable by any script that reaches this origin and
 *     survives navigation. Memory-only bounds the exposure to the life of one
 *     page, at the cost of one re-mint per page load.
 *   - **Non-extractable key.** The bound keypair (see ./spaceSignature) cannot
 *     be exported, so even script executing here can only sign while the page
 *     lives; the credential is inert without a signature from that exact key.
 *   - **`redirect: 'error'` on every credential-bearing request.** A followed
 *     redirect would resend the credential to a host the request never named.
 *   - **Never `credentials: 'include'`.** PDSes serve
 *     `Access-Control-Allow-Origin: *`, which a credentialed request cannot use.
 *
 * The delegation token is never stored at all: it is single-use, expires in a
 * minute, and is passed straight into the exchange.
 *
 * This module also owns the shared HTTP plumbing (`SpaceXrpcError`,
 * `joinXrpcUrl`) that ./spaceClient builds on, so the dependency edge between
 * the two runs one way only: the client layer imports the credential layer,
 * never the reverse.
 */

import {
  createSpaceCredentialHeaders,
  decodeJwtPayload,
  generateSpaceCredentialKey,
  type SpaceCredentialKey,
} from './spaceSignature';
import type { SpaceAuthority } from './spaceIdentity';

export type SpaceCredential = {
  readonly token: string;
  readonly key: SpaceCredentialKey;
  /** Canonical space ref this credential is scoped to. */
  readonly space: string;
  /** Epoch ms after which to mint a new one, read off the credential's own claims. */
  readonly renewAt: number;
  /**
   * Whether a delegation token went into it. An anonymous credential reads only
   * what the space grants everyone, so a member who signs in later should get
   * a fresh one rather than keep this.
   */
  readonly anonymous: boolean;
  /** The headers presenting it, one signature per audience, built on first use. */
  readonly headers: Map<string, Promise<Record<string, string>>>;
};

/**
 * The one capability this module needs from the OAuth layer: a fetch that hits
 * the SIGNED-IN USER'S OWN PDS with the OAuth DPoP access token and handles the
 * OAuth DPoP-nonce dance. In practice `session.fetchHandler`.
 */
export type OwnPdsFetch = (path: string, init?: RequestInit) => Promise<Response>;

/* -------------------------------------------------------------------------- *
 * Shared HTTP plumbing
 * -------------------------------------------------------------------------- */

/**
 * Every failure out of a space call. The message format is byte-compatible
 * with `pdsClient`'s `fetchJson` on purpose — the explorer's record error panel
 * parses exactly that shape — and `xrpcError` carries the machine-readable
 * `error` field from the JSON body, which is what callers should branch on.
 */
export type SpaceXrpcError = Error & {
  status?: number;
  xrpcError?: string;
  /**
   * The XRPC body's human-readable `message`, when it carried one. Separate
   * from `Error.message`, which is a diagnostic line carrying the status, the
   * URL and the first 200 bytes of the body — useful in a console and unusable
   * on screen. This is the half a host wrote for a person to read.
   */
  xrpcMessage?: string;
};

/**
 * Build the thrown error for a non-OK space response. Consumes the body, so it
 * is only ever called on the throwing path.
 */
export async function readSpaceXrpcError(res: Response, url: string): Promise<SpaceXrpcError> {
  const text = await res.text().catch(() => '');
  const err: SpaceXrpcError = new Error(
    `HTTP ${res.status} ${res.statusText} for ${url} :: ${text.slice(0, 200)}`,
  );
  err.status = res.status;

  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (typeof body?.error === 'string') err.xrpcError = body.error;
    if (typeof body?.message === 'string' && body.message) err.xrpcMessage = body.message;
  } catch {
    // A non-JSON body (a proxy error page, an empty 502) is not an XRPC error
    // and leaves `xrpcError` unset. Callers treat that as "transport failure".
  }

  return err;
}

/**
 * Join an XRPC path onto a host that may itself carry a path prefix.
 *
 * `new URL('/xrpc/…', 'https://host/pds')` discards the `/pds`, which would
 * silently address the wrong service. Resolving a *relative* reference against
 * a base with a trailing slash keeps it.
 */
export function joinXrpcUrl(host: string, path: string): string {
  const base = host.endsWith('/') ? host : `${host}/`;
  return new URL(path.replace(/^\/+/, ''), base).toString();
}

/* -------------------------------------------------------------------------- *
 * The exchange
 * -------------------------------------------------------------------------- */

/** Protocol default credential lifetime, used only when `exp` is unreadable. */
const DEFAULT_CREDENTIAL_LIFETIME_MS = 600_000;

/** Renew this long before expiry, capped at half the credential's lifetime. */
const RENEW_MARGIN_MS = 60_000;

/**
 * `com.atproto.space.getDelegationToken` on the user's own PDS.
 *
 * Needs an OAuth grant with `action=read` — `read_self` is refused, because a
 * delegation token is what an app trades for whole-space access. Single-use and ~60s-lived: spend it immediately, never
 * store it, and if the exchange fails for anything but a transport error, mint
 * a fresh one rather than retrying with the same token.
 */
export async function getDelegationToken(
  fetchOwnPds: OwnPdsFetch,
  space: string,
): Promise<string> {
  const params = new URLSearchParams({ space });
  const path = `/xrpc/com.atproto.space.getDelegationToken?${params}`;
  const res = await fetchOwnPds(path, { headers: { accept: 'application/json' } });
  if (!res.ok) throw await readSpaceXrpcError(res, res.url || path);

  const body = (await res.json()) as { token?: unknown };
  if (typeof body?.token !== 'string' || !body.token) {
    throw new Error('getDelegationToken returned no token');
  }
  return body.token;
}

/**
 * `com.atproto.space.authorizeSpaceSync` on the authority's PDS.
 *
 * Unauthenticated at the HTTP layer: the delegation token, when there is one,
 * rides in the body, and so does the key the credential is to be bound to. No
 * client attestation is sent — aturi.to is a public OAuth client with no
 * published JWKS, so it has nothing to attest with. A space that only admits
 * listed apps is therefore out of reach, and answers `AppNotAuthorized`, which
 * is a fact to surface rather than retry.
 *
 * The credential's `cnf.kid` is checked against the key that was sent. A host
 * that bound it to anything else has issued a credential this app can't use,
 * and finding out at the first read would be a worse error.
 */
export async function exchangeSpaceCredential(opts: {
  spaceHost: string;
  space: string;
  delegationToken?: string;
  key: SpaceCredentialKey;
  /**
   * The fetch that carries the exchange. The browser leaves this unset. A
   * server caller passes one that bounds the wait and the body size, since the
   * host comes from a DID document anyone can write and global fetch bounds
   * neither.
   */
  fetchImpl?: typeof fetch;
}): Promise<SpaceCredential> {
  const { spaceHost, delegationToken, space, key } = opts;
  const url = joinXrpcUrl(spaceHost, 'xrpc/com.atproto.space.authorizeSpaceSync');

  const res = await (opts.fetchImpl ?? fetch)(url, {
    method: 'POST',
    redirect: 'error',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      space,
      credentialKey: key.did,
      ...(delegationToken ? { delegationToken } : {}),
    }),
  });
  if (!res.ok) throw await readSpaceXrpcError(res, url);

  const body = (await res.json()) as { credential?: unknown };
  const token = body?.credential;
  if (typeof token !== 'string' || !token) {
    throw new Error('authorizeSpaceSync returned no credential');
  }
  const claims = decodeJwtPayload(token);
  const cnf = claims?.cnf as { kid?: unknown } | undefined;
  if (cnf?.kid !== key.did) {
    const err: SpaceXrpcError = new Error('The space host bound the credential to a different key');
    err.xrpcError = 'BadJwtCnf';
    throw err;
  }

  return {
    token,
    key,
    space,
    renewAt: renewalTime(claims),
    anonymous: !delegationToken,
    headers: new Map(),
  };
}

/**
 * When to renew, from the claims of the credential we were just handed over TLS
 * by the host that minted it. The signature is not verified and must not be
 * trusted for anything else. A credential whose `exp` we cannot read is treated
 * as living for the protocol default, never as non-expiring.
 */
function renewalTime(claims: Record<string, unknown> | null): number {
  const exp = typeof claims?.exp === 'number' && Number.isFinite(claims.exp) ? claims.exp * 1000 : null;
  if (exp === null) return Date.now() + DEFAULT_CREDENTIAL_LIFETIME_MS - RENEW_MARGIN_MS;
  const iat = typeof claims?.iat === 'number' && Number.isFinite(claims.iat) ? claims.iat * 1000 : Date.now();
  return exp - Math.min(RENEW_MARGIN_MS, (exp - iat) / 2);
}

/* -------------------------------------------------------------------------- *
 * The in-memory credential store
 * -------------------------------------------------------------------------- */

const credentials = new Map<string, SpaceCredential>();
const inflight = new Map<string, Promise<SpaceCredential>>();

/**
 * The normal entry point: return a live credential for a space, minting one if
 * there isn't a usable one already. Concurrent callers for the same space share
 * one exchange rather than each burning a delegation token.
 *
 * `fetchOwnPds` null asks for an anonymous credential — one the authority
 * issues only for a publicly readable space. An anonymous credential is never
 * handed to a caller that brought a session, and vice versa, because they read
 * different things.
 *
 * A fresh keypair is generated per credential — the key is what the credential
 * is bound to, so reusing one across credentials would link them.
 */
export async function acquireSpaceCredential(
  fetchOwnPds: OwnPdsFetch | null,
  space: string,
  authority: SpaceAuthority,
  opts?: { forceRefresh?: boolean },
): Promise<SpaceCredential> {
  const anonymous = fetchOwnPds === null;
  const slot = anonymous ? `anon:${space}` : space;
  if (opts?.forceRefresh) {
    credentials.delete(slot);
  } else {
    const existing = credentials.get(slot);
    if (existing && existing.renewAt > Date.now()) return existing;
    if (existing) credentials.delete(slot);
  }

  const pending = inflight.get(slot);
  if (pending) return pending;

  const minting = (async () => {
    const key = await generateSpaceCredentialKey();
    const delegationToken = fetchOwnPds ? await getDelegationToken(fetchOwnPds, space) : undefined;
    const credential = await exchangeSpaceCredential({
      spaceHost: authority.spaceHost,
      delegationToken,
      space,
      key,
    });
    credentials.set(slot, credential);
    return credential;
  })().finally(() => {
    inflight.delete(slot);
  });

  inflight.set(slot, minting);
  return minting;
}

/** Drop one cached credential — used by the single reactive re-mint. */
export function forgetSpaceCredential(cred: Pick<SpaceCredential, 'space' | 'anonymous'>): void {
  credentials.delete(cred.anonymous ? `anon:${cred.space}` : cred.space);
}

/**
 * Drop everything. Called on sign-out and on account switch: a credential is
 * scoped to the user it was delegated for and must not outlive that session,
 * and neither does the visitor's consent to talk to the authorities that
 * issued them.
 */
export function clearSpaceCredentials(): void {
  credentials.clear();
  inflight.clear();
  unlockedAuthorities.clear();
  notifyUnlockListeners();
}

/* -------------------------------------------------------------------------- *
 * Which authorities the visitor has agreed to talk to
 * -------------------------------------------------------------------------- */

/**
 * Minting a credential in someone's name is not a passive read. Step 1 asks the
 * signed-in user's OWN PDS for a delegation token — a short-lived assertion
 * signed by their own signing key, naming their DID — and step 2 hands it to
 * whatever host the authority's DID document points at. Both the authority DID and, through it,
 * the receiving host come out of the address, and a `read` grant is
 * `authority=*`: the PDS mints for any space ref asked of it, because
 * membership is the authority's determination and not the PDS's.
 *
 * So an `/explore/{attacker-did}/space/{type}/{key}` link, opened and nothing
 * more, would tell a server of the attacker's choosing who the visitor is,
 * where their PDS is, and that they hold whole-space access in this app. No
 * click is involved and nothing about it is visible afterwards.
 *
 * The remedy is consent per authority: the first credential for an authority is
 * minted only once the visitor has been shown which host is about to receive
 * the token and has said yes. Consent covers every space that authority runs,
 * so following links inside a space already unlocked never re-asks, and it is
 * held in memory exactly as conservatively as the credentials themselves.
 */
const unlockedAuthorities = new Set<string>();
const unlockListeners = new Set<() => void>();

function notifyUnlockListeners(): void {
  for (const listener of [...unlockListeners]) listener();
}

/** The unlocked authority DIDs, as a snapshot a React store can compare. */
export function snapshotUnlockedAuthorities(): ReadonlySet<string> {
  return new Set(unlockedAuthorities);
}

/** Record that the visitor agreed to mint credentials from this authority. */
export function unlockSpaceAuthority(did: string): void {
  if (unlockedAuthorities.has(did)) return;
  unlockedAuthorities.add(did);
  notifyUnlockListeners();
}

/** Subscribe to unlock changes. Returns the unsubscribe. */
export function subscribeSpaceAuthorityUnlocks(listener: () => void): () => void {
  unlockListeners.add(listener);
  return () => {
    unlockListeners.delete(listener);
  };
}

/* -------------------------------------------------------------------------- *
 * Using a credential
 * -------------------------------------------------------------------------- */

/**
 * Credential-bearing fetch, addressed to one audience: the DID of the account
 * whose repo is being read, or the authority's for a space-host method. The
 * host refuses a credential presented to an audience other than the one it
 * answers for, which is what stops one member's host replaying a credential
 * against another's.
 *
 * The signature covers only the credential and the audience, so it is built
 * once per audience and reused, as the reference client does. A failed build
 * is not kept, so the next request tries again.
 *
 * Deliberately plain `fetch`, not `upstreamFetch`, so nothing retries a request
 * carrying a credential behind the caller's back.
 */
export async function spaceFetch(
  cred: SpaceCredential,
  url: string,
  audience: string,
  init?: RequestInit,
): Promise<Response> {
  let pending = cred.headers.get(audience);
  if (!pending) {
    pending = createSpaceCredentialHeaders({ token: cred.token, audience, key: cred.key });
    cred.headers.set(audience, pending);
    pending.catch(() => {
      if (cred.headers.get(audience) === pending) cred.headers.delete(audience);
    });
  }
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(await pending)) headers.set(name, value);
  return fetch(url, { ...init, headers, redirect: 'error' });
}
