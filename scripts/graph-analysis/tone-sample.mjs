#!/usr/bin/env node
/**
 * Draws posts for the blind tone and topic ratings, or more of them: each
 * account gets up to `--per-account` rated posts in all (half top-level, half
 * replies to others where it has both), from the posts gather.mjs read.
 *
 *   node scripts/graph-analysis/tone-sample.mjs public/samples/graph/simcluster.json [--per-account 20] [--batch-size 600] [--check 300]
 *
 * Posts already drawn are kept and never drawn again, so a second run tops
 * the sample up rather than replacing it. A post needs at least 20
 * characters once links and mentions are taken out. New posts get opaque ids,
 * are shuffled across accounts and written as batches for raters
 * (tone/batches/round-N/batch_K.jsonl) with a check file of posts for a
 * second rater; the key that ties an id to its account (tone/key.json) stays
 * in the cache and is never shown to a rater. How to rate is
 * tone-rubric.md.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { args, accountPath, cacheDir, MENTION_RE, readJson, seeded, shuffled, URL_RE, writeJson } from './lib.mjs';

const opts = args();
const samplePath = opts._[0];
if (!samplePath) {
  console.error('usage: node scripts/graph-analysis/tone-sample.mjs public/samples/graph/<id>.json [--per-account 20] [--batch-size 600] [--check 300]');
  process.exit(1);
}
const sample = JSON.parse(readFileSync(samplePath, 'utf8'));
const dir = cacheDir(opts, sample.id);
const perAccount = Number(opts['per-account'] ?? 20);
const batchSize = Number(opts['batch-size'] ?? 600);
const checkSize = Number(opts.check ?? 300);

const keyPath = join(dir, 'tone', 'key.json');
const key = readJson(keyPath, {});
const round = Math.max(0, ...Object.values(key).map((k) => k.round ?? 1)) + 1;
let nextId = Math.max(-1, ...Object.keys(key).map((id) => Number(id.slice(1)))) + 1;

/** A reply to someone else, a reply to oneself (a thread), a quote, or a plain post. */
const kindOf = (p, did) => (p.parent === did ? 'thread' : p.parent ? 'reply' : p.quote ? 'quote' : 'post');
const longEnough = (text) => text.replace(URL_RE, '').replace(MENTION_RE, '').trim().length >= 20;

const drawn = new Set(Object.values(key).map((k) => k.uri));
const have = new Map();
for (const k of Object.values(key)) {
  const h = have.get(k.did) ?? { top: 0, reply: 0 };
  h[k.kind === 'reply' ? 'reply' : 'top']++;
  have.set(k.did, h);
}

const rows = [];
for (const { did } of sample.nodes) {
  const path = accountPath(dir, 'feed', did);
  if (!existsSync(path)) continue;
  const feed = JSON.parse(readFileSync(path, 'utf8'));
  if (feed.error != null) continue;
  const rand = seeded(`${did} round ${round}`);
  const ok = feed.items.filter((p) => p.k === 'post' && !drawn.has(p.uri) && longEnough(p.text));
  const tops = shuffled(ok.filter((p) => kindOf(p, did) !== 'reply'), rand);
  const replies = shuffled(ok.filter((p) => kindOf(p, did) === 'reply'), rand);
  const h = have.get(did) ?? { top: 0, reply: 0 };
  const room = Math.max(0, perAccount - h.top - h.reply);
  const half = perAccount / 2;
  const pick = [...tops.splice(0, Math.max(0, Math.min(room, Math.ceil(half - h.top)))), ...replies.splice(0, Math.max(0, Math.floor(half - h.reply)))].slice(0, room);
  pick.push(...shuffled([...tops, ...replies], rand).slice(0, room - pick.length));
  for (const p of pick) {
    rows.push({ did, uri: p.uri, kind: kindOf(p, did), media: Boolean(p.img || p.video), text: p.text.replace(URL_RE, '[link]').trim() });
  }
}

const order = shuffled(rows, seeded(`${sample.id} round ${round}`));
for (const r of order) {
  r.id = `p${String(nextId++).padStart(5, '0')}`;
  key[r.id] = { did: r.did, uri: r.uri, kind: r.kind, round };
}

const out = join(dir, 'tone', 'batches', `round-${round}`);
mkdirSync(out, { recursive: true });
const line = (r) => JSON.stringify({ id: r.id, kind: r.kind, media: r.media, text: r.text });
const batches = Math.max(1, Math.ceil(order.length / batchSize));
const size = Math.ceil(order.length / batches);
for (let b = 0; b < batches; b++) {
  writeFileSync(join(out, `batch_${b + 1}.jsonl`), `${order.slice(b * size, (b + 1) * size).map(line).join('\n')}\n`);
}
const check = shuffled(order, seeded(`${sample.id} round ${round} check`)).slice(0, checkSize);
writeFileSync(join(out, 'check.jsonl'), `${check.map(line).join('\n')}\n`);
writeJson(keyPath, key);

console.log(`round ${round}: ${order.length} posts from ${new Set(order.map((r) => r.did)).size} accounts, ${batches} batches of about ${size}, ${check.length} to check`);
console.log(`key now holds ${Object.keys(key).length} posts; batches in ${out}`);
