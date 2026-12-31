/**
 * What the reports know about each account, worked out from the cache that
 * gather.mjs fills (see README.md here), and the communities they are
 * compared by.
 *
 * The communities come from the explorer's own code: the view is built by
 * buildView and split by communityLevels, both imported from src/lib, so a
 * group named A2 here is the A2 the map shows at the "finer" level. Node
 * strips the TypeScript types on import (Node 22.6 or later; the README's
 * commands pass the flag that versions before 22.18 need).
 *
 * Measures that depend on a group (how many of an account's replies stay in
 * its own group) are not worked out here: an account keeps the accounts it
 * replied to, reposted, liked and follows, and each comparison counts them
 * against whichever group it is about.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildView, parseGraph } from '../../src/lib/networkGraph.ts';
import { communityLevels } from '../../src/lib/networkCommunities.ts';
import { accountPath, domain, mean, median, readJson, seeded, shuffled, terms, time } from './lib.mjs';

export function loadSample(path) {
  return parseGraph(readJson(path));
}

/**
 * A view's communities at the file's level and `depth` finer ones, with the
 * DID at each of the view's positions. Level 0 is the file's own.
 */
export function communities(sample, viewId, depth = 1) {
  const view = buildView(sample, viewId);
  const levels = communityLevels(view, depth);
  return { view, levels, dids: view.ids.map((i) => sample.nodes[i].did) };
}

/**
 * Every group of a view down to `depth`, as member DIDs, with what it is
 * compared with (`rest`): the rest of the view for the file's own groups,
 * the rest of the parent for finer ones. A finer group that is its parent
 * carried over whole (`whole`) has nothing to be compared with.
 */
export function groupsOf(sample, viewId, depth = 1) {
  const { levels, dids } = communities(sample, viewId, depth);
  const out = [];
  levels.forEach((level, at) => {
    level.clusters.forEach((label, c) => {
      const members = dids.filter((_, i) => level.cluster[i] === c);
      const parent = at ? levels[at - 1].clusters[level.parent[c]] : null;
      out.push({ view: viewId, level: at, label, members, parent, whole: level.whole[c] });
    });
  });
  for (const g of out) {
    g.rest = g.parent
      ? out.find((p) => p.level === g.level - 1 && p.label === g.parent).members.filter((d) => !g.members.includes(d))
      : dids.filter((d) => !g.members.includes(d));
  }
  return { groups: out, dids };
}

/* ── Per-account measures ── */

const DAY = 86_400_000;
const BLUESKY_NS = new Set(['app.bsky', 'chat.bsky']);
export const APP_NAMES = {
  'sh.tangled': 'Tangled',
  'pub.leaflet': 'Leaflet',
  'com.whtwnd': 'WhiteWind',
  'fyi.unravel': 'Frontpage',
  'events.smokesignal': 'Smoke Signal',
  'fm.teal': 'teal.fm',
  'social.grain': 'Grain',
  'my.skylights': 'Skylights',
  'blue.linkat': 'Linkat',
  'buzz.bookhive': 'Bookhive',
  'social.popfeed': 'Popfeed',
  'app.rocksky': 'Rocksky',
  'place.stream': 'Streamplace',
  'com.germnetwork': 'Germ',
  'xyz.statusphere': 'Statusphere',
  'community.lexicon': 'Lexicon Community',
  'blue.flashes': 'Flashes',
};
const namespace = (nsid) => nsid.split('.').slice(0, 2).join('.');

/** Days a list of items covers: back to the cutoff, or to the oldest item where a cap stopped the read. */
function span(stamps, gathered, cutoff, capped) {
  if (capped && stamps.length) return Math.max(1, (gathered - Math.min(...stamps)) / DAY);
  return (gathered - cutoff) / DAY;
}

/** A rough UTC offset: the middle of the six quietest hours taken as about 4am local. */
function quietOffset(hours) {
  let best = 0;
  let least = Infinity;
  for (let h = 0; h < 24; h++) {
    let s = 0;
    for (let k = 0; k < 6; k++) s += hours[(h + k) % 24];
    if (s < least) [best, least] = [h, s];
  }
  const off = (4 - ((best + 3) % 24) + 24) % 24;
  return off > 13 ? off - 24 : off;
}
const region = (off) => (off >= -10 && off <= -3 ? 'Americas' : off >= -2 && off <= 4 ? 'Europe, Africa' : 'Asia, Oceania');

function firstPronoun(s) {
  const head = (s ?? '').toLowerCase().trim().split(/[/,\s]/)[0];
  if (!head) return null;
  return { he: 'he', she: 'she', they: 'they', it: 'it/neo' }[head] ?? 'other';
}

/** Posts drawn for the word, domain and hashtag lists: the same number from everyone, so volume does not win. */
const WORD_SAMPLE = 100;

/**
 * Each account's measures, by DID. `meta.gathered` (meta.json) is when the
 * data was read: ages and 90-day rates count back from it.
 */
export function accountFeatures(dir, sample) {
  const meta = readJson(join(dir, 'meta.json'));
  const gathered = time(meta.gathered);
  const profiles = readJson(join(dir, 'profiles.json'), {});
  const plc = readJson(join(dir, 'plc.json'), {});
  const repos = readJson(join(dir, 'repos.json'), {});
  const hostFacet = sample.facets[0];
  const originFacet = sample.facets.find((f) => f.key === 'origin') ?? sample.facets[2];
  const inSample = new Set(sample.nodes.map((n) => n.did));
  const out = new Map();

  for (const node of sample.nodes) {
    const { did } = node;
    const a = { did };
    const p = profiles[did];
    const ok = p && !p._missing;
    const created = time(plc[did]?.created) ?? (ok ? time(p.createdAt) : null);
    if (created) {
      a.created = created;
      a.age_days = Math.floor((gathered - created) / DAY);
    }
    if (ok) {
      a.followers = p.followersCount ?? 0;
      a.follows = p.followsCount ?? 0;
      a.posts = p.postsCount ?? 0;
      a.ratio = a.followers / Math.max(1, a.follows);
      a.custom_domain = p.handle !== 'handle.invalid' && !p.handle.endsWith('.bsky.social');
      a.avatar = Boolean(p.avatar);
      a.has_bio = Boolean((p.description ?? '').trim());
      a.pronouns = firstPronoun(p.pronouns) ?? 'none';
      const assoc = p.associated ?? {};
      a.feedgen = (assoc.feedgens ?? 0) > 0;
      a.starterpack = (assoc.starterPacks ?? 0) > 0;
      a.chat = assoc.chat?.allowIncoming ?? 'unset';
      a.germ = 'germ' in assoc;
      a.bot = (p.labels ?? []).some((l) => l.val === 'bot');
    }
    const rep = repos[did];
    if (rep?.collections) {
      a.ns = new Set(rep.collections.map(namespace).filter((ns) => !BLUESKY_NS.has(ns)));
      a.apps = a.ns.size;
      // Used: the account holds more than a profile record there.
      a.ns_used = new Set(
        rep.collections
          .filter((c) => !/(^|\.)(actor\.)?profile$/.test(c.split('.').slice(2).join('.')))
          .map(namespace)
          .filter((ns) => !BLUESKY_NS.has(ns)),
      );
    }
    a.independent = !hostFacet.values[node.f[0]].muted;
    a.origin = originFacet.values[node.f[sample.facets.indexOf(originFacet)]].label;

    Object.assign(a, feedMeasures(dir, did, created));
    Object.assign(a, likeMeasures(dir, did, created, a.items_per_day));
    const fo = readJson(accountPath(dir, 'follows', did), null);
    if (fo?.subjects && !fo.error) {
      a.follow_set = new Set(fo.subjects.filter((s) => s && s !== did));
      if (a.follow_set.size) a.follow_in_sample = [...a.follow_set].filter((s) => inSample.has(s)).length / a.follow_set.size;
    }
    out.set(did, a);
  }
  return out;
}

function feedMeasures(dir, did, created) {
  const fd = readJson(accountPath(dir, 'feed', did), null);
  if (!fd || fd.error != null) return {};
  const a = {};
  const gathered = time(fd.gathered);
  const cutoff = Math.max(time(fd.cutoff), created ?? 0);
  const items = fd.items;
  const stamps = items.map((x) => time(x.at)).filter((t) => t != null);
  const days = span(stamps, gathered, cutoff, fd.capped);
  const posts = items.filter((x) => x.k === 'post');
  const reposts = items.filter((x) => x.k === 'repost');
  a.items_per_day = items.length / days;
  a.posts_per_day = posts.length / days;
  a.reposts_per_day = reposts.length / days;

  const replies = posts.filter((p) => p.parent);
  a.reply_to = replies.map((p) => p.parent).filter((d) => d && d !== did);
  a.repost_of = reposts.map((r) => r.of).filter((d) => d && d !== did);
  const n = items.length;
  if (n >= 20) {
    const selfReplies = replies.filter((p) => p.parent === did).length;
    a.mix_original = posts.filter((p) => !p.parent && !p.quote).length / n;
    a.mix_reply_other = (replies.length - selfReplies) / n;
    a.mix_thread = selfReplies / n;
    a.mix_quote = posts.filter((p) => !p.parent && p.quote).length / n;
    a.mix_repost = reposts.length / n;
  }
  if (posts.length >= 20) {
    const P = posts.length;
    const share = (test) => posts.filter(test).length / P;
    a.link_share = share((p) => p.ext || p.links?.length);
    a.image_share = share((p) => p.img);
    a.video_share = share((p) => p.video);
    const imgs = posts.reduce((s, p) => s + (p.img ?? 0), 0);
    if (imgs >= 5) a.alt_share = posts.reduce((s, p) => s + (p.img ? (p.alt ?? 0) : 0), 0) / imgs;
    a.tag_share = share((p) => p.tags?.length);
    a.question_share = share((p) => p.text.includes('?'));
    a.length = median(posts.map((p) => p.text.length));
    const langs = new Map();
    for (const p of posts) {
      const l = (p.langs?.[0] ?? '?').split('-')[0].toLowerCase();
      langs.set(l, (langs.get(l) ?? 0) + 1);
    }
    a.lang_top = [...langs].sort((x, y) => y[1] - x[1])[0][0];
    a.non_english = 1 - ((langs.get('en') ?? 0) + (langs.get('?') ?? 0)) / P;
    const tops = posts.filter((p) => !p.parent);
    if (tops.length >= 5) {
      a.likes_per_top = median(tops.map((p) => p.likes));
      a.replies_per_top = median(tops.map((p) => p.replies));
      a.zero_like_share = tops.filter((p) => p.likes === 0).length / tops.length;
    }
    const drawn = shuffled(posts, seeded(did)).slice(0, WORD_SAMPLE);
    a.sampled = drawn.length;
    a.domains = atLeastTwice(drawn.map((p) => new Set([p.ext, ...(p.links ?? [])].map(domain).filter(Boolean))));
    a.hashtags = atLeastTwice(drawn.map((p) => new Set((p.tags ?? []).map((t) => t.toLowerCase()))));
    const english = drawn.filter((p) => !p.langs?.length || p.langs[0].toLowerCase().startsWith('en'));
    a.terms = atLeastTwice(english.map((p) => terms(p.text)));
  }
  if (stamps.length >= 60) {
    const hours = Array(24).fill(0);
    for (const t of stamps) hours[new Date(t).getUTCHours()]++;
    a.hours = hours.map((h) => h / stamps.length);
    a.utc_offset = quietOffset(hours);
    a.region = region(a.utc_offset);
  }
  return a;
}

/** What turns up in two or more of an account's sampled posts. */
function atLeastTwice(sets) {
  const count = new Map();
  for (const s of sets) for (const t of s) count.set(t, (count.get(t) ?? 0) + 1);
  return new Set([...count].filter(([, c]) => c >= 2).map(([t]) => t));
}

function likeMeasures(dir, did, created, itemsPerDay) {
  const lk = readJson(accountPath(dir, 'likes', did), null);
  if (!lk?.rows) return {};
  const gathered = time(lk.gathered);
  const cutoff = Math.max(gathered - 90 * DAY, created ?? 0);
  const rows = lk.rows.filter((r) => time(r.at) != null && time(r.at) >= cutoff);
  const a = { likes_per_day: rows.length / span(rows.map((r) => time(r.at)), gathered, cutoff, lk.capped) };
  if (itemsPerDay > 0) a.likes_per_item = a.likes_per_day / itemsPerDay;
  a.like_of = rows.map((r) => r.of).filter((d) => d && d !== did);
  return a;
}

/**
 * Where a list of accounts (replied to, reposted, liked, followed) points:
 * the share inside `members`, inside the sample but not `members`, and
 * outside the sample. Null below `min` entries.
 */
export function where(targets, members, sampleDids, min = 10) {
  if (!targets || targets.length < min) return null;
  let own = 0;
  let here = 0;
  for (const t of targets) {
    if (members.has(t)) own++;
    else if (sampleDids.has(t)) here++;
  }
  const n = targets.length;
  return { own: own / n, other: here / n, outside: (n - own - here) / n };
}

/* ── Tone ── */

export const FLAGS = { h: 'humour', c: 'conflict', s: 'support', i: 'information', q: 'question', p: 'personal' };
export const TOPICS = ['ai', 'tech', 'atproto', 'platform', 'politics', 'science', 'games', 'arts', 'media', 'life', 'chat', 'other'];
const SCALE = [-2, -1, 0, 1, 2];

function readRatings(paths, key) {
  const got = new Map();
  let bad = 0;
  for (const path of paths) {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        bad++;
        continue;
      }
      const ok =
        key[r.id] && SCALE.includes(r.w) && SCALE.includes(r.v) && Object.keys(FLAGS).every((f) => r[f] === 0 || r[f] === 1) && TOPICS.includes(r.t);
      if (ok) got.set(r.id, r);
      else bad++;
    }
  }
  return { got, bad };
}

/**
 * The tone ratings in the cache (tone/ratings/*.jsonl), checked against the
 * key: the first rater's in every file not ending in check.jsonl, the second
 * rater's in those that do.
 */
export function toneRatings(dir) {
  const key = readJson(join(dir, 'tone', 'key.json'), {});
  const folder = join(dir, 'tone', 'ratings');
  let files = [];
  try {
    files = readdirSync(folder).filter((f) => f.endsWith('.jsonl')).sort();
  } catch {
    // No ratings yet.
  }
  const first = readRatings(files.filter((f) => !f.endsWith('check.jsonl')).map((f) => join(folder, f)), key);
  const second = readRatings(files.filter((f) => f.endsWith('check.jsonl')).map((f) => join(folder, f)), key);
  return { key, first: first.got, second: second.got, bad: first.bad + second.bad };
}

/** Each account's tone: its rated posts averaged first, so every account counts once in a group. */
export function toneByAccount({ key, first }) {
  const byDid = new Map();
  for (const [id, r] of first) {
    const k = key[id];
    if (!byDid.has(k.did)) byDid.set(k.did, []);
    byDid.get(k.did).push({ r, kind: k.kind });
  }
  const out = new Map();
  for (const [did, rs] of byDid) {
    const avg = (f) => mean(rs.map(({ r }) => f(r)));
    const a = { n: rs.length, w: avg((r) => r.w), v: avg((r) => r.v), warm: avg((r) => r.w > 0), cool: avg((r) => r.w < 0) };
    a.pos = avg((r) => r.v > 0);
    a.neg = avg((r) => r.v < 0);
    for (const f of Object.keys(FLAGS)) a[f] = avg((r) => r[f]);
    for (const t of TOPICS) a[`t_${t}`] = avg((r) => r.t === t);
    const tops = rs.filter((x) => x.kind !== 'reply');
    const replies = rs.filter((x) => x.kind === 'reply');
    if (tops.length) a.w_top = mean(tops.map(({ r }) => r.w));
    if (replies.length) a.w_reply = mean(replies.map(({ r }) => r.w));
    out.set(did, a);
  }
  return out;
}
