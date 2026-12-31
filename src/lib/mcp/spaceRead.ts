/**
 * Reading permissioned spaces from the hosted MCP server, with nobody signed in.
 *
 * The spaces beta lets an authority issue a credential with no delegation token
 * for a space whose policy grants public read, and that is all this module
 * asks for. A members-only space refuses, and the refusal is reported as an
 * answer rather than an error: "not readable without a member's session" is a
 * fact about the space, and an agent needs it to tell a person what to do next.
 *
 * The browser explorer does the same exchange through ./spaceCredential, and
 * this reuses its pieces, but three things differ on a server and are encoded
 * here rather than left to each tool:
 *
 *   - **Every host is guarded.** The space host is the authority's PDS and a
 *     repo host is each writer's, both read out of DID documents anyone can
 *     author. Callers pass identities from resolveGuardedIdentity, whose `pds`
 *     has already cleared the SSRF guard; nothing here resolves a host itself.
 *   - **Every response is bounded.** Global fetch waits forever and buffers
 *     whatever arrives. Each request here carries a timeout and has its body
 *     read under the same byte cap the PDS clients use, before anything parses
 *     it. The capped body is rebuilt into a Response with the original
 *     headers, because a MAC check reads both.
 *   - **No credential outlives the call.** ./spaceCredential keeps a
 *     module-level cache keyed by space, which is right for one person's page
 *     and wrong for a process serving everyone: entries would accumulate for
 *     every space any caller named, on hosts any caller can run. A credential
 *     here is minted per tool call, with a fresh key, and dropped with it. The
 *     price is one exchange per call.
 */

import {
  exchangeSpaceCredential,
  joinXrpcUrl,
  spaceFetch,
  type SpaceCredential,
} from '@/utils/atproto/spaceCredential';
import { generateSpaceCredentialKey } from '@/utils/atproto/spaceSignature';
import {
  classifySpaceError,
  spaceErrorCode,
  type SpaceReadFailure,
  type SpaceTransport,
} from '@/utils/atproto/spaceClient';
import { readCappedText } from '@/utils/cappedJson';

/** Per request, matching the 8s upstreamFetch gives every other outbound call. */
export const SPACE_FETCH_MS = 8_000;

/** Statuses whose Response may not carry a body at all. */
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/**
 * Read a response under the byte cap and hand back an equivalent one whose body
 * is already in memory. Status and headers carry over; `url` does not, which
 * the space client tolerates (it falls back to the request path in errors).
 */
async function capResponse(res: Response): Promise<Response> {
  const text = await readCappedText(res);
  const body = NULL_BODY_STATUSES.has(res.status) || text === '' ? null : text;
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

function withTimeout(init?: RequestInit): RequestInit {
  return { ...init, signal: init?.signal ?? AbortSignal.timeout(SPACE_FETCH_MS) };
}

/** Plain fetch, never following a redirect, bounded in time and size. */
export const boundedSpaceFetch: typeof fetch = async (input, init) =>
  capResponse(await fetch(input, { ...withTimeout(init), redirect: 'error' }));

function anonymousTransport(cred: SpaceCredential): SpaceTransport {
  return {
    kind: 'credential',
    anonymous: true,
    // spaceFetch already refuses redirects and never retries; this adds the
    // timeout and the cap. There is deliberately no `renew`: the credential
    // was minted for this call, so a 401 against it is a verdict to report,
    // not staleness to retry through.
    call: async (host, path, audience, init) =>
      capResponse(await spaceFetch(cred, joinXrpcUrl(host, path), audience, withTimeout(init))),
  };
}

export type PublicSpaceAccess =
  | { status: 'public'; transport: SpaceTransport }
  | {
      status: 'refused';
      failure: SpaceReadFailure;
      /** The host's own error string, verbatim, when it sent one. */
      code: string | null;
    };

/**
 * Ask the space's host for an anonymous credential.
 *
 * `spaceHost` must already be guarded: pass the `pds` of the authority's
 * resolveGuardedIdentity bundle. A refusal the host stated as an XRPC error
 * comes back as `refused`; a failure with no XRPC error behind it (a timeout,
 * a 502 page, a redirect) is thrown, so the tool layer reports it as the
 * upstream failure it is.
 */
export async function openPublicSpace(space: string, spaceHost: string): Promise<PublicSpaceAccess> {
  const key = await generateSpaceCredentialKey();
  try {
    const cred = await exchangeSpaceCredential({
      spaceHost,
      space,
      key,
      fetchImpl: boundedSpaceFetch,
    });
    return { status: 'public', transport: anonymousTransport(cred) };
  } catch (err) {
    const code = spaceErrorCode(err);
    if (code === null) throw err;
    return { status: 'refused', failure: classifySpaceError(err), code };
  }
}

/**
 * What a refusal means, in words an agent can relay. The overloaded answers
 * stay overloaded: `SpaceNotFound` to an anonymous reader is the same for a
 * space that does not exist and one that will not admit them, by design, and
 * saying otherwise would be inventing a fact the host withheld.
 */
export function describeRefusal(failure: SpaceReadFailure, code: string | null): string {
  switch (failure.kind) {
    case 'space-not-found':
      return (
        'The host answered SpaceNotFound. It gives that same answer for a space that does not exist ' +
        'and for one that is not publicly readable, so this does not show which.'
      );
    case 'space-deleted':
      return 'The host says this space was deleted.';
    case 'not-authorized':
      return failure.reason === 'app'
        ? 'The space only admits apps its authority has listed, and this server is not one of them.'
        : 'The space is not publicly readable. Reading it takes a member’s own session.';
    case 'invalid-credential':
    case 'credential-stale':
      return 'The host refused the credential it was asked for, which a public space would have issued.';
    default:
      return code
        ? `The host refused with ${code}. It may not serve the spaces beta, or not for anonymous readers.`
        : 'The host refused without saying why.';
  }
}
