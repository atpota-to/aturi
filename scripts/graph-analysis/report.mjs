#!/usr/bin/env node
/**
 * Writes the long-form analysis of a graph sample's communities as Markdown
 * into its cache folder (report.md; it quotes outside accounts and words, so
 * it stays out of git with the data it comes from).
 *
 *   node --experimental-strip-types scripts/graph-analysis/report.mjs \
 *     public/samples/graph/simcluster.json [--cache DIR] [--view full] [--depth 2]
 *
 * First the view's own communities, each against the rest of the view:
 * accounts and profiles, activity, what they post, who they reply to,
 * repost and like, reach, time zones and languages, tone and topics, and
 * the outside accounts, apps, link domains, hashtags and words that set each
 * apart. Then every finer community of 12 or more accounts against the rest
 * of the one it sits in, listing only what stands out (|z| ≥ 3). Last, how
 * well the two tone raters agree, and how much of the data was read.
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountFeatures, FLAGS, groupsOf, loadSample, TOPICS, toneByAccount, toneRatings } from './accounts.mjs';
import {
  ACTIVITY,
  appName,
  compare,
  distinct,
  flagsOf,
  kappa,
  keepShares,
  MEASURES,
  MIN_RATED,
  NAMED,
  outsideProfiles,
  standouts,
  toneOf,
  topicsOf,
} from './compare.mjs';
import { accountPath, args, cacheDir, mean, readJson } from './lib.mjs';

const opts = args();
const samplePath = opts._[0];
if (!samplePath) {
  console.error('usage: report.mjs <sample.json> [--cache DIR] [--view full] [--depth 2]');
  process.exit(1);
}
const sample = loadSample(samplePath);
const DIR = cacheDir(opts, sample.id);
const VIEW = opts.view ?? sample.views.at(-1).id;
const DEPTH = Number(opts.depth ?? 2);
const meta = readJson(join(DIR, 'meta.json'));

const F = accountFeatures(DIR, sample);
const ratings = toneRatings(DIR);
const tone = toneByAccount(ratings);
const inSample = new Set(sample.nodes.map((n) => n.did));
const outside = (d) => !inSample.has(d);
const { groups, dids } = groupsOf(sample, VIEW, DEPTH);
const top = groups.filter((g) => g.level === 0);
const finer = groups.filter((g) => g.level > 0 && !g.whole && g.members.length >= 12 && g.rest.length >= 8);

const lines = [];
const w = (s = '') => lines.push(s);
const pct = (v) => `${Math.round(100 * v)}%`;
const sgn = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}`;
const mark = (z) => (z >= 3 ? ' ▲' : z <= -3 ? ' ▼' : '');
const fmt = (unit, v) =>
  unit === 'share' ? pct(v) : unit === 'days' ? `${Math.round(v).toLocaleString('en')} days` : unit === 'rate' ? v.toFixed(1) : Math.round(v).toLocaleString('en');
const head = (title = '') => {
  w(`| ${title} | ${top.map((g) => `${g.label} (${g.members.length})`).join(' | ')} |`);
  w(`|---|${top.map(() => '---|').join('')}`);
};
const row = (label, cells) => w(`| ${label} | ${cells.join(' | ')} |`);

// Names for every outside account a list below might mention.
const followLists = new Map();
for (const g of [...top, ...finer]) {
  const fine = g.level > 0;
  followLists.set(g, distinct(F, g.members, g.rest, 'follow_set', { minTotal: fine ? 8 : 15, zmin: fine ? 3 : 4, n: fine ? 8 : 25, keep: outside }));
}
const overall = new Map();
for (const d of dids) for (const t of F.get(d).follow_set ?? []) if (outside(t)) overall.set(t, (overall.get(t) ?? 0) + 1);
const mostFollowed = [...overall].sort((a, b) => b[1] - a[1]).slice(0, 12);
const names = await outsideProfiles(DIR, [...[...followLists.values()].flatMap((l) => l.rows.map((r) => r.key)), ...mostFollowed.map(([d]) => d)]);
const who = (d) => {
  const p = names[d];
  if (!p?.handle) return '(no profile now)';
  if (p.followers < NAMED) return `(an account with ${p.followers} followers)`;
  return `${p.handle} (${p.followers >= 1000 ? `${Math.round(p.followers / 1000)}k` : p.followers})`;
};

w(`# ${sample.title}: what sets its communities apart`);
w();
w(
  `View: ${VIEW} (${dids.length} accounts). Data read ${meta.gathered.slice(0, 10)}, covering the ${meta.days} days before. Each community is compared with the rest of the view. Figures are per account: a median, or the mean of each account's share, so heavy posters count once. ▲▼ mark |z| ≥ 3 (Mann–Whitney for numbers, two-proportion for shares).`,
);

/* ── Top level ── */

const tableOf = (title, specs) => {
  w();
  w(`## ${title}`);
  w();
  head();
  for (const spec of specs) {
    row(
      spec.label,
      top.map((g) => {
        const c = compare(F, g.members, g.rest, spec);
        return c ? `${fmt(spec.unit, c.mine)}${mark(c.z)}` : '–';
      }),
    );
  }
};
const byKey = (...keys) => MEASURES.filter((m) => keys.includes(m.key));
tableOf('Accounts and profiles', byKey('age_days', 'followers', 'follows', 'ratio', 'custom_domain', 'independent', 'apps', 'feedgen', 'germ', 'pronouns', 'chat'));
tableOf(`Activity over the ${meta.days} days`, ACTIVITY);
tableOf('What they post', byKey('mix_original', 'mix_reply_other', 'mix_thread', 'mix_quote', 'mix_repost', 'link_share', 'image_share', 'alt_share', 'tag_share', 'question_share', 'length'));
tableOf('Reach', byKey('likes_per_top', 'zero_like_share', 'follow_in_sample'));
tableOf('Time zones (from the quietest six hours) and language', byKey('region', 'lang_top'));

w();
w('## Who they reply to, repost and like');
w();
w('Mean share of each account’s replies to others, reposts and likes that go to its own community; in brackets, the share of the rest of the view’s that go to this community.');
w();
head();
const keeps = new Map(top.map((g) => [g, keepShares(F, g.members, g.rest, inSample)]));
for (const what of ['replies', 'reposts', 'likes']) {
  row(
    what,
    top.map((g) => {
      const k = keeps.get(g).find((x) => x.what === what);
      return k ? `${pct(k.own)} (${pct(k.fromRest)})` : '–';
    }),
  );
}
row(
  'likes outside the sample',
  top.map((g) => {
    const k = keeps.get(g).find((x) => x.what === 'likes');
    return k ? pct(k.outside) : '–';
  }),
);

w();
w('## Tone and topics');
w();
w(
  `From ${ratings.first.size.toLocaleString('en')} posts rated blind by a language model (tone-rubric.md), accounts with ${MIN_RATED} or more rated posts. Each account's posts are averaged first. Warmth is towards the people addressed, valence the overall mood, both −2 to +2; 95% bootstrap intervals over accounts.`,
);
w();
head();
const tones = new Map(top.map((g) => [g, toneOf(tone, g.members, g.rest, `${VIEW} ${g.label}`)]));
row('accounts rated', top.map((g) => String(tones.get(g)?.accounts ?? 0)));
for (const [label, key] of [
  ['warmth', 'warmth'],
  ['valence', 'valence'],
]) {
  row(
    label,
    top.map((g) => {
      const s = tones.get(g)?.[key];
      return s ? `${sgn(s.mine)}${mark(s.z)} <sub>${sgn(s.lo)} to ${sgn(s.hi)}</sub>` : '–';
    }),
  );
}
const flags = new Map(top.map((g) => [g, flagsOf(tone, g.members, g.rest)]));
for (const label of Object.values(FLAGS)) {
  row(
    `flag: ${label}`,
    top.map((g) => {
      const f = flags.get(g).find((x) => x.flag === label);
      return f ? `${pct(f.mine)}${mark(f.z)}` : '–';
    }),
  );
}
const topics = new Map(top.map((g) => [g, topicsOf(tone, g.members, g.rest)]));
for (const t of TOPICS) {
  row(
    `topic: ${t}`,
    top.map((g) => {
      const x = topics.get(g).find((y) => y.topic === t);
      return x ? `${pct(x.mine)}${mark(x.z)}` : '–';
    }),
  );
}

// Does a gap in warmth survive taking topic out? Post-level warmth by topic, reweighted to one topic mix.
const groupOf = new Map();
for (const g of top) for (const d of g.members) groupOf.set(d, g.label);
const byTopic = new Map();
const mix = new Map();
for (const [id, r] of ratings.first) {
  const g = groupOf.get(ratings.key[id].did);
  if (!g) continue;
  mix.set(r.t, (mix.get(r.t) ?? 0) + 1);
  const k = `${r.t} ${g}`;
  if (!byTopic.has(k)) byTopic.set(k, []);
  byTopic.get(k).push(r);
}
w();
w('Post-level warmth by topic (topics with 40 or more rated posts in every community), and every community reweighted to the same topic mix:');
w();
head('topic');
for (const t of TOPICS) {
  if (!top.every((g) => (byTopic.get(`${t} ${g.label}`)?.length ?? 0) >= 40)) continue;
  row(t, top.map((g) => sgn(mean(byTopic.get(`${t} ${g.label}`).map((r) => r.w)))));
}
row(
  '**same mix**',
  top.map((g) => {
    let num = 0;
    let den = 0;
    for (const [t, n] of mix) {
      const rs = byTopic.get(`${t} ${g.label}`);
      if (!rs?.length) continue;
      num += n * mean(rs.map((r) => r.w));
      den += n;
    }
    return den ? sgn(num / den) : '–';
  }),
);

w();
w('## Outside accounts each community follows far more than the rest');
w();
w(`Log-odds z of 4 or more, followed by 15 or more accounts here; the group's share against the rest's. Accounts under ${NAMED} followers are not named.`);
w();
for (const g of top) {
  const l = followLists.get(g);
  w(`- **${g.label}:** ${l.rows.map((r) => `${who(r.key)} ${pct(r.mine / l.nMine)} vs ${pct(r.rest / l.nRest)}`).join(', ') || 'none clear'}`);
}
w();
w(`Followed by the most accounts across the view: ${mostFollowed.map(([d, n]) => `${who(d)} ${pct(n / dids.length)}`).join(', ')}`);

w();
w('## Apps, link domains, hashtags and words');
w();
w(
  'Apps: atproto namespaces where an account holds more than a profile record. Domains, hashtags and words: from a seeded sample of 100 posts per account, counted where an account uses one in two or more of them (words only from posts in English or with no language). Log-odds z of 3 or more; accounts in the group, then in the rest.',
);
for (const [key, label, minTotal, n] of [
  ['ns_used', 'Apps', 8, 10],
  ['domains', 'Link domains', 6, 15],
  ['hashtags', 'Hashtags', 5, 15],
  ['terms', 'Words and phrases', 10, 30],
]) {
  w();
  w(`### ${label}`);
  w();
  for (const g of top) {
    const l = distinct(F, g.members, g.rest, key, { minTotal, n });
    const name = key === 'ns_used' ? appName : (x) => x;
    w(`- **${g.label}:** ${l.rows.map((r) => `${name(r.key)} ${r.mine}/${r.rest}`).join(', ') || 'none clear'}`);
  }
}

/* ── Finer communities ── */

w();
w('## Finer communities, each against the rest of the one it sits in');
w();
w('Only what stands out: measures and tone with |z| ≥ 3, outside follows with log-odds z ≥ 3, words and domains likewise. With 12 to 70 accounts a side, only large gaps show.');
for (const g of finer) {
  w();
  w(`### ${g.label} (${g.members.length}, against ${g.rest.length} in the rest of ${g.parent})`);
  w();
  const so = standouts(F, g.members, g.rest, { specs: [...ACTIVITY, ...MEASURES] });
  w(`- Measures: ${so.map((s) => `${s.z > 0 ? '▲' : '▼'} ${s.label} ${fmt(s.unit, s.mine)} vs ${fmt(s.unit, s.rest)}`).join('; ') || 'nothing at |z| ≥ 3'}`);
  const t = toneOf(tone, g.members, g.rest, `${VIEW} ${g.label}`);
  const toneBits = [];
  if (t) for (const [k, s] of Object.entries({ warmth: t.warmth, valence: t.valence })) if (Math.abs(s.z) >= 3) toneBits.push(`${s.z > 0 ? '▲' : '▼'} ${k} ${sgn(s.mine)} vs ${sgn(s.rest)}`);
  for (const x of [...topicsOf(tone, g.members, g.rest), ...flagsOf(tone, g.members, g.rest)]) {
    if (Math.abs(x.z) >= 3) toneBits.push(`${x.z > 0 ? '▲' : '▼'} ${x.topic ? `topic ${x.topic}` : x.flag} ${pct(x.mine)} vs ${pct(x.rest)}`);
  }
  w(`- Tone and topics: ${toneBits.join('; ') || 'nothing at |z| ≥ 3'}${t ? ` (warmth ${sgn(t.warmth.mine)}, ${t.accounts} accounts rated)` : ''}`);
  const l = followLists.get(g);
  w(`- Follows: ${l.rows.map((r) => `${who(r.key)} ${pct(r.mine / l.nMine)} vs ${pct(r.rest / l.nRest)}`).join(', ') || 'nothing clear'}`);
  for (const [key, label, minTotal, n] of [
    ['terms', 'Words', 6, 15],
    ['domains', 'Domains', 4, 8],
    ['ns_used', 'Apps', 5, 6],
  ]) {
    const d = distinct(F, g.members, g.rest, key, { minTotal, n });
    const name = key === 'ns_used' ? appName : (x) => x;
    w(`- ${label}: ${d.rows.map((r) => `${name(r.key)} ${r.mine}/${r.rest}`).join(', ') || 'nothing clear'}`);
  }
}

/* ── Agreement and coverage ── */

w();
w('## Agreement between the two tone raters');
w();
const both = [...ratings.second.keys()].filter((id) => ratings.first.has(id));
w(`${both.length} posts rated by both (the second rater is a different model, rating blind, in a different order).`);
if (both.length) {
  const A = both.map((id) => ratings.first.get(id));
  const B = both.map((id) => ratings.second.get(id));
  const same = (f) => pct(mean(A.map((a, i) => Number(a[f] === B[i][f]))));
  w();
  w('| | exact | within one | κ |');
  w('|---|---|---|---|');
  for (const [f, label] of [
    ['w', 'warmth'],
    ['v', 'valence'],
  ]) {
    const near = pct(mean(A.map((a, i) => Number(Math.abs(a[f] - B[i][f]) <= 1))));
    w(`| ${label} | ${same(f)} | ${near} | ${kappa(A.map((a) => a[f]), B.map((b) => b[f]), [-2, -1, 0, 1, 2], true).toFixed(2)} (weighted) |`);
  }
  for (const [f, label] of Object.entries(FLAGS)) w(`| ${label} | ${same(f)} | | ${kappa(A.map((a) => a[f]), B.map((b) => b[f]), [0, 1]).toFixed(2)} |`);
  w(`| topic | ${same('t')} | | ${kappa(A.map((a) => a.t), B.map((b) => b.t), TOPICS).toFixed(2)} |`);
  w();
  w(
    `Mean warmth on the overlap, first rater / second: ${top
      .map((g) => {
        const ids = both.filter((id) => groupOf.get(ratings.key[id].did) === g.label);
        return `**${g.label}** ${sgn(mean(ids.map((id) => ratings.first.get(id).w)))} / ${sgn(mean(ids.map((id) => ratings.second.get(id).w)))}`;
      })
      .join('; ')}`,
  );
}

w();
w('## Coverage');
w();
const files = (kind) => dids.map((d) => readJson(accountPath(DIR, kind, d), null));
const feeds = files('feed');
const likes = files('likes');
const follows = files('follows');
w(`- Feeds: ${feeds.filter((f) => f && f.error == null).length} of ${dids.length}; ${feeds.filter((f) => f?.capped).length} reached the 2,500-item cap (their rates use the span they cover).`);
w(`- Likes: ${likes.filter((l) => l?.rows).length} of ${dids.length}; ${likes.filter((l) => l?.capped).length} reached the 2,000-like cap.`);
w(`- Follows: ${follows.filter((f) => f && !f.error).length} of ${dids.length} (${follows.filter((f) => f?.source === 'appview').length} from the AppView where the PDS did not answer).`);
w(`- Tone: ${ratings.first.size.toLocaleString('en')} posts rated from ${tone.size} accounts; ${ratings.bad} rating lines unusable.`);

const out = join(DIR, 'report.md');
writeFileSync(out, `${lines.join('\n')}\n`);
console.error(`report → ${out}`);
