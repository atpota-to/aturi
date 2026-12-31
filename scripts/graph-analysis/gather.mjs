#!/usr/bin/env node
/**
 * Gathers what the graph analysis reads about each account in a graph
 * sample, from public endpoints, into the sample's cache folder (see
 * README.md here; nothing gathered goes into git).
 *
 *   node scripts/graph-analysis/gather.mjs public/samples/graph/simcluster.json \
 *     [--cache DIR] [--days 90] [--only profiles,plc,repos,feed,likes,follows]
 *
 * In order:
 *   profiles  app.bsky.actor.getProfiles from the public AppView, 25 at a time
 *             (profiles.json).
 *   plc       each DID's PLC audit log: when it was created, its current PDS,
 *             how many operations; a did:web's did.json for its PDS (plc.json).
 *   repos     com.atproto.repo.describeRepo on each account's own PDS: which
 *             record collections it holds (repos.json).
 *   feed      the last `days` of posts, replies, quotes and reposts from the
 *             AppView's getAuthorFeed (posts_with_replies), up to 2,500 items,
 *             with their like, repost, reply and quote counts (feed/<did>.json).
 *   likes     app.bsky.feed.like records from the account's own PDS, newest
 *             first, back to the same cutoff or 2,000 records (likes/<did>.json).
 *   follows   every app.bsky.graph.follow record on the PDS, or the AppView's
 *             getFollows where the PDS does not answer (follows/<did>.json).
 *
 * A rerun fetches only what is missing (and retries what failed), so a stopped
 * run picks up where it stopped. To start a fresh window, use a new --cache.
 * meta.json records when the gathering started; ages and rates count from it.
 *
 * Every read is signed out and paced (lib.mjs): the AppView at 8 requests a
 * second, each PDS by the 16 accounts read at a time. A full run over the 537
 * accounts of the built-in sample took about an hour.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { APPVIEW, accountPath, args, cacheDir, didOf, getJson, pool, readJson, time, writeJson } from './lib.mjs';

const opts = args();
const samplePath = opts._[0];
if (!samplePath) {
  console.error('usage: gather.mjs <sample.json> [--cache DIR] [--days 90] [--only kinds]');
  process.exit(1);
}
const sample = readJson(samplePath);
const DIR = cacheDir(opts, sample.id ?? 'sample');
const DIDS = sample.nodes.map((n) => n.did);
const ONLY = opts.only ? new Set(String(opts.only).split(',')) : null;
const wanted = (kind) => !ONLY || ONLY.has(kind);

const meta = readJson(join(DIR, 'meta.json'), null) ?? { gathered: new Date().toISOString(), days: Number(opts.days ?? 90) };
writeJson(join(DIR, 'meta.json'), meta);
const NOW = time(meta.gathered);
const CUTOFF = NOW - meta.days * 86_400_000;
const FEED_CAP = 2500;
const LIKE_CAP = 2000;

const xrpc = (base, method, params) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) for (const one of [v].flat()) if (one != null) q.append(k, String(one));
  return `${base.replace(/\/$/, '')}/xrpc/${method}?${q}`;
};
const appview = (method, params) => xrpc(APPVIEW.replace(/\/xrpc\/$/, ''), method, params);

/* ── profiles ── */

async function profiles() {
  const path = join(DIR, 'profiles.json');
  const got = readJson(path, {});
  const todo = DIDS.filter((d) => !got[d]);
  for (let i = 0; i < todo.length; i += 25) {
    const batch = todo.slice(i, i + 25);
    const { status, body } = await getJson(appview('app.bsky.actor.getProfiles', { actors: batch }));
    const byDid = new Map(status === 200 ? body.profiles.map((p) => [p.did, p]) : []);
    for (const d of batch) got[d] = byDid.get(d) ?? { _missing: status };
  }
  writeJson(path, got);
  console.error(`profiles: ${DIDS.filter((d) => !got[d]?._missing).length} of ${DIDS.length}`);
}

/* ── PLC history and the PDS ── */

async function plcEntry(did) {
  if (did.startsWith('did:plc:')) {
    const { status, body } = await getJson(`https://plc.directory/${did}/log/audit`);
    if (status !== 200 || !Array.isArray(body)) return { _error: status };
    const live = body.filter((e) => !e.nullified);
    let pds = null;
    for (const e of [...live].reverse()) {
      const op = e.operation;
      if (op.type === 'plc_tombstone') break;
      pds = op.services?.atproto_pds?.endpoint ?? op.service ?? null;
      if (pds) break;
    }
    return { created: live[0]?.createdAt ?? null, pds, ops: live.length };
  }
  if (did.startsWith('did:web:')) {
    const host = decodeURIComponent(did.slice('did:web:'.length));
    const { status, body } = await getJson(`https://${host}/.well-known/did.json`);
    if (status !== 200 || !body || typeof body !== 'object') return { _error: status };
    const pds = (body.service ?? []).find((s) => String(s.id ?? '').endsWith('#atproto_pds'))?.serviceEndpoint ?? null;
    return { created: null, pds, web: true };
  }
  return { _error: 'method' };
}

async function plc() {
  const path = join(DIR, 'plc.json');
  const got = readJson(path, {});
  const todo = DIDS.filter((d) => !got[d] || got[d]._error);
  let n = 0;
  await pool(todo, 4, async (did) => {
    got[did] = await plcEntry(did);
    if (++n % 100 === 0) writeJson(path, got);
  });
  writeJson(path, got);
  console.error(`plc: ${DIDS.filter((d) => got[d] && !got[d]._error).length} of ${DIDS.length}`);
}

let hosts;
const pdsOf = (did) => (hosts ??= readJson(join(DIR, 'plc.json'), {}))[did]?.pds ?? null;

/* ── collections ── */

async function repos() {
  const path = join(DIR, 'repos.json');
  const got = readJson(path, {});
  const hosts = readJson(join(DIR, 'plc.json'), {});
  const todo = DIDS.filter((d) => !got[d] || got[d]._error);
  await pool(todo, 8, async (did) => {
    const pds = hosts[did]?.pds;
    if (!pds) return void (got[did] = { _error: 'no pds' });
    const { status, body } = await getJson(xrpc(pds, 'com.atproto.repo.describeRepo', { repo: did }));
    got[did] =
      status === 200 && body
        ? { collections: body.collections ?? [], handleIsCorrect: body.handleIsCorrect }
        : { _error: status, detail: body?.error ?? null };
  });
  writeJson(path, got);
  console.error(`repos: ${DIDS.filter((d) => got[d] && !got[d]._error).length} of ${DIDS.length}`);
}

/* ── feed ── */

/** What a post carries: images (and how many have alt text), a video, a link card, a quoted post. */
function slimEmbed(e) {
  const out = {};
  if (!e) return out;
  const t = e.$type ?? '';
  if (t === 'app.bsky.embed.recordWithMedia') Object.assign(out, slimEmbed(e.media), slimEmbed(e.record));
  else if (t === 'app.bsky.embed.images') {
    const imgs = e.images ?? [];
    out.img = imgs.length;
    out.alt = imgs.filter((i) => (i.alt ?? '').trim()).length;
  } else if (t === 'app.bsky.embed.video') {
    out.video = 1;
    out.alt = (e.alt ?? '').trim() ? 1 : 0;
  } else if (t === 'app.bsky.embed.external') out.ext = e.external?.uri ?? null;
  else if (t === 'app.bsky.embed.record') {
    const rec = e.record ?? {};
    out.quote = 'uri' in rec ? rec.uri : (rec.record?.uri ?? null);
  }
  return out;
}

async function feed(did) {
  const items = [];
  let cursor;
  let pages = 0;
  let error = null;
  while (items.length < FEED_CAP) {
    const { status, body } = await getJson(
      appview('app.bsky.feed.getAuthorFeed', { actor: did, limit: 100, filter: 'posts_with_replies', cursor }),
    );
    pages += 1;
    if (status !== 200) {
      error = status;
      break;
    }
    let done = false;
    for (const { post, reason } of body.feed ?? []) {
      if (reason?.$type === 'app.bsky.feed.defs#reasonRepost') {
        const at = reason.indexedAt;
        if (time(at) != null && time(at) < CUTOFF) {
          done = true;
          break;
        }
        items.push({ k: 'repost', at, of: didOf(post.uri) });
        continue;
      }
      if (reason?.$type === 'app.bsky.feed.defs#reasonPin' || post.author.did !== did) continue;
      const rec = post.record ?? {};
      const at = rec.createdAt ?? post.indexedAt;
      const when = time(post.indexedAt) ?? time(at);
      if (when != null && when < CUTOFF) {
        done = true;
        break;
      }
      const links = [];
      const tags = [];
      for (const facet of rec.facets ?? []) {
        for (const f of facet.features ?? []) {
          if (f.$type === 'app.bsky.richtext.facet#link') links.push(f.uri);
          else if (f.$type === 'app.bsky.richtext.facet#tag') tags.push(f.tag);
        }
      }
      const item = {
        k: 'post',
        uri: post.uri,
        at,
        text: rec.text ?? '',
        langs: rec.langs ?? [],
        parent: didOf(rec.reply?.parent?.uri),
        root: didOf(rec.reply?.root?.uri),
        likes: post.likeCount ?? 0,
        reposts: post.repostCount ?? 0,
        replies: post.replyCount ?? 0,
        quotes: post.quoteCount ?? 0,
        links,
        tags: [...tags, ...(rec.tags ?? [])],
        ...slimEmbed(rec.embed),
      };
      if (item.quote) item.quote = didOf(item.quote);
      if (post.labels?.length) item.labels = post.labels.map((l) => l.val);
      items.push(item);
    }
    cursor = body.cursor;
    if (done || !cursor) break;
  }
  return {
    items,
    pages,
    capped: items.length >= FEED_CAP,
    error,
    gathered: new Date(NOW).toISOString(),
    cutoff: new Date(CUTOFF).toISOString(),
  };
}

/* ── likes and follows, from the account's own PDS ── */

/** Records newest first; stops at one older than `stop` or after `cap` records. */
async function listRecords(did, collection, { stop, cap } = {}) {
  const pds = pdsOf(did);
  if (!pds) return { records: null, error: 'no pds' };
  const out = [];
  let cursor;
  for (;;) {
    const { status, body } = await getJson(xrpc(pds, 'com.atproto.repo.listRecords', { repo: did, collection, limit: 100, cursor }));
    if (status !== 200) return { records: out.length ? out : null, error: status };
    const recs = body.records ?? [];
    out.push(...recs);
    cursor = body.cursor;
    if (!recs.length || !cursor) return { records: out, error: null };
    if (cap && out.length >= cap) return { records: out, error: null };
    if (stop && (time(recs.at(-1).value?.createdAt) ?? NOW) < stop) return { records: out, error: null };
  }
}

async function likes(did) {
  const { records, error } = await listRecords(did, 'app.bsky.feed.like', { stop: CUTOFF, cap: LIKE_CAP });
  if (!records) return { error };
  return {
    rows: records.map((r) => ({ at: r.value?.createdAt ?? null, of: didOf(r.value?.subject?.uri) })),
    capped: records.length >= LIKE_CAP,
    error,
    gathered: new Date(NOW).toISOString(),
  };
}

async function follows(did) {
  const { records, error } = await listRecords(did, 'app.bsky.graph.follow');
  if (records && error == null) return { subjects: records.map((r) => r.value?.subject ?? null), source: 'pds' };
  // The PDS did not answer in full: the AppView's view of the same follows.
  const subjects = [];
  let cursor;
  for (;;) {
    const { status, body } = await getJson(appview('app.bsky.graph.getFollows', { actor: did, limit: 100, cursor }));
    if (status !== 200) return { subjects, source: 'appview', error: status, pds_error: error };
    subjects.push(...(body.follows ?? []).map((f) => f.did));
    cursor = body.cursor;
    if (!cursor || !body.follows?.length) return { subjects, source: 'appview', pds_error: error };
  }
}

/* ── run ── */

const PER_ACCOUNT = { feed, likes, follows };

async function perAccount() {
  const kinds = Object.keys(PER_ACCOUNT).filter(wanted);
  const todo = kinds.flatMap((kind) => DIDS.filter((did) => !existsSync(accountPath(DIR, kind, did))).map((did) => [kind, did]));
  console.error(`${todo.length} account files to fetch; cutoff ${new Date(CUTOFF).toISOString().slice(0, 10)}`);
  const t0 = Date.now();
  let n = 0;
  await pool(todo, 16, async ([kind, did]) => {
    try {
      writeJson(accountPath(DIR, kind, did), await PER_ACCOUNT[kind](did));
    } catch (e) {
      console.error('failed', kind, did, e?.message ?? e);
    }
    if (++n % 50 === 0) console.error(`${n}/${todo.length} in ${Math.round((Date.now() - t0) / 1000)}s`);
  });
}

if (wanted('profiles')) await profiles();
if (wanted('plc')) await plc();
if (wanted('repos')) await repos();
await perAccount();
console.error(`done: ${DIR}`);
