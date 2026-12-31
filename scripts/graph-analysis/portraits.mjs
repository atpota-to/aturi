#!/usr/bin/env node
/**
 * Writes the community portraits the explorer's side panel shows
 * (src/lib/networkPortraits.ts says what one holds), from the cache that
 * gather.mjs fills and the tone ratings in it.
 *
 *   node --experimental-strip-types scripts/graph-analysis/portraits.mjs \
 *     public/samples/graph/simcluster.json [--cache DIR] [--out FILE] [--depth 2] [--min 12]
 *
 * One portrait for each community of 12 or more accounts, in every view, on
 * the file's level and `--depth` finer ones, found by the explorer's own
 * code (accounts.mjs). The file's communities are compared with the rest of
 * the view, a finer one with the rest of the community it sits in.
 *
 * What it writes is group-level only: shares, medians and z scores; the
 * words, link domains and outside accounts a group uses far more than its
 * comparison does, each used by several of its accounts; never a post, an
 * account in the sample, or an outside account with fewer than 500
 * followers by name. The default output sits beside the sample, as
 * `<id>-portraits.json`, and is committed.
 */

import { join } from 'node:path';
import { groupKey } from '../../src/lib/networkPortraits.ts';
import { accountFeatures, groupsOf, loadSample, toneByAccount, toneRatings } from './accounts.mjs';
import {
  ACTIVITY,
  appName,
  compare,
  distinct,
  keepShares,
  NAMED,
  outsideProfiles,
  standouts,
  toneOf,
  topicsOf,
} from './compare.mjs';
import { args, cacheDir, mean, readJson, ROOT, writeJson } from './lib.mjs';

const opts = args();
const samplePath = opts._[0];
if (!samplePath) {
  console.error('usage: portraits.mjs <sample.json> [--cache DIR] [--out FILE] [--depth 2] [--min 12]');
  process.exit(1);
}
const sample = loadSample(samplePath);
const DIR = cacheDir(opts, sample.id);
const OUT = opts.out ?? join(ROOT, 'public', 'samples', 'graph', `${sample.id}-portraits.json`);
const DEPTH = Number(opts.depth ?? 2);
const MIN = Number(opts.min ?? 12);
const meta = readJson(join(DIR, 'meta.json'));

const F = accountFeatures(DIR, sample);
const ratings = toneRatings(DIR);
const tone = toneByAccount(ratings);
const inSample = new Set(sample.nodes.map((n) => n.did));
const outside = (d) => !inSample.has(d);

/* Short numbers: the panel prints at most three figures. */
const r = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const figure = ({ label, unit }, c) => ({ label, mine: r(c.mine), rest: r(c.rest), z: r(c.z, 1), unit });

function portrait(g, view) {
  const fine = g.level > 0;
  const { members: mine, rest } = g;
  const activity = ACTIVITY.map((spec) => [spec, compare(F, mine, rest, spec)])
    .filter(([, c]) => c)
    .map(([spec, c]) => figure(spec, c));
  const keep = keepShares(F, mine, rest, inSample).map((k) => ({ what: k.what, own: r(k.own), fromRest: r(k.fromRest) }));

  // The topics a group posts about most, and any it posts about far more than its comparison.
  const all = topicsOf(tone, mine, rest);
  const shown = new Set([...all].sort((a, b) => b.mine - a.mine).slice(0, 5).map((t) => t.topic));
  for (const t of all) if (t.z >= 3) shown.add(t.topic);
  const topics = all
    .filter((t) => shown.has(t.topic))
    .sort((a, b) => b.mine - a.mine)
    .map((t) => ({ topic: t.topic, mine: r(t.mine), rest: r(t.rest), z: r(t.z, 1) }));

  const t = toneOf(tone, mine, rest, `${view} ${g.label}`);
  const scale = (s) => ({ mine: r(s.mine, 2), lo: r(s.lo, 2), hi: r(s.hi, 2), rest: r(s.rest, 2), z: r(s.z, 1) });

  const follows = distinct(F, mine, rest, 'follow_set', { minTotal: fine ? 8 : 15, zmin: fine ? 3 : 4, n: 8, keep: outside });
  const words = distinct(F, mine, rest, 'terms', { minTotal: fine ? 6 : 10, n: 10 });
  const domains = distinct(F, mine, rest, 'domains', { minTotal: fine ? 4 : 6, n: 6 });
  const apps = distinct(F, mine, rest, 'ns_used', { minTotal: fine ? 5 : 8, n: 4 });
  return {
    label: g.label,
    level: g.level,
    size: mine.length,
    versus: fine ? `the rest of ${g.parent}` : 'the rest of the map',
    versusSize: rest.length,
    activity,
    keep,
    topics,
    tone: t && { accounts: t.accounts, posts: t.posts, warmth: scale(t.warmth), valence: scale(t.valence) },
    follows: follows.rows.map((x) => ({ did: x.key, mine: r(x.mine / follows.nMine), rest: r(x.rest / follows.nRest) })),
    words: words.rows.map((x) => x.key),
    domains: domains.rows.map((x) => x.key),
    apps: apps.rows.map((x) => ({ name: appName(x.key), mine: r(x.mine / apps.nMine), rest: r(x.rest / apps.nRest) })),
    standouts: standouts(F, mine, rest)
      .slice(0, 5)
      .map((s) => figure(s, s)),
  };
}

const portraits = {};
for (const view of sample.views) {
  const { groups } = groupsOf(sample, view.id, DEPTH);
  for (const g of groups) {
    if (g.members.length < MIN || g.whole || g.rest.length < 8) continue;
    portraits[groupKey(view.id, g.members)] = portrait(g, view.id);
  }
}

// Outside accounts by name only with NAMED followers or more; an account gone from Bluesky is left out.
const names = await outsideProfiles(DIR, Object.values(portraits).flatMap((p) => p.follows.map((f) => f.did)));
for (const p of Object.values(portraits)) {
  p.follows = p.follows
    .filter((f) => names[f.did]?.handle)
    .slice(0, 5)
    .map(({ did, ...f }) => ({ handle: names[did].followers >= NAMED ? names[did].handle : null, followers: names[did].followers, ...f }));
}

/* What the panel's footnote says about the method, with this run's own numbers. */
const both = [...ratings.second.keys()].filter((id) => ratings.first.has(id));
const within = mean(both.map((id) => Number(Math.abs(ratings.first.get(id).w - ratings.second.get(id).w) <= 1)));
const perAccount = [...tone.values()].map((a) => a.n).sort((a, b) => a - b);
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const notes = [
  [
    'Data',
    `Each account's posts and reposts from the ${meta.days} days to ${day(meta.gathered)}, its likes over the same days, and everyone it follows, read from public endpoints. Only group figures are published here.`,
  ],
  [
    'Tone and topics',
    `A language model rated up to 20 posts per account (a median of ${perAccount[perAccount.length >> 1]}), half of them replies to others where there were enough, without being told whose they were or which community they came from: warmth towards the people addressed and overall mood, each from −2 to +2, and one topic per post. A second model rated ${both.length} of the same posts and gave the same warmth, or one step off, for ${Math.round(100 * within)}% of them. Small gaps in tone are within the noise.`,
  ],
  [
    'Comparisons',
    'Each figure is the typical account (a median, or the mean of each account’s share), so heavy posters count once. ▲ and ▼ mark a gap of at least three standard errors. Outside accounts with fewer than 500 followers are not named.',
  ],
];

const day0 = new Date(meta.gathered).toISOString().slice(0, 10);
writeJson(OUT, { sample: sample.id, gathered: day0, days: meta.days, min: MIN, notes, portraits });
console.error(`${Object.keys(portraits).length} portraits → ${OUT}`);
