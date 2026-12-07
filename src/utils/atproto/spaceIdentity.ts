/**
 * What a space client needs to learn from DID documents, and whether a host
 * can serve spaces at all.
 *
 * In the beta, a space's host is simply its authority's PDS: the `#atproto_pds`
 * service in the authority's DID document. The alpha's optional
 * `#atproto_space_host` service and `#atproto_space` signing key are gone, and
 * credentials are signed with the authority's ordinary `#atproto` key.
 *
 * The one new entry is per *member*, not per authority: `#atproto_kem`, a P-256
 * key each account's PDS publishes so a reader can request a response MAC only
 * that PDS can produce (see ./spaceSignature). Hosts are publishing these to
 * PLC gradually, so an account without one is normal for now, not an error.
 */

import { extractPdsEndpoint, fetchDidDocument, type DidDocument } from '../didResolver';
import { TTLMap } from './cache';
import { getServerHealth, normalizePdsBase } from './pdsServer';

export type SpaceAuthority = {
  did: string;
  /** Where space-host requests go: the authority's PDS. */
  spaceHost: string;
};

const KEM_FRAGMENT = '#atproto_kem';

/**
 * DID documents spell entry ids either as a bare fragment (`#atproto_kem`, the
 * PLC directory's form) or fully qualified (`did:plc:…#atproto_kem`, common in
 * did:web documents). Match on the fragment either way.
 */
function hasFragment(id: string | undefined, fragment: string): boolean {
  return typeof id === 'string' && (id === fragment || id.endsWith(fragment));
}

/** The `#atproto_kem` multikey a DID document publishes, or null. */
export function extractKemKey(didDoc: DidDocument): string | null {
  const method = didDoc.verificationMethod?.find((vm) => hasFragment(vm.id, KEM_FRAGMENT));
  return method?.publicKeyMultibase ?? null;
}

/**
 * Resolved documents are the same for the whole life of a page and are read on
 * every space route, so they are cached for the 30 minutes the DID→handle cache
 * uses. Only successes are cached: a transient PLC failure should not pin an
 * authority as unreachable.
 */
const DOC_TTL = 30 * 60_000;
const docCache = new TTLMap<string, DidDocument>(DOC_TTL);
const docInflight = new Map<string, Promise<DidDocument | null>>();

async function resolveDidDocument(did: string, noCache = false): Promise<DidDocument | null> {
  if (!did || !did.startsWith('did:')) return null;
  if (!noCache) {
    const cached = docCache.get(did);
    if (cached) return cached;
    const existing = docInflight.get(did);
    if (existing) return existing;
  }

  const pending = fetchDidDocument(did)
    .then((doc) => {
      if (doc) docCache.set(did, doc);
      return doc;
    })
    .catch(() => null)
    .finally(() => {
      docInflight.delete(did);
    });
  docInflight.set(did, pending);
  return pending;
}

/**
 * Resolve a space authority DID to the host that answers for the space.
 * Returns null on any failure — an unresolvable DID document, a document with
 * no PDS — so callers keep their "unknown" state rather than treating a lookup
 * failure as a missing space.
 */
export async function resolveSpaceAuthority(did: string): Promise<SpaceAuthority | null> {
  const doc = await resolveDidDocument(did);
  if (!doc) return null;
  const endpoint = extractPdsEndpoint(doc);
  if (!endpoint) return null;
  return { did, spaceHost: endpoint.replace(/\/+$/, '') };
}

/**
 * A member's `#atproto_kem` key, or null when their document has none yet.
 * `refresh` bypasses the cache, for the one retry after a MAC fails — the
 * likeliest innocent cause of which is a key the account has since rotated.
 */
export async function resolveKemKey(did: string, refresh = false): Promise<string | null> {
  const doc = await resolveDidDocument(did, refresh);
  return doc ? extractKemKey(doc) : null;
}

/* -------------------------------------------------------------------------- *
 * Does this host serve spaces?
 * -------------------------------------------------------------------------- */

const SPACES_PDS_TTL = 10 * 60_000;
const spacesPdsCache = new TTLMap<string, boolean>(SPACES_PDS_TTL);

/**
 * Whether a PDS serves the `com.atproto.space.*` methods.
 *
 * Nothing in atproto advertises this before sign-in — OAuth server metadata
 * says nothing about spaces — so it is inferred, two ways:
 *
 *   1. The reference PDS's `_health` reports a `spacesMigration` object on every
 *      build that has spaces. That is a property of the software, not of the
 *      lexicon, so it is the cheap first check and not the only one.
 *   2. Otherwise, ask a space method a malformed question. A host that has the
 *      method rejects the parameter or the missing credential in its own words;
 *      a host that doesn't forwards an unknown method to the AppView, which
 *      refuses it as `AuthMissing`, or answers that the method doesn't exist.
 *      This is what catches non-reference implementations.
 *
 * Any failure answers `false`. "We couldn't confirm" and "no" lead to the same
 * advice, and callers that need to tell them apart should say so in their copy
 * rather than asking this to carry a third state.
 */
export async function pdsSupportsSpaces(pds: string): Promise<boolean> {
  if (!pds) return false;
  const base = normalizePdsBase(pds);
  const cached = spacesPdsCache.get(base);
  if (cached !== undefined) return cached;

  const supported = await (async () => {
    try {
      const health = (await getServerHealth(base)) as { spacesMigration?: unknown };
      if (health && typeof health.spacesMigration === 'object' && health.spacesMigration) {
        return true;
      }
    } catch {
      // Not every PDS serves `_health`; fall through to the probe.
    }
    try {
      const res = await fetch(`${base}/xrpc/com.atproto.space.getSpace?space=-`, {
        headers: { accept: 'application/json' },
        redirect: 'error',
      });
      if (res.status === 404 || res.status === 501) return false;
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      const error = typeof body?.error === 'string' ? body.error : '';
      if (!error || error === 'AuthMissing' || error === 'MethodNotImplemented') return false;
      return true;
    } catch {
      return false;
    }
  })();

  spacesPdsCache.set(base, supported);
  return supported;
}
