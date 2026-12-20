/**
 * Short portraits of a graph sample's communities, for the explorer's side
 * panel: how active a community is, how much of its talk stays inside it,
 * what it posts about and in what tone, which accounts outside the sample
 * it follows more than the rest do, and what else sets it apart. Pure: no
 * fetch, no clock, no DOM.
 *
 * A portrait is worked out offline, by scripts/graph-analysis/portraits.mjs,
 * from data that never enters the repository: each account's recent posts,
 * likes and follows, and model ratings of a sample of its posts (the
 * README there says how). What ships is group-level only, one file beside
 * the sample (`<id>-portraits.json`), loaded when a community is picked.
 *
 * Every figure is a comparison: the file's own communities against the
 * rest of the view, a finer community against the rest of the one it sits
 * in. `z` is how far apart the two are in standard errors (a Mann–Whitney
 * test on account values, or a two-proportion test on shares); the panel
 * marks |z| ≥ 3 and leaves the rest unmarked.
 *
 * A portrait belongs to one exact set of accounts. The explorer finds its
 * communities itself (networkCommunities.ts), so a portrait is looked up by
 * `groupKey`, made from the view and the members' DIDs: if a change to the
 * sample or to the splitting moves even one account, the key no longer
 * matches and the panel shows no portrait rather than a stale one.
 */

/** One measure, the community's value against the comparison's. */
export type PortraitFigure = {
  label: string;
  mine: number;
  rest: number;
  z: number;
  /** How to print it: a count, a rate (one decimal), a share (0 to 1), or days. */
  unit: 'count' | 'rate' | 'share' | 'days';
};

/** Of the replies, reposts or likes the community's accounts give: the share given inside it, and the comparison's share given to it. */
export type PortraitKeep = { what: string; own: number; fromRest: number };

export type PortraitTopic = { topic: string; mine: number; rest: number; z: number };

/** A mean of account means on the −2 to +2 scale, with a 95% interval over the community's accounts. */
export type PortraitScale = { mine: number; lo: number; hi: number; rest: number; z: number };

/** An account outside the sample: named only with 500 or more followers, otherwise just counted. */
export type PortraitFollow = { handle: string | null; followers: number; mine: number; rest: number };

export type Portrait = {
  label: string;
  level: number;
  size: number;
  /** What it is compared with, in words ("the rest of the sample", "the rest of A") and in accounts. */
  versus: string;
  versusSize: number;
  activity: PortraitFigure[];
  keep: PortraitKeep[];
  topics: PortraitTopic[];
  tone: { accounts: number; posts: number; warmth: PortraitScale; valence: PortraitScale } | null;
  follows: PortraitFollow[];
  words: string[];
  domains: string[];
  apps: { name: string; mine: number; rest: number }[];
  /** Other measures with |z| ≥ 3, largest first. */
  standouts: PortraitFigure[];
};

export type PortraitFile = {
  sample: string;
  /** When the data was read, and how many days of posts and likes it covers. */
  gathered: string;
  days: number;
  /** The fewest accounts a community needs for a portrait. */
  min: number;
  /** About the method, for the panel's footnote: [heading, text]. */
  notes: [string, string][];
  portraits: Record<string, Portrait>;
};

/**
 * The key a portrait is filed under: the view, how many accounts, and a
 * hash (32-bit FNV-1a) of their DIDs in sorted order, so the order the
 * members come in does not matter.
 */
export function groupKey(viewId: string, dids: readonly string[]): string {
  const text = [...dids].sort().join('\n');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${viewId}:${dids.length}:${(h >>> 0).toString(16).padStart(8, '0')}`;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isList = (v: unknown, each: (x: unknown) => boolean) => Array.isArray(v) && v.every(each);

const figure = (f: unknown) =>
  isObject(f) && typeof f.label === 'string' && isNumber(f.mine) && isNumber(f.rest) && isNumber(f.z) && ['count', 'rate', 'share', 'days'].includes(f.unit as string);
const scale = (s: unknown) => isObject(s) && [s.mine, s.lo, s.hi, s.rest, s.z].every(isNumber);

function isPortrait(p: unknown): p is Portrait {
  if (!isObject(p)) return false;
  const { tone } = p;
  return (
    typeof p.label === 'string' &&
    isNumber(p.level) &&
    isNumber(p.size) &&
    typeof p.versus === 'string' &&
    isNumber(p.versusSize) &&
    isList(p.activity, figure) &&
    isList(p.standouts, figure) &&
    isList(p.keep, (k) => isObject(k) && typeof k.what === 'string' && isNumber(k.own) && isNumber(k.fromRest)) &&
    isList(p.topics, (t) => isObject(t) && typeof t.topic === 'string' && isNumber(t.mine) && isNumber(t.rest) && isNumber(t.z)) &&
    (tone === null || (isObject(tone) && isNumber(tone.accounts) && isNumber(tone.posts) && scale(tone.warmth) && scale(tone.valence))) &&
    isList(p.follows, (f) => isObject(f) && (f.handle === null || typeof f.handle === 'string') && isNumber(f.followers) && isNumber(f.mine) && isNumber(f.rest)) &&
    isList(p.words, (w) => typeof w === 'string') &&
    isList(p.domains, (d) => typeof d === 'string') &&
    isList(p.apps, (a) => isObject(a) && typeof a.name === 'string' && isNumber(a.mine) && isNumber(a.rest))
  );
}

/**
 * A portraits file, checked; null if it is not one. Portraits that do not
 * check out are dropped one by one, so one bad entry costs only itself.
 */
export function parsePortraits(raw: unknown): PortraitFile | null {
  if (!isObject(raw) || typeof raw.sample !== 'string' || typeof raw.gathered !== 'string' || !isNumber(raw.days) || !isObject(raw.portraits)) {
    return null;
  }
  const notes = isList(raw.notes, (n) => Array.isArray(n) && n.length === 2 && n.every((s) => typeof s === 'string')) ? (raw.notes as [string, string][]) : [];
  const portraits: Record<string, Portrait> = {};
  for (const [key, p] of Object.entries(raw.portraits)) if (isPortrait(p)) portraits[key] = p;
  const min = isNumber(raw.min) ? raw.min : 12;
  return { sample: raw.sample, gathered: raw.gathered, days: raw.days, min, notes, portraits };
}

/** The portrait of a community, given its members' DIDs, or null where there is none for exactly those accounts. */
export function portraitOf(file: PortraitFile | null, viewId: string, dids: readonly string[]): Portrait | null {
  return file?.portraits[groupKey(viewId, dids)] ?? null;
}
