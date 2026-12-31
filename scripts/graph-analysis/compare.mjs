/**
 * Comparing one group of accounts with another, for report.mjs and
 * portraits.mjs. Every comparison counts accounts, never posts: an account
 * that posts ten times as much still counts once, so a group's figure is
 * what its accounts typically do, not what its loudest accounts do.
 *
 * Numbers (posts a day, followers) are compared with a Mann–Whitney test,
 * yes-or-no measures (own-domain handle) with a two-proportion test, and
 * sets (who an account follows, the words it uses) with log-odds and an
 * informative prior (lib.mjs). Each gives a z score; the reports mark
 * |z| ≥ 3. With dozens of measures and groups, a few |z| near 2 are
 * expected by chance alone, which is why the bar is 3.
 */

import { join } from 'node:path';
import { APP_NAMES, FLAGS, TOPICS, where } from './accounts.mjs';
import { APPVIEW, bootstrap, getJson, logOdds, mannWhitneyZ, mean, median, readJson, shareZ, writeJson } from './lib.mjs';

/**
 * The per-account measures compared. kind: `median` or `mean` of account
 * values, or `share` of accounts for which `test` holds. unit: how a
 * portrait prints the value.
 */
export const ACTIVITY = [
  { key: 'posts_per_day', label: 'Posts a day', kind: 'median', unit: 'rate' },
  { key: 'reposts_per_day', label: 'Reposts a day', kind: 'median', unit: 'rate' },
  { key: 'likes_per_day', label: 'Likes a day', kind: 'median', unit: 'count' },
  { key: 'likes_per_item', label: 'Likes for each post or repost', kind: 'median', unit: 'rate' },
];

export const MEASURES = [
  { key: 'age_days', label: 'Account age', kind: 'median', unit: 'days' },
  { key: 'followers', label: 'Followers', kind: 'median', unit: 'count' },
  { key: 'follows', label: 'Follows', kind: 'median', unit: 'count' },
  { key: 'ratio', label: 'Followers for each follow', kind: 'median', unit: 'rate' },
  { key: 'custom_domain', label: 'Handle on their own domain', kind: 'share', test: Boolean, unit: 'share' },
  { key: 'independent', label: 'On an independent host', kind: 'share', test: Boolean, unit: 'share' },
  { key: 'apps', label: 'atproto apps beyond Bluesky in their repo', kind: 'median', unit: 'count' },
  { key: 'feedgen', label: 'Made a feed', kind: 'share', test: Boolean, unit: 'share' },
  { key: 'germ', label: 'Germ messaging set up', kind: 'share', test: Boolean, unit: 'share' },
  { key: 'pronouns', label: 'Pronouns set', kind: 'share', test: (v) => v !== 'none', unit: 'share' },
  { key: 'chat', label: 'DMs open to everyone', kind: 'share', test: (v) => v === 'all', unit: 'share' },
  { key: 'mix_original', label: 'Original posts, of what they post', kind: 'mean', unit: 'share' },
  { key: 'mix_reply_other', label: 'Replies to others, of what they post', kind: 'mean', unit: 'share' },
  { key: 'mix_thread', label: 'Replies to themselves, of what they post', kind: 'mean', unit: 'share' },
  { key: 'mix_quote', label: 'Quote posts, of what they post', kind: 'mean', unit: 'share' },
  { key: 'mix_repost', label: 'Reposts, of what they post', kind: 'mean', unit: 'share' },
  { key: 'link_share', label: 'Posts with a link', kind: 'mean', unit: 'share' },
  { key: 'image_share', label: 'Posts with images', kind: 'mean', unit: 'share' },
  { key: 'alt_share', label: 'Images with alt text', kind: 'mean', unit: 'share' },
  { key: 'tag_share', label: 'Posts with a hashtag', kind: 'mean', unit: 'share' },
  { key: 'question_share', label: 'Posts with a question mark', kind: 'mean', unit: 'share' },
  { key: 'length', label: 'Post length, characters', kind: 'median', unit: 'count' },
  { key: 'likes_per_top', label: 'Likes on a top-level post', kind: 'median', unit: 'count' },
  { key: 'zero_like_share', label: 'Top-level posts with no likes', kind: 'mean', unit: 'share' },
  { key: 'follow_in_sample', label: 'Follows inside the sample', kind: 'median', unit: 'share' },
  { key: 'region', label: 'Posting hours fit the Americas', kind: 'share', test: (v) => v === 'Americas', unit: 'share' },
  { key: 'region', label: 'Posting hours fit Europe or Africa', kind: 'share', test: (v) => v === 'Europe, Africa', unit: 'share' },
  { key: 'region', label: 'Posting hours fit Asia or Oceania', kind: 'share', test: (v) => v === 'Asia, Oceania', unit: 'share' },
  { key: 'lang_top', label: 'Post mostly in a language other than English', kind: 'share', test: (v) => v !== 'en' && v !== '?', unit: 'share' },
];

const valuesOf = (F, dids, key) => dids.map((d) => F.get(d)?.[key]).filter((v) => v != null);

/** One measure for a group and its comparison: each side's value, the z between them, and how many accounts had it. */
export function compare(F, mine, rest, spec) {
  const a = valuesOf(F, mine, spec.key);
  const b = valuesOf(F, rest, spec.key);
  if (!a.length || !b.length) return null;
  if (spec.kind === 'share') {
    const x = a.map((v) => Boolean(spec.test(v)));
    const y = b.map((v) => Boolean(spec.test(v)));
    return { mine: mean(x.map(Number)), rest: mean(y.map(Number)), z: shareZ(x, y), n: a.length };
  }
  const agg = spec.kind === 'median' ? median : mean;
  return { mine: agg(a), rest: agg(b), z: mannWhitneyZ(a, b), n: a.length };
}

/** The measures where a group stands out (|z| at or past `bar`), largest first. Each side needs 8 accounts with the measure. */
export function standouts(F, mine, rest, { bar = 3, specs = MEASURES } = {}) {
  const out = [];
  for (const spec of specs) {
    const c = compare(F, mine, rest, spec);
    if (!c || c.n < 8 || valuesOf(F, rest, spec.key).length < 8 || Math.abs(c.z) < bar) continue;
    out.push({ ...spec, ...c });
  }
  return out.sort((p, q) => Math.abs(q.z) - Math.abs(p.z));
}

/**
 * What a group's accounts have far more often than the comparison's: the
 * entries of a set-valued measure (follow_set, terms, domains, hashtags,
 * ns_used) by log-odds z, each with the count of accounts on either side.
 */
export function distinct(F, mine, rest, key, { minTotal = 8, zmin = 3, n = 15, keep = () => true } = {}) {
  const count = (dids) => {
    const m = new Map();
    let k = 0;
    for (const d of dids) {
      const s = F.get(d)?.[key];
      if (!s) continue;
      k++;
      for (const t of s) if (keep(t)) m.set(t, (m.get(t) ?? 0) + 1);
    }
    return [m, k];
  };
  const [cm, n1] = count(mine);
  const [cr, n2] = count(rest);
  return {
    rows: logOdds(cm, cr, n1, n2, { minTotal })
      .filter((r) => r.z >= zmin)
      .slice(0, n),
    nMine: n1,
    nRest: n2,
  };
}

/**
 * How much of a group's replies, reposts and likes stay inside it (mean of
 * its accounts' shares), and how much of the comparison's go to it. Shares
 * need 10 replies or reposts, or 20 likes, from an account to count it.
 */
export function keepShares(F, mine, rest, sampleDids) {
  const members = new Set(mine);
  const out = [];
  for (const [what, key, min] of [
    ['replies', 'reply_to', 10],
    ['reposts', 'repost_of', 10],
    ['likes', 'like_of', 20],
  ]) {
    const own = mine.map((d) => where(F.get(d)?.[key], members, sampleDids, min)).filter(Boolean);
    const theirs = rest.map((d) => where(F.get(d)?.[key], members, sampleDids, min)).filter(Boolean);
    if (own.length < 5 || theirs.length < 5) continue;
    out.push({ what, own: mean(own.map((w) => w.own)), fromRest: mean(theirs.map((w) => w.own)), outside: mean(own.map((w) => w.outside)) });
  }
  return out;
}

/* ── Tone and topics ── */

/** Accounts with at least this many rated posts count towards a group's tone. */
export const MIN_RATED = 10;

const toned = (tone, dids) => dids.map((d) => tone.get(d)).filter((t) => t && t.n >= MIN_RATED);

/** A mean of account means, its 95% interval, the comparison's mean and the z between them. */
export function scaleOf(tone, mine, rest, key, seed) {
  const a = toned(tone, mine).map((t) => t[key]).filter((v) => v != null);
  const b = toned(tone, rest).map((t) => t[key]).filter((v) => v != null);
  if (a.length < 8 || b.length < 8) return null;
  const [lo, hi] = bootstrap(a, 2000, seed);
  return { mine: mean(a), lo, hi, rest: mean(b), z: mannWhitneyZ(a, b), n: a.length };
}

/** Warmth and valence for a group, or null where fewer than 8 of its accounts have enough rated posts. */
export function toneOf(tone, mine, rest, seed) {
  const warmth = scaleOf(tone, mine, rest, 'w', `${seed} w`);
  const valence = scaleOf(tone, mine, rest, 'v', `${seed} v`);
  if (!warmth || !valence) return null;
  const accounts = toned(tone, mine);
  const scale = (s) => ({ mine: s.mine, lo: s.lo, hi: s.hi, rest: s.rest, z: s.z });
  return { accounts: accounts.length, posts: accounts.reduce((s, t) => s + t.n, 0), warmth: scale(warmth), valence: scale(valence) };
}

/** Each topic's mean share of an account's rated posts, the group against the comparison. */
export function topicsOf(tone, mine, rest) {
  const a = toned(tone, mine);
  const b = toned(tone, rest);
  if (a.length < 8 || b.length < 8) return [];
  return TOPICS.map((t) => {
    const x = a.map((v) => v[`t_${t}`]);
    const y = b.map((v) => v[`t_${t}`]);
    return { topic: t, mine: mean(x), rest: mean(y), z: mannWhitneyZ(x, y) };
  });
}

/** The flags (humour, conflict and so on) likewise. */
export function flagsOf(tone, mine, rest) {
  const a = toned(tone, mine);
  const b = toned(tone, rest);
  if (a.length < 8 || b.length < 8) return [];
  return Object.entries(FLAGS).map(([f, label]) => {
    const x = a.map((v) => v[f]);
    const y = b.map((v) => v[f]);
    return { flag: label, mine: mean(x), rest: mean(y), z: mannWhitneyZ(x, y) };
  });
}

/* ── Agreement between the two raters ── */

/** Cohen's kappa, with quadratic weights when `weighted` (for the ordered −2 to +2 scales). */
export function kappa(a, b, cats, weighted = false) {
  const n = a.length;
  if (!n) return NaN;
  const idx = new Map(cats.map((c, i) => [c, i]));
  const wt = (i, j) => (weighted ? (i - j) ** 2 : i === j ? 0 : 1);
  let obs = 0;
  for (let k = 0; k < n; k++) obs += wt(idx.get(a[k]), idx.get(b[k]));
  const pa = new Map();
  const pb = new Map();
  for (const x of a) pa.set(x, (pa.get(x) ?? 0) + 1);
  for (const x of b) pb.set(x, (pb.get(x) ?? 0) + 1);
  let exp = 0;
  cats.forEach((ci, i) => cats.forEach((cj, j) => (exp += (pa.get(ci) ?? 0) * (pb.get(cj) ?? 0) * wt(i, j))));
  return exp ? 1 - obs / n / (exp / (n * n)) : NaN;
}

/* ── Names for accounts outside the sample ── */

/**
 * Handles and follower counts for accounts outside the sample, from the
 * AppView, kept in the cache (outside-profiles.json) so a rerun asks only
 * for new ones. An account under `named` followers is never named in what
 * the scripts write: it may be a private person.
 */
export async function outsideProfiles(dir, dids) {
  const path = join(dir, 'outside-profiles.json');
  const got = readJson(path, {});
  const todo = [...new Set(dids)].filter((d) => !(d in got)).sort();
  for (let i = 0; i < todo.length; i += 25) {
    const batch = todo.slice(i, i + 25);
    const q = new URLSearchParams(batch.map((d) => ['actors', d]));
    const { status, body } = await getJson(`${APPVIEW}app.bsky.actor.getProfiles?${q}`);
    const byDid = new Map(status === 200 ? body.profiles.map((p) => [p.did, p]) : []);
    for (const d of batch) {
      const p = byDid.get(d);
      got[d] = p ? { handle: p.handle, name: p.displayName ?? '', followers: p.followersCount ?? 0 } : { handle: null };
    }
  }
  if (todo.length) writeJson(path, got);
  return got;
}

/** The fewest followers an outside account needs before the scripts name it. */
export const NAMED = 500;

export const appName = (ns) => APP_NAMES[ns] ?? ns;
