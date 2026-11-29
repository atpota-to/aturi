/**
 * How a handful of accounts relate to one another: who follows whom, whom
 * they both follow, and what each did toward the others in the last 30
 * days. Pure: `utils/atproto/relationshipData.ts` reads the inputs, and
 * `components/explore/relationship/` draws them.
 *
 * The Graph tab reads one account's whole neighbourhood, a few hundred
 * requests. This reads less, because the question is narrower. Whatever one
 * account did toward another (a like, a repost, a reply, a quote, a
 * mention) is a record in the first account's own repository, so reading
 * each account's likes, reposts and posts from the window once gives every
 * pair among them, both ways: N reads for N accounts, not one per pair. An
 * account already read (the signed-in visitor's own, say) costs nothing for
 * the next pair it is in.
 *
 * What it can't see: anything that left no record in either repository.
 * Views, bookmarks and direct messages leave none, a deleted like is gone,
 * and a block hides nothing here (blocks are records too, but are not read).
 * Only Bluesky's collections are read, so activity in other apps is not
 * counted.
 */

import {
  DAY_MS,
  ENGAGEMENT_KINDS,
  WINDOW_DAYS,
  didOfUri,
  tidToMs,
  type EngagementKind,
  type KindCounts,
} from './socialGraph';

/** The most accounts compared at once. Pairs grow as n(n-1)/2: six is fifteen. */
export const MAX_ACCOUNTS = 6;

/** The collections an account's acts toward others are read from. */
export const ACT_COLLECTIONS = ['app.bsky.feed.like', 'app.bsky.feed.repost', 'app.bsky.feed.post'] as const;
export type ActCollection = (typeof ACT_COLLECTIONS)[number];

/** One thing one account did toward another, and where to find it. */
export type Act = {
  from: string;
  to: string;
  kind: EngagementKind;
  /** When, in ms, from the record's own `createdAt`. */
  at: number;
  /** The record that is the act: the like, the repost, or the post. */
  uri: string;
  /** The post acted on, where there is one: liked, reposted, replied to, quoted. */
  subject: string | null;
};

function refUri(v: unknown): string | null {
  return v && typeof v === 'object' && typeof (v as { uri?: unknown }).uri === 'string' ? (v as { uri: string }).uri : null;
}

/**
 * The acts in one of `from`'s records. A like or repost is one act toward
 * the author of what it names. A post can be several: a reply to the parent
 * post's author, a quote of the quoted post's author, and a mention of each
 * account its text links (each account once, however often it is linked).
 * Acts toward `from` itself are left out: liking your own post isn't
 * engaging with anyone.
 */
export function actsFromRecord(
  from: string,
  collection: string,
  uri: string,
  value: Record<string, unknown>,
  at: number,
): Act[] {
  const out: Act[] = [];
  const add = (to: string | null, kind: EngagementKind, subject: string | null) => {
    if (to && to !== from) out.push({ from, to, kind, at, uri, subject });
  };
  if (collection === 'app.bsky.feed.like' || collection === 'app.bsky.feed.repost') {
    const subject = refUri(value.subject);
    add(didOfUri(subject), collection === 'app.bsky.feed.like' ? 'like' : 'repost', subject);
    return out;
  }
  if (collection !== 'app.bsky.feed.post') return out;

  const parent = refUri((value.reply as { parent?: unknown } | undefined)?.parent);
  add(didOfUri(parent), 'reply', parent);

  const embed = value.embed as { $type?: string; record?: unknown } | undefined;
  const quoted =
    embed?.$type === 'app.bsky.embed.record'
      ? refUri(embed.record)
      : embed?.$type === 'app.bsky.embed.recordWithMedia'
        ? refUri((embed.record as { record?: unknown } | undefined)?.record)
        : null;
  // A record embed can be a feed, a list or a starter pack; only a post is a quote.
  if (quoted && quoted.includes('/app.bsky.feed.post/')) add(didOfUri(quoted), 'quote', quoted);

  const mentioned = new Set<string>();
  for (const f of Array.isArray(value.facets) ? value.facets : []) {
    for (const feat of (f as { features?: unknown[] } | null)?.features ?? []) {
      const ft = feat as { $type?: string; did?: unknown } | null;
      if (ft?.$type === 'app.bsky.richtext.facet#mention' && typeof ft.did === 'string') mentioned.add(ft.did);
    }
  }
  for (const did of mentioned) add(did, 'mention', null);
  return out;
}

/* ------------------------------------------------------------------ */
/* What one account did toward another                                  */
/* ------------------------------------------------------------------ */

/**
 * Where the 30 days start: local midnight 29 days before today, so each of
 * the 30 day-buckets is a calendar day and the last one is today. Counting
 * back 30 × 24 hours from now instead puts every bucket's edge at whatever
 * time it is, and an act late on the 13th lands in the bucket labelled the
 * 12th. Across a daylight-saving change a bucket's edge is an hour off
 * midnight, which is as close as fixed-length days get.
 */
export function windowStartAt(now: number, days = WINDOW_DAYS): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d.getTime();
}

/** Everything `from` did toward `to` in the window, counted. */
export type Flow = {
  total: number;
  kinds: KindCounts;
  /** The most recent act, in ms, or null when there was none. */
  last: number | null;
  /** Acts per day, oldest day first. */
  daily: number[];
  /** Days with at least one act. */
  activeDays: number;
};

export function flowOf(
  acts: readonly Act[],
  from: string,
  to: string,
  { t0, days = WINDOW_DAYS }: { t0: number; days?: number },
): Flow {
  const daily = new Array<number>(days).fill(0);
  const kinds: KindCounts = {};
  let total = 0;
  let last: number | null = null;
  for (const a of acts) {
    if (a.from !== from || a.to !== to || !Number.isFinite(a.at)) continue;
    const i = Math.floor((a.at - t0) / DAY_MS);
    if (i < 0 || i >= days) continue;
    daily[i] += 1;
    total += 1;
    kinds[a.kind] = (kinds[a.kind] ?? 0) + 1;
    if (last == null || a.at > last) last = a.at;
  }
  return { total, kinds, last, daily, activeDays: daily.filter((n) => n > 0).length };
}

/** The acts between two accounts, either way, newest first. */
export function actsBetween(acts: readonly Act[], a: string, b: string): Act[] {
  return acts
    .filter((x) => (x.from === a && x.to === b) || (x.from === b && x.to === a))
    .sort((x, y) => y.at - x.at);
}

/* ------------------------------------------------------------------ */
/* Follows                                                              */
/* ------------------------------------------------------------------ */

/** A follow record: its URI, and when it was made, read from its record key. */
export type FollowEdge = { uri: string; at: number | null };

export function followEdge(uri: string | undefined | null): FollowEdge | null {
  if (!uri) return null;
  return { uri, at: tidToMs(uri.split('/').pop() ?? '') };
}

/** Whether each of a pair follows the other. `ab` is a's follow of b. */
export type PairFollows = { ab: FollowEdge | null; ba: FollowEdge | null };

/**
 * The accounts both follow, in `a`'s order (newest of a's follows first),
 * leaving out the two of them.
 */
export function sharedFollows(a: string, aFollows: readonly string[], b: string, bFollows: readonly string[]): string[] {
  const theirs = new Set(bFollows);
  return aFollows.filter((d) => d !== a && d !== b && theirs.has(d));
}

/**
 * Steps between two accounts in the follow graph, following either way:
 * 1 when either follows the other; 2 when some account is followed by both,
 * or (where it is known, for the signed-in visitor) some account the one
 * follows follows the other; otherwise null.
 *
 * Null means "not within what was read", not "far apart". Followers are
 * never listed (a popular account's run to the hundreds of thousands), so an
 * account that follows both of them, which would also make two steps, is
 * not seen, and nothing past two steps is looked for.
 */
export type Degree = 1 | 2 | null;

export function degreeOf({
  follows,
  shared,
  bridges = 0,
}: {
  follows: PairFollows | null | undefined;
  shared: number;
  bridges?: number;
}): Degree {
  if (follows?.ab || follows?.ba) return 1;
  if (shared > 0 || bridges > 0) return 2;
  return null;
}

/* ------------------------------------------------------------------ */
/* Pairs                                                                */
/* ------------------------------------------------------------------ */

export const pairKey = (a: string, b: string) => `${a} ${b}`;

/** Every pair from a list, each once, in the list's order. */
export function pairsOf<T>(items: readonly T[]): [T, T][] {
  const out: [T, T][] = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) out.push([items[i], items[j]]);
  return out;
}

/** How the acts between a pair lean: both ways, one way, or none. */
export type Lean = 'both' | 'ab' | 'ba' | 'none';

export function leanOf(ab: Pick<Flow, 'total'>, ba: Pick<Flow, 'total'>): Lean {
  if (ab.total > 0 && ba.total > 0) return 'both';
  if (ab.total > 0) return 'ab';
  if (ba.total > 0) return 'ba';
  return 'none';
}

const KIND_WORDS: Record<EngagementKind, [string, string]> = {
  like: ['like', 'likes'],
  repost: ['repost', 'reposts'],
  reply: ['reply', 'replies'],
  quote: ['quote', 'quotes'],
  mention: ['mention', 'mentions'],
};

/** "1 reply", "3 replies": a count of one kind, for a sentence. */
export function kindCount(n: number, kind: EngagementKind): string {
  return `${n.toLocaleString('en-US')} ${KIND_WORDS[kind][n === 1 ? 0 : 1]}`;
}

/** A flow's kinds as a phrase, the most first: "4 likes, 1 reply". Empty for none. */
export function kindsPhrase(kinds: KindCounts): string {
  return kindsInOrder(kinds)
    .map(([k, n]) => kindCount(n, k))
    .join(', ');
}

/** Kinds with a count, the most first, for a sentence or a row of chips. */
export function kindsInOrder(kinds: KindCounts): [EngagementKind, number][] {
  return ENGAGEMENT_KINDS.filter((k) => (kinds[k] ?? 0) > 0)
    .map((k) => [k, kinds[k]!] as [EngagementKind, number])
    .sort((x, y) => y[1] - x[1]);
}

/* ------------------------------------------------------------------ */
/* The map                                                              */
/* ------------------------------------------------------------------ */

/**
 * Where each account sits on the map: two side by side, more around a
 * circle starting at the top, so the first account (the visitor, when they
 * are in the set) is always in the same place. An odd number around a
 * circle is taller above its centre than below (a triangle's point is up,
 * its base not as far down), so the shape is moved to sit in the middle.
 */
export function ringLayout(n: number, width: number, height: number, inset: number): { x: number; y: number }[] {
  const cx = width / 2;
  const cy = height / 2;
  if (n <= 0) return [];
  if (n === 1) return [{ x: cx, y: cy }];
  if (n === 2) return [
    { x: inset, y: cy },
    { x: width - inset, y: cy },
  ];
  const r = Math.min(width, height) / 2 - inset;
  const at = Array.from({ length: n }, (_, i) => {
    const t = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return { x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) };
  });
  const ys = at.map((p) => p.y);
  const shift = cy - (Math.min(...ys) + Math.max(...ys)) / 2;
  return at.map((p) => ({ x: p.x, y: p.y + shift }));
}

/**
 * A line's width for a count, on a square-root scale against the largest
 * count drawn, so one busy pair doesn't reduce every other line to a hair.
 */
export function strokeFor(n: number, max: number, { min = 1.5, maxWidth = 9 } = {}): number {
  if (n <= 0 || max <= 0) return 0;
  return min + (maxWidth - min) * Math.sqrt(Math.min(1, n / max));
}
