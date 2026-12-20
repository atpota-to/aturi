/**
 * Shared pieces of the graph analysis scripts (see README.md here): reading
 * arguments and the cache, polite public reads, a seeded random source, the
 * text handling the word lists use, and the statistics every comparison
 * rests on.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** `--name value` pairs and bare flags after the script's name. */
export function args(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) out._.push(a);
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
    else out[a.slice(2)] = true;
  }
  return out;
}

/**
 * Where a sample's gathered data lives: one folder per sample, outside git
 * (the default, .graph-cache/, is ignored). It holds post text and every
 * account's likes and follows, none of which belongs in the repository.
 */
export function cacheDir(opts, sampleId) {
  return resolve(opts.cache ?? join(ROOT, '.graph-cache'), sampleId);
}

export function readJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

/** Writes through a temporary file, so a stopped run never leaves half a file. */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(value));
  renameSync(`${path}.tmp`, path);
}

/** One account's file of one kind (feed, likes, follows). */
export const accountPath = (dir, kind, did) => join(dir, kind, `${did.replaceAll(':', '_')}.json`);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const APPVIEW = 'https://public.api.bsky.app/xrpc/';

/**
 * At most `perSecond` requests across every caller. The AppView documents
 * 3,000 requests per five minutes for a signed-out client; 8 a second stays
 * under it with room for retries.
 */
export function pacer(perSecond) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + 1000 / perSecond;
    if (at > now) await sleep(at - now);
  };
}
const appviewTurn = pacer(8);

/**
 * A JSON GET that waits out a 429 (until the server's ratelimit-reset), backs
 * off on a 5xx or a dropped connection, and otherwise reports the status.
 */
export async function getJson(url, tries = 6) {
  if (url.startsWith(APPVIEW)) await appviewTurn();
  let delay = 2000;
  for (let t = 0; t < tries; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(40_000), headers: { accept: 'application/json' } });
      if ((res.status === 429 || res.status >= 500) && t < tries - 1) {
        const reset = Number(res.headers.get('ratelimit-reset')) * 1000;
        await sleep(reset > Date.now() ? Math.min(reset - Date.now() + 500, 120_000) : delay);
        delay *= 2;
        continue;
      }
      if (!res.ok) return { status: res.status, body: await res.json().catch(() => null) };
      return { status: 200, body: await res.json() };
    } catch (e) {
      if (t === tries - 1) return { status: 0, body: { error: String(e?.cause?.code ?? e?.message ?? e) } };
      await sleep(delay);
      delay *= 2;
    }
  }
  return { status: 0, body: { error: 'gave up' } };
}

/** Runs `fn` over `items`, `n` at a time. */
export async function pool(items, n, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

/** mulberry32, seeded from a string, so a sample drawn twice is the same sample. */
export function seeded(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(list, rand) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const didOf = (uri) => (typeof uri === 'string' && uri.startsWith('at://') ? uri.split('/')[2] : null);
export const time = (s) => {
  const t = Date.parse(s ?? '');
  return Number.isNaN(t) ? null : t;
};

/* ── Text ── */

export const URL_RE = /https?:\/\/\S+|\bwww\.\S+/gi;
export const MENTION_RE = /@[\w.-]+/g;
/** A bare link (bsky.app/profile/…) or a dotted name, which would otherwise split into words. */
const BARE_RE = /\b[\w-]+(?:\.[\w-]+)+(?:\/\S*)?/g;
const WORD_RE = /[a-z][a-z0-9'-]+/g;

/** Words too common to tell groups apart, on top of the usual English function words. */
const STOP = new Set(
  `a an the and or but of to in on for with at by from as is are was were be been being it its this that these those
i me my mine we us our ours you your yours he him his she her hers they them their theirs im i'm it's its' not no nor so if then than
too very just also all any some can will would could should do does did doing done have has had having about into over out up down
more most other such only own same few what which who whom whose when where why how here there s t don't dont 'll 're 've 'd get got
getting like one two lot lots really much many even still yet now well way thing things make makes made going go goes went gonna
gotta want wants know think thought see say said says new good bad time day days people person something someone anything anyone
everything everyone nothing back first last next year years week today tonight yeah yes ok okay lol oh hey thanks thank pretty sure
actually maybe probably though although because since while until after before again ever never always every each both either
neither another around through during without within against among between upon via per i've i'll i'd you're you've you'll you'd
he's she's they're they've we're we've that's there's here's what's who's let's can't won't isn't aren't wasn't weren't doesn't
didn't haven't hasn't hadn't wouldn't couldn't shouldn't amp gt lt rt need needs feel feels felt look looks looking right left
take takes took come comes came give gives gave put use used using try trying tried mean means meant kind sort bit little big
long great best better least less able whole part also`.split(/\s+/),
);

export function tokens(text) {
  const plain = text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(URL_RE, ' ').replace(MENTION_RE, ' ').replace(BARE_RE, ' ');
  return (plain.match(WORD_RE) ?? []).map((t) => t.replace(/^['-]+|['-]+$/g, ''));
}

/** Words (no stopwords, three letters or more) and two-word phrases of such words. */
export function terms(text) {
  const words = tokens(text).map((t) => (t.length > 2 && !STOP.has(t) ? t : null));
  const out = new Set(words.filter(Boolean));
  for (let i = 0; i + 1 < words.length; i++) if (words[i] && words[i + 1]) out.add(`${words[i]} ${words[i + 1]}`);
  return out;
}

/** A link's host, without www. and the like, with a few aliases folded together. */
export function domain(u) {
  if (!u) return null;
  let host;
  try {
    host = new URL(u.includes('://') ? u : `https://${u}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const pre of ['www.', 'm.', 'mobile.', 'old.', 'amp.']) if (host.startsWith(pre)) host = host.slice(pre.length);
  return { 'youtu.be': 'youtube.com', 'twitter.com': 'x.com', 'redd.it': 'reddit.com' }[host] ?? (host || null);
}

/* ── Statistics ── */

export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export function median(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Two-proportion z for two lists of booleans. */
export function shareZ(a, b) {
  if (!a.length || !b.length) return 0;
  const x = a.filter(Boolean).length;
  const y = b.filter(Boolean).length;
  const p = (x + y) / (a.length + b.length);
  const se = Math.sqrt(p * (1 - p) * (1 / a.length + 1 / b.length));
  return se ? (x / a.length - y / b.length) / se : 0;
}

/** Mann–Whitney U as a z score (normal approximation, ties given their average rank). */
export function mannWhitneyZ(a, b) {
  const n1 = a.length;
  const n2 = b.length;
  if (!n1 || !n2) return 0;
  const all = [...a.map((v) => [v, 0]), ...b.map((v) => [v, 1])].sort((p, q) => p[0] - q[0]);
  let r1 = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j + 1 < all.length && all[j + 1][0] === all[i][0]) j++;
    const rank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (all[k][1] === 0) r1 += rank;
    i = j + 1;
  }
  const u = r1 - (n1 * (n1 + 1)) / 2;
  const sd = Math.sqrt((n1 * n2 * (n1 + n2 + 1)) / 12);
  return sd ? (u - (n1 * n2) / 2) / sd : 0;
}

/**
 * Log-odds ratio with an informative Dirichlet prior (Monroe, Colaresi &
 * Quinn 2008), as a z score, on counts of accounts: how much more often a
 * group's accounts use something than the comparison's do, shrunk towards
 * the overall rate so that rare things do not top the list on luck.
 */
export function logOdds(mine, rest, nMine, nRest, { prior = 50, minTotal = 8 } = {}) {
  const N = nMine + nRest;
  const out = [];
  for (const t of new Set([...mine.keys(), ...rest.keys()])) {
    const y1 = mine.get(t) ?? 0;
    const y2 = rest.get(t) ?? 0;
    if (y1 + y2 < minTotal) continue;
    const a = (prior * (y1 + y2)) / N;
    const d = Math.log((y1 + a) / (nMine + prior - y1 - a)) - Math.log((y2 + a) / (nRest + prior - y2 - a));
    out.push({ z: d / Math.sqrt(1 / (y1 + a) + 1 / (y2 + a)), key: t, mine: y1, rest: y2 });
  }
  return out.sort((p, q) => q.z - p.z);
}

/** A 95% interval for a mean, by resampling (seeded, so a rerun prints the same interval). */
export function bootstrap(xs, reps = 2000, seed = 'bootstrap') {
  const rand = seeded(seed);
  const ms = [];
  for (let r = 0; r < reps; r++) {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)];
    ms.push(s / xs.length);
  }
  ms.sort((a, b) => a - b);
  return [ms[Math.floor(0.025 * reps)], ms[Math.floor(0.975 * reps)]];
}
