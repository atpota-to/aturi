import { CRED_BLUE_API } from '@/utils/atproto/config';

export type CredBlueScore = {
  handle: string;
  did: string;
  scores: {
    combined: number;
    bluesky: number;
    atproto: number;
  };
  cachedAt?: string;
  version?: string;
  source?: 'memory' | 'supabase';
  ageMs?: number;
};

/**
 * What cred.blue said about an account: a cached score, a definite "not
 * scored yet" (204 or 404), or nothing usable (an error status, a network
 * failure, a body that isn't JSON). The last two used to be one answer, so a
 * cred.blue outage read as "this account hasn't been scored yet".
 */
export type CredBlueLookup =
  | { status: 'scored'; score: CredBlueScore }
  | { status: 'unscored' }
  | { status: 'unavailable' };

/**
 * Fetches a cached cred.blue score for the given handle or DID. The endpoint
 * will not trigger a fresh compute on the backend.
 */
export async function fetchCachedCredBlueScore(
  identifier: string,
): Promise<CredBlueLookup> {
  if (!identifier) return { status: 'unscored' };
  const cleaned = identifier.replace(/^@/, '');
  const url = `${CRED_BLUE_API}/api/score/${encodeURIComponent(cleaned)}`;
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } });
    if (res.status === 204 || res.status === 404) return { status: 'unscored' };
    if (!res.ok) return { status: 'unavailable' };
    return { status: 'scored', score: (await res.json()) as CredBlueScore };
  } catch {
    return { status: 'unavailable' };
  }
}
