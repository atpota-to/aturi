#!/usr/bin/env node
/**
 * Adds the blocks layer to a graph file the social graph explorer reads
 * (public/samples/graph/<id>.json): every block one of its accounts has on
 * another, made directly or through a block list it subscribes to.
 *
 *   node scripts/gather-graph-blocks.mjs public/samples/graph/simcluster.json
 *
 * Two reads, both public and signed out:
 *
 *  1. Each account's own app.bsky.graph.block records, from its PDS
 *     (com.atproto.repo.listRecords). The record is the block, and says
 *     when it was made. Most of what comes back names accounts outside the
 *     graph (half a million records for the sample) and is dropped.
 *  2. The AppView's app.bsky.graph.getRelationships for every pair, 30
 *     accounts a request and each pair asked once: about N²/60 requests
 *     (5,058 for the sample's 537). It is the only place a block through a
 *     list shows, and it stands in for an account whose PDS does not answer.
 *
 * A direct block is one either read found. The whole run is about ten
 * minutes for the sample, paced under Bluesky's documented 3,000 requests
 * per five minutes.
 *
 * Writes the file's `blocks` (the format is `GraphBlockData` in
 * src/lib/networkGraph.ts) and its "Blocks" note, and leaves the rest as it
 * was. Which list a list block came through is not kept: a list's name is
 * its author's word for the people on it, and the map has no use for it.
 */

import { readFileSync, writeFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) {
  console.error('usage: node scripts/gather-graph-blocks.mjs public/samples/graph/<id>.json');
  process.exit(1);
}
const sample = JSON.parse(readFileSync(path, 'utf8'));
const dids = sample.nodes.map((n) => n.did);
const at = new Map(dids.map((did, i) => [did, i]));
const APPVIEW = 'https://public.api.bsky.app';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A JSON GET that waits out a 429 and retries a dropped connection. */
async function getJson(url, tries = 5) {
  for (let t = 0; t < tries; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(25_000), headers: { accept: 'application/json' } });
      if (res.status === 429) {
        const reset = Number(res.headers.get('ratelimit-reset')) * 1000;
        await sleep(reset > Date.now() ? Math.min(reset - Date.now() + 500, 300_000) : 5000 * (t + 1));
        continue;
      }
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return { body: await res.json() };
    } catch (e) {
      if (t === tries - 1) return { error: String(e?.cause?.code ?? e?.message ?? e) };
      await sleep(1500 * (t + 1));
    }
  }
  return { error: 'rate limited' };
}

async function pool(items, n, fn) {
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) await fn(items[next++]);
    }),
  );
}

/* ── 1. Each account's own block records ── */

async function pdsOf(did) {
  const url = did.startsWith('did:web:') ? `https://${decodeURIComponent(did.slice(8))}/.well-known/did.json` : `https://plc.directory/${did}`;
  const { body } = await getJson(url);
  return body?.service?.find((s) => String(s.id).endsWith('#atproto_pds'))?.serviceEndpoint?.replace(/\/$/, '') ?? null;
}

/** `when[a].get(b)`: the month `a`'s block on `b` was made, for every direct block read from a repo. */
const when = dids.map(() => new Map());
const unread = [];
let records = 0;
let done = 0;
await pool(dids, 10, async (did) => {
  const a = at.get(did);
  const pds = await pdsOf(did);
  let cursor;
  let failed = !pds;
  for (let page = 0; pds && page < 5000; page++) {
    const q = new URLSearchParams({ repo: did, collection: 'app.bsky.graph.block', limit: '100' });
    if (cursor) q.set('cursor', cursor);
    const { body, error } = await getJson(`${pds}/xrpc/com.atproto.repo.listRecords?${q}`);
    if (error) {
      failed = true;
      break;
    }
    for (const { value } of body.records ?? []) {
      records += 1;
      const b = at.get(value?.subject);
      if (b === undefined || b === a) continue;
      // Blocking someone twice leaves two records; the first is when it began.
      const month = /^\d{4}-\d{2}/.test(value.createdAt ?? '') ? value.createdAt.slice(0, 7) : '';
      const seen = when[a].get(b);
      if (seen === undefined || (month && (!seen || month < seen))) when[a].set(b, month);
    }
    cursor = body.cursor;
    if (!cursor || !body.records?.length) break;
  }
  if (failed) unread.push(a);
  if (++done % 50 === 0) console.log(`repos: ${done} of ${dids.length}`);
});
const fromRepos = when.reduce((sum, m) => sum + m.size, 0);
console.log(`repos: ${records} block records, ${fromRepos} of them between accounts here, ${unread.length} repos unread`);

/* ── 2. Every pair, from the AppView ── */

const jobs = [];
for (let i = 0; i < dids.length - 1; i++) for (let j = i + 1; j < dids.length; j += 30) jobs.push([i, dids.slice(j, j + 30)]);
const listed = dids.map(() => new Set());
let asked = 0;
let unanswered = 0;
let fromAppView = 0;
await pool(jobs, 6, async ([i, others]) => {
  const q = new URLSearchParams({ actor: dids[i] });
  for (const other of others) q.append('others', other);
  const { body, error } = await getJson(`${APPVIEW}/xrpc/app.bsky.graph.getRelationships?${q}`);
  if (error) unanswered += 1;
  for (const r of body?.relationships ?? []) {
    const j = at.get(r.did);
    if (j === undefined) continue;
    for (const [a, b, direct, byList] of [
      [i, j, r.blocking, r.blockingByList],
      [j, i, r.blockedBy, r.blockedByList],
    ]) {
      if (direct && !when[a].has(b)) {
        when[a].set(b, '');
        fromAppView += 1;
      }
      if (byList) listed[a].add(b);
    }
  }
  if (++asked % 500 === 0) console.log(`pairs: ${asked} of ${jobs.length} requests`);
  await sleep(450);
});
if (unanswered) {
  console.error(`${unanswered} of ${jobs.length} AppView requests went unanswered; nothing written. Run it again.`);
  process.exit(1);
}

/* ── Write ── */

const sorted = (list) => [...list].sort((a, b) => a - b);
const out = when.map((m) => sorted(m.keys()));
const lists = listed.map((set, a) => sorted([...set].filter((b) => !when[a].has(b))));
const direct = out.reduce((sum, l) => sum + l.length, 0);
const byList = lists.reduce((sum, l) => sum + l.length, 0);
const now = new Date().toISOString();
sample.blocks = {
  gathered: now.slice(0, 10),
  out,
  when: when.map((m, a) => out[a].map((b) => m.get(b))),
  lists,
};
const note = [
  'Blocks',
  `${records.toLocaleString('en-US')} app.bsky.graph.block records read from each account's own PDS with com.atproto.repo.listRecords, ` +
    `and every pair of accounts asked of the public AppView's app.bsky.graph.getRelationships, ${now.slice(0, 19)}Z. ` +
    `${direct.toLocaleString('en-US')} blocks are on another account here` +
    (fromAppView ? ` (${fromAppView} known from the AppView alone${unread.length ? `: ${unread.length} PDS did not answer` : ''})` : '') +
    `. ${byList.toLocaleString('en-US')} more pairs are kept apart by a block list one of the two subscribes to, which only the AppView shows; which list is not kept.`,
];
sample.notes = [...sample.notes.filter(([term]) => term !== 'Blocks'), note];
writeFileSync(path, `${JSON.stringify(sample)}\n`);
console.log(`${direct} direct blocks (${fromAppView} from the AppView alone), ${byList} through lists. Wrote ${path}`);
