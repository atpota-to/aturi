/**
 * The handle debugger's requests: the evidence for one handle, gathered step
 * by step. What it means is in handle.ts; the run that every asker of one
 * handle shares is in checkRuns.ts (useHandleCheck), so the Explorer's
 * Checks tab and the tool page it links to make it once between them.
 */

import { APPVIEW } from '@/utils/atproto/config';
import { describeRepo, getRepoStatus } from '@/utils/atproto/pdsClient';
import { fetchDidDocument } from './didDocument';
import { pdsEndpointFrom, resolvedDid, type HandleEvidence, type HandleProbe } from './handle';

async function json<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Gather the evidence for one handle, publishing as each part arrives so the
 * list fills in step by step. Nothing here throws for a failed lookup: a step
 * that could not be made is evidence too, and is recorded as `null`.
 */
export async function investigateHandle(
  handle: string,
  signal: AbortSignal,
  publish: (evidence: HandleEvidence) => void,
): Promise<HandleEvidence> {
  let evidence: HandleEvidence = { handle };
  const update = (patch: Partial<HandleEvidence>) => {
    evidence = { ...evidence, ...patch };
    publish(evidence);
  };
  publish(evidence);

  try {
    const res = await fetch(`/api/tools/handle?handle=${encodeURIComponent(handle)}`, { signal });
    const body = (await res.json()) as ({ ok: true } & HandleProbe) | { ok: false; error: string };
    if (!body.ok) throw new Error(body.error);
    update({ probe: body });
  } catch (err) {
    if (signal.aborted) throw err;
    update({ probe: null, probeError: 'The lookup service did not answer. Try again in a moment.' });
    return evidence;
  }

  const did = resolvedDid(evidence.probe);
  if (!did) return evidence;

  try {
    update({ document: await fetchDidDocument(did, signal) });
  } catch (err) {
    if (signal.aborted) throw err;
    update({ document: null, documentError: err instanceof Error ? err.message : undefined });
    return evidence;
  }

  const endpoint = pdsEndpointFrom(evidence.document)?.replace(/\/$/, '') ?? null;
  await Promise.all([
    (async () => {
      if (!endpoint) return;
      try {
        const [repo, status] = await Promise.all([
          describeRepo(endpoint, did).catch(() => null),
          getRepoStatus(endpoint, did).catch(() => null),
        ]);
        if (signal.aborted) return;
        update({
          pds:
            repo || status
              ? {
                  endpoint,
                  reachable: true,
                  handle: repo?.handle,
                  handleIsCorrect: repo?.handleIsCorrect,
                  active: status?.active,
                  status: status?.status,
                }
              : { endpoint, reachable: false },
        });
      } catch {
        if (!signal.aborted) update({ pds: { endpoint, reachable: false } });
      }
    })(),
    (async () => {
      try {
        const profile = await json<{ handle?: string }>(
          `${APPVIEW}/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`,
          signal,
        );
        update({ appview: { handle: profile.handle } });
      } catch (err) {
        if (!signal.aborted) update({ appview: { error: err instanceof Error ? err.message : 'no answer' } });
      }
    })(),
  ]);
  return evidence;
}
