/**
 * The reads behind the relationship explorer: each account's own likes,
 * reposts and posts from the last 30 days, whom it follows, and who follows
 * whom among the set. `lib/relationship.ts` has the reasoning and the
 * arithmetic; this file only fetches.
 *
 * Public endpoints only: each account's PDS for its records, and the
 * Bluesky AppView for follows and profiles. Who follows whom comes from the
 * AppView's getRelationships rather than Constellation, for the reason given
 * at the top of graphData.ts (Constellation is missing follows older than
 * its index).
 *
 * Every read is per account, or per pair for follows, and kept for ten
 * minutes, so adding an account to a comparison reads only that account,
 * and the signed-in visitor's own records are read once however many
 * profiles they look at. Two callers asking for the same account at once
 * share one read. A read is not cancelled when a caller loses interest:
 * each is bounded (graphData's LIMITS, at most 18 pages of records), and
 * the next caller will want it.
 */

import { ACT_COLLECTIONS, actsFromRecord, followEdge, pairKey, type Act, type ActCollection, type PairFollows } from '@/lib/relationship';
import { DAY_MS, WINDOW_DAYS } from '@/lib/socialGraph';
import { TTLMap } from './cache';
import { APPVIEW } from './config';
import { LIMITS, chunk, getJson, pool, profilesFor, readFollows, recentRecords, type Ctx, type Profile } from './graphData';
import { resolveIdentifier } from './identity';

const TTL = 10 * 60_000;

/** How many of each collection are read at most: the Graph tab's limits. */
export const CAPS: Record<ActCollection, number> = {
  'app.bsky.feed.like': LIMITS.likes,
  'app.bsky.feed.repost': LIMITS.reposts,
  'app.bsky.feed.post': LIMITS.posts,
};

function cached<V>(cache: TTLMap<string, V>, flights: Map<string, Promise<V | null>>, key: string, read: () => Promise<V | null>) {
  const hit = cache.get(key);
  if (hit !== undefined) return Promise.resolve(hit);
  const flying = flights.get(key);
  if (flying) return flying;
  const p = read()
    .then((v) => {
      if (v !== null) cache.set(key, v);
      return v;
    })
    .finally(() => flights.delete(key));
  flights.set(key, p);
  return p;
}

/* ------------------------------------------------------------------ */
/* What each account did                                                */
/* ------------------------------------------------------------------ */

export type ActivityRead = {
  did: string;
  /** Every act toward another account found in the window, any account. */
  acts: Act[];
  /**
   * How far back each collection was read, in ms: the window's start, unless
   * the cap ran out first (a busy liker), or null when the read failed.
   */
  reach: Record<ActCollection, number | null>;
  records: number;
  windowStart: number;
  windowEnd: number;
  requests: number;
};

const activityCache = new TTLMap<string, ActivityRead>(TTL);
const activityFlights = new Map<string, Promise<ActivityRead | null>>();

/** A finished read of `did`'s activity already in hand, if there is one. */
export const cachedActivity = (did: string) => activityCache.get(did);

export function readActivity(account: { did: string; pds?: string | null }): Promise<ActivityRead | null> {
  return cached(activityCache, activityFlights, account.did, async () => {
    const pds = account.pds || (await resolveIdentifier(account.did).then((id) => id.pds).catch(() => null));
    if (!pds) return null;
    const ctx: Ctx = { calls: 0 };
    const windowEnd = Date.now();
    const windowStart = windowEnd - WINDOW_DAYS * DAY_MS;
    const reads = await Promise.all(
      ACT_COLLECTIONS.map((c) => recentRecords(pds, account.did, c, CAPS[c], windowStart, ctx)),
    );
    if (reads.every((r) => r.failed)) return null;
    const acts: Act[] = [];
    const reach = {} as Record<ActCollection, number | null>;
    let records = 0;
    ACT_COLLECTIONS.forEach((c, i) => {
      const r = reads[i];
      records += r.records.length;
      reach[c] = r.failed ? null : r.capped ? Math.min(...r.records.map((x) => x.at)) : windowStart;
      for (const x of r.records) acts.push(...actsFromRecord(account.did, c, x.uri, x.value, x.at));
    });
    return { did: account.did, acts, reach, records, windowStart, windowEnd, requests: ctx.calls };
  });
}

/* ------------------------------------------------------------------ */
/* Whom each account follows                                            */
/* ------------------------------------------------------------------ */

export type FollowAccount = { did: string; handle?: string; displayName?: string; avatar?: string };
export type FollowsRead = { list: FollowAccount[]; capped: boolean };

const followsCache = new TTLMap<string, FollowsRead>(TTL);
const followsFlights = new Map<string, Promise<FollowsRead | null>>();

/** Whom `did` follows, newest first, up to graphData's limit (`capped` past it). */
export function readFollowList(did: string): Promise<FollowsRead | null> {
  return cached(followsCache, followsFlights, did, async () => {
    const ctx: Ctx = { calls: 0 };
    const read = await readFollows(did, ctx);
    // readFollows hands back what it got; nothing at all from an account
    // that follows people means the AppView didn't answer.
    if (!read.list.length && ctx.calls <= 1) {
      const p = await profileOf(did);
      if (p && (p.followsCount ?? 0) > 0) return null;
    }
    return {
      list: read.list.map((p) => ({ did: p.did, handle: p.handle, displayName: p.displayName, avatar: p.avatar })),
      capped: read.capped,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Who follows whom                                                     */
/* ------------------------------------------------------------------ */

const linkCache = new TTLMap<string, PairFollows>(TTL);

type RelationshipsPage = {
  relationships?: { did?: string; following?: string; followedBy?: string; notFound?: boolean }[];
};

/**
 * For every pair in `dids`, whether each follows the other, keyed by
 * `pairKey(a, b)` with a before b in the list. One getRelationships request
 * per account answers its pairs with every account after it, so n accounts
 * take at most n - 1 requests, and pairs already known take none.
 */
export async function readFollowLinks(dids: readonly string[]): Promise<Map<string, PairFollows>> {
  const out = new Map<string, PairFollows>();
  const ask: { actor: string; others: string[] }[] = [];
  dids.forEach((a, i) => {
    const others: string[] = [];
    for (const b of dids.slice(i + 1)) {
      const hit = linkCache.get(pairKey(a, b)) ?? flip(linkCache.get(pairKey(b, a)));
      if (hit) out.set(pairKey(a, b), hit);
      else others.push(b);
    }
    if (others.length) ask.push({ actor: a, others });
  });
  const ctx: Ctx = { calls: 0 };
  await pool(ask, 4, async ({ actor, others }) => {
    for (const part of chunk(others, LIMITS.relChunk)) {
      const params = new URLSearchParams({ actor });
      part.forEach((d) => params.append('others', d));
      const page = await getJson<RelationshipsPage>(`${APPVIEW}/xrpc/app.bsky.graph.getRelationships?${params}`, ctx);
      if (!page) continue;
      for (const r of page.relationships ?? []) {
        if (!r.did || r.notFound) continue;
        const follows: PairFollows = { ab: followEdge(r.following), ba: followEdge(r.followedBy) };
        linkCache.set(pairKey(actor, r.did), follows);
        out.set(pairKey(actor, r.did), follows);
      }
    }
  });
  return out;
}

const flip = (f: PairFollows | undefined): PairFollows | undefined => (f ? { ab: f.ba, ba: f.ab } : undefined);

/* ------------------------------------------------------------------ */
/* Profiles                                                             */
/* ------------------------------------------------------------------ */

const profileCache = new TTLMap<string, Profile>(TTL);

async function profileOf(did: string): Promise<Profile | null> {
  return (await readProfiles([did])).get(did) ?? null;
}

/** Names, faces and counts for the accounts compared. */
export async function readProfiles(dids: readonly string[]): Promise<Map<string, Profile>> {
  const out = new Map<string, Profile>();
  const missing: string[] = [];
  for (const d of dids) {
    const hit = profileCache.get(d);
    if (hit) out.set(d, hit);
    else missing.push(d);
  }
  if (missing.length) {
    const got = await profilesFor(missing, { calls: 0 });
    for (const [d, p] of got) {
      profileCache.set(d, p);
      out.set(d, p);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* The posts acts point at                                              */
/* ------------------------------------------------------------------ */

export type PostGlance = { uri: string; text: string; hasMedia: boolean };

const postCache = new TTLMap<string, PostGlance | null>(TTL);

type PostsPage = { posts?: { uri: string; record?: { text?: string }; embed?: { $type?: string; media?: { $type?: string } } }[] };

/**
 * The opening text of each post, for the list of acts between a pair: what
 * was liked, reposted or quoted, and the replies themselves. 25 a request,
 * the AppView's limit. A post it doesn't return (deleted, or taken down) is
 * null.
 */
export async function readPosts(uris: readonly string[]): Promise<Map<string, PostGlance | null>> {
  const out = new Map<string, PostGlance | null>();
  const missing: string[] = [];
  for (const u of new Set(uris)) {
    const hit = postCache.get(u);
    if (hit !== undefined) out.set(u, hit);
    else missing.push(u);
  }
  const ctx: Ctx = { calls: 0 };
  await pool(chunk(missing, 25), 3, async (part) => {
    const params = new URLSearchParams();
    part.forEach((u) => params.append('uris', u));
    const page = await getJson<PostsPage>(`${APPVIEW}/xrpc/app.bsky.feed.getPosts?${params}`, ctx);
    if (!page) return;
    const got = new Map((page.posts ?? []).map((p) => [p.uri, p]));
    for (const u of part) {
      const p = got.get(u);
      const media = (t?: string) => !!t && /images|video/.test(t);
      const glance = p
        ? { uri: u, text: p.record?.text ?? '', hasMedia: media(p.embed?.$type) || media(p.embed?.media?.$type) }
        : null;
      postCache.set(u, glance);
      out.set(u, glance);
    }
  });
  return out;
}
