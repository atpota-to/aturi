import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TID } from '@atproto/common-web';
import { readCar } from '@/lib/tools/car';
import { readRepo } from '@/lib/tools/carRepo';
import {
  appsOf,
  choosePeriod,
  indexArchive,
  periodIndex,
  periodStart,
  periodStarts,
  periodTotals,
  summarize,
  yearsOf,
} from '@/lib/repoStats';
import { block, carFile, cidFor, commit, node, type Block, type Encodable } from '@/lib/tools/__tests__/carFixtures';

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 1).getTime();
const OWNER = 'did:plc:example0000000000000000';
const tid = (ms: number, clock = 1) => TID.fromTime(ms * 1000, clock).toString();

/** A repository of one tree node holding the given records, keys sorted. */
function repo(records: { key: string; value: Encodable }[]) {
  const sorted = [...records].sort((a, b) => (a.key < b.key ? -1 : 1));
  const blocks: Block[] = sorted.map((r) => block(r.value));
  const top = node(
    null,
    sorted.map((r, i) => ({ p: 0, k: r.key, v: blocks[i].cid })),
  );
  const head = commit(OWNER, top.cid);
  return { blocks, archive: readRepo(readCar(carFile([head.cid], [head, top, ...blocks]))) };
}

/** A blob reference, as records carry one. */
function blob(seed: string, mimeType: string, size: number): Encodable {
  return { $type: 'blob', ref: cidFor(new TextEncoder().encode(seed), 0x55), mimeType, size };
}

test('the period follows the span: days, then weeks, then months', () => {
  const start = new Date(2025, 0, 1).getTime();
  assert.equal(choosePeriod(start, start), 'day');
  assert.equal(choosePeriod(start, start + 41 * DAY), 'day');
  assert.equal(choosePeriod(start, start + 42 * DAY), 'week');
  assert.equal(choosePeriod(start, start + 269 * DAY), 'week');
  assert.equal(choosePeriod(start, start + 270 * DAY), 'month');
});

test('periods start on the first of the month, on Monday, and at midnight', () => {
  // Thursday 13 March 2025, mid-afternoon.
  const ms = new Date(2025, 2, 13, 15, 30).getTime();
  assert.equal(periodStart(ms, 'month'), new Date(2025, 2, 1).getTime());
  assert.equal(periodStart(ms, 'week'), new Date(2025, 2, 10).getTime());
  assert.equal(periodStart(ms, 'day'), new Date(2025, 2, 13).getTime());
  // A Sunday belongs to the week that began the Monday before.
  assert.equal(periodStart(new Date(2025, 2, 16, 9).getTime(), 'week'), new Date(2025, 2, 10).getTime());
});

test('the periods run from the first time to the last, and each time finds its own', () => {
  const first = new Date(2024, 10, 20).getTime();
  const last = new Date(2025, 1, 3).getTime();
  const months = periodStarts(first, last, 'month');
  assert.deepEqual(months, [
    new Date(2024, 10, 1).getTime(),
    new Date(2024, 11, 1).getTime(),
    new Date(2025, 0, 1).getTime(),
    new Date(2025, 1, 1).getTime(),
  ]);
  assert.equal(periodIndex(months, first), 0);
  assert.equal(periodIndex(months, new Date(2024, 11, 31, 23, 59).getTime()), 1);
  assert.equal(periodIndex(months, new Date(2025, 0, 1).getTime()), 2);
  assert.equal(periodIndex(months, last), 3);
});

test('an export is counted by collection: records, bytes, and when they were written', async () => {
  const jan = new Date(2025, 0, 10).getTime();
  const feb = new Date(2025, 1, 10).getTime();
  const dec = new Date(2025, 11, 10).getTime();
  const { blocks, archive } = repo([
    { key: `app.bsky.feed.like/${tid(jan)}`, value: { $type: 'app.bsky.feed.like' } },
    { key: `app.bsky.feed.like/${tid(feb)}`, value: { $type: 'app.bsky.feed.like' } },
    { key: `app.bsky.feed.like/${tid(feb, 2)}`, value: { $type: 'app.bsky.feed.like' } },
    { key: `app.bsky.feed.post/${tid(dec)}`, value: { $type: 'app.bsky.feed.post', text: 'hello' } },
    // Not a TID: dated by its createdAt.
    { key: 'app.bsky.actor.profile/self', value: { createdAt: new Date(jan + DAY).toISOString() } },
    // Neither: undated.
    { key: 'com.example.thing/named', value: { title: 'no date' } },
    // A createdAt in the future, and one from before atproto: both left out.
    { key: 'com.example.thing/later', value: { createdAt: new Date(NOW + 40 * DAY).toISOString() } },
    { key: 'com.example.thing/older', value: { createdAt: '1999-01-01T00:00:00.000Z' } },
  ]);

  const summary = summarize(await indexArchive(archive), { now: NOW });
  assert.equal(summary.records, 8);
  assert.equal(summary.placed, 5);
  assert.equal(summary.undated, 1);
  assert.equal(summary.late, 1);
  assert.equal(summary.early, 1);
  assert.equal(summary.period, 'month');
  assert.equal(summary.periods.length, 12);
  assert.equal(summary.periods[0], new Date(2025, 0, 1).getTime());
  assert.equal(summary.recordBytes, blocks.reduce((sum, b) => sum + b.data.length, 0));
  assert.ok(summary.exportBytes > summary.recordBytes);

  // Most records first; a tie goes by name.
  assert.deepEqual(
    summary.collections.map((c) => [c.nsid, c.records]),
    [
      ['app.bsky.feed.like', 3],
      ['com.example.thing', 3],
      ['app.bsky.actor.profile', 1],
      ['app.bsky.feed.post', 1],
    ],
  );
  const likes = summary.collections[0];
  assert.deepEqual(likes.counts.slice(0, 3), [1, 2, 0]);
  assert.equal(likes.first, jan);
  assert.equal(likes.last, feb);
  const things = summary.collections[1];
  assert.equal(things.undated, 3);
  assert.equal(things.first, null);
  assert.deepEqual(things.counts, new Array(12).fill(0));
  assert.equal(summary.collections[2].counts[0], 1);
  assert.equal(summary.collections[3].counts[11], 1);
});

test('records dated before the account existed are set apart, not drawn years back', async () => {
  const created = new Date(2024, 2, 2).getTime();
  const { archive } = repo([
    { key: `app.bsky.feed.post/${tid(created + 5 * DAY)}`, value: { text: 'first' } },
    { key: `app.bsky.feed.post/${tid(created + 400 * DAY)}`, value: { text: 'later' } },
    // A mirror of another service, carrying the original's dates.
    { key: 'com.example.mirror/1', value: { createdAt: new Date(2021, 5, 15).toISOString() } },
    { key: 'com.example.mirror/2', value: { createdAt: new Date(2022, 5, 15).toISOString() } },
    { key: 'com.example.mirror/3', value: { createdAt: new Date(created + 10 * DAY).toISOString() } },
  ]);

  const index = await indexArchive(archive, { created });
  const summary = summarize(index, { now: NOW });
  assert.equal(summary.early, 2);
  assert.deepEqual(summary.earlyIn, [{ nsid: 'com.example.mirror', count: 2 }]);
  assert.equal(summary.placed, 3);
  assert.equal(summary.periods[0], new Date(2024, 2, 1).getTime());
  assert.deepEqual(yearsOf(index, NOW), [2024, 2025]);

  // Without a creation date, only atproto's own floor applies.
  const unknown = summarize(await indexArchive(archive), { now: NOW });
  assert.equal(unknown.early, 0);
  assert.equal(unknown.periods[0], new Date(2021, 5, 1).getTime());
});

test('a year is counted on its own, in weeks, and leaves out what it has nothing of', async () => {
  const a = new Date(2024, 4, 6).getTime();
  const b = new Date(2025, 1, 3).getTime();
  const c = new Date(2025, 9, 20).getTime();
  const { archive } = repo([
    { key: `app.bsky.feed.like/${tid(a)}`, value: { x: 1 } },
    { key: `app.bsky.feed.post/${tid(b)}`, value: { text: 'one' } },
    { key: `app.bsky.feed.post/${tid(c)}`, value: { text: 'two' } },
    { key: `sh.tangled.repo/${tid(c + DAY)}`, value: { x: 2 } },
    { key: 'app.bsky.actor.profile/self', value: { displayName: 'no date' } },
  ]);
  const index = await indexArchive(archive);
  const year = summarize(index, { year: 2025, now: NOW });
  assert.equal(year.year, 2025);
  assert.equal(year.period, 'week');
  assert.equal(year.records, 3);
  assert.equal(year.placed, 3);
  assert.equal(year.undated, 0);
  assert.deepEqual(
    year.collections.map((col) => col.nsid),
    ['app.bsky.feed.post', 'sh.tangled.repo'],
  );
  assert.equal(year.periods[0], periodStart(b, 'week'));
  assert.equal(periodTotals(year.collections, year.periods.length).reduce((s, n) => s + n, 0), 3);

  // The footprint starts the year with what came before it: app.bsky, from 2024.
  assert.equal(year.footprint.apps[0], 1);
  assert.deepEqual(year.footprint.newApps.flat(), ['sh.tangled']);
  assert.equal(year.footprint.apps.at(-1), 2);
  assert.deepEqual(year.footprint.newCollections.flat(), ['app.bsky.feed.post', 'sh.tangled.repo']);
  assert.equal(year.footprint.collections.at(-1), 3);
});

test('collections add up by app, and periods add up across rows', async () => {
  const day = new Date(2025, 3, 2).getTime();
  const { archive } = repo([
    { key: `app.bsky.feed.like/${tid(day)}`, value: { a: 1 } },
    { key: `app.bsky.feed.post/${tid(day + DAY)}`, value: { a: 2 } },
    { key: `app.bsky.feed.post/${tid(day + 2 * DAY)}`, value: { a: 3 } },
    { key: `sh.tangled.repo/${tid(day + 2 * DAY)}`, value: { a: 4 } },
  ]);
  const summary = summarize(await indexArchive(archive), { now: NOW });
  assert.equal(summary.period, 'day');
  assert.deepEqual(summary.periods, [day, day + DAY, day + 2 * DAY].map((ms) => periodStart(ms, 'day')));

  const apps = appsOf(summary);
  assert.deepEqual(
    apps.map((app) => [app.app, app.records, app.collections]),
    [
      ['app.bsky', 3, 2],
      ['sh.tangled', 1, 1],
    ],
  );
  assert.deepEqual(apps[0].counts, [1, 1, 1]);
  assert.equal(apps[0].first, day);
  assert.equal(apps[0].last, day + 2 * DAY);
  assert.deepEqual(periodTotals(apps, summary.periods.length), [1, 1, 2]);
  assert.deepEqual(summary.footprint.apps, [1, 1, 2]);
  assert.deepEqual(summary.footprint.newApps, [['app.bsky'], [], ['sh.tangled']]);
});

test('blobs are found in any record, counted once each, with the alt text beside them', async () => {
  const day = new Date(2025, 3, 2).getTime();
  const photo = blob('photo', 'image/jpeg', 500_000);
  const { archive } = repo([
    {
      key: `app.bsky.feed.post/${tid(day)}`,
      value: {
        text: 'two pictures',
        embed: {
          $type: 'app.bsky.embed.images',
          images: [
            { alt: 'a moth', image: photo },
            { alt: '', image: blob('second', 'image/png', 100_000) },
          ],
        },
      },
    },
    // The same image again, from another app, later.
    { key: `social.grain.photo/${tid(day + DAY)}`, value: { photo } },
    { key: `app.bsky.feed.post/${tid(day + 2 * DAY)}`, value: { text: 'clip', embed: { $type: 'app.bsky.embed.video', video: blob('clip', 'video/mp4', 3_000_000) } } },
    { key: 'app.bsky.actor.profile/self', value: { avatar: blob('face', 'image/jpeg', 40_000) } },
    { key: `com.example.doc/${tid(day + 3 * DAY)}`, value: { file: blob('doc', 'application/pdf', 20_000) } },
  ]);
  const index = await indexArchive(archive);
  assert.equal(index.blobs.length, 5);

  const shared = index.blobs.find((b) => b.size === 500_000);
  assert.ok(shared);
  assert.equal(shared.refs, 2);
  assert.equal(shared.alt, 'a moth');
  assert.equal(shared.collection, 'app.bsky.feed.post');
  assert.equal(index.blobs.find((b) => b.mimeType === 'image/png')?.alt, null);
  // Newest first; the undated avatar last.
  assert.equal(index.blobs[0].mimeType, 'application/pdf');
  assert.equal(index.blobs.at(-1)?.collection, 'app.bsky.actor.profile');

  const { media } = summarize(index, { now: NOW });
  assert.equal(media.blobs, 5);
  assert.equal(media.bytes, 500_000 + 100_000 + 3_000_000 + 40_000 + 20_000);
  assert.deepEqual(
    media.kinds.map((k) => [k.kind, k.blobs]),
    [
      ['video', 1],
      ['image', 3],
      ['other', 1],
    ],
  );
  assert.equal(media.collections[0].nsid, 'app.bsky.feed.post');
  assert.equal(media.collections[0].blobs, 3);

  // A year counts only the blobs whose records fall in it: the avatar has no date.
  assert.equal(summarize(index, { year: 2025, now: NOW }).media.blobs, 4);
});

test('posts are broken down by what they are and what they carry', async () => {
  const day = new Date(2025, 3, 2).getTime();
  const own = (rkey: string) => ({ uri: `at://${OWNER}/app.bsky.feed.post/${rkey}`, cid: 'x' });
  const other = { uri: 'at://did:plc:someoneelse0000000000000/app.bsky.feed.post/3abc', cid: 'x' };
  const long = 'x'.repeat(298);
  const { archive } = repo([
    { key: `app.bsky.feed.post/${tid(day)}`, value: { text: 'hello there world' } },
    { key: `app.bsky.feed.post/${tid(day + 1000)}`, value: { text: 'more', reply: { root: own('a'), parent: own('a') } } },
    { key: `app.bsky.feed.post/${tid(day + 2000)}`, value: { text: long, reply: { root: other, parent: other } } },
    {
      key: `app.bsky.feed.post/${tid(day + 3000)}`,
      value: {
        text: 'look',
        embed: {
          $type: 'app.bsky.embed.recordWithMedia',
          record: { $type: 'app.bsky.embed.record', record: other },
          media: { $type: 'app.bsky.embed.images', images: [{ alt: 'described', image: blob('i1', 'image/jpeg', 10) }, { alt: '', image: blob('i2', 'image/jpeg', 10) }] },
        },
      },
    },
    { key: `app.bsky.feed.post/${tid(day + 4000)}`, value: { text: 'link', embed: { $type: 'app.bsky.embed.external', external: { uri: 'https://example.com' } } } },
    { key: `app.bsky.feed.post/${tid(new Date(2026, 0, 5).getTime())}`, value: { text: 'new year', embed: { $type: 'app.bsky.embed.images', images: [{ alt: 'yes', image: blob('i3', 'image/jpeg', 10) }] } } },
  ]);
  const index = await indexArchive(archive);
  const posts = summarize(index, { now: NOW }).posts;
  assert.ok(posts);
  assert.equal(posts.posts, 6);
  assert.equal(posts.newPosts, 4);
  assert.equal(posts.threads, 1);
  assert.equal(posts.replies, 1);
  assert.equal(posts.quotes, 1);
  assert.equal(posts.withImages, 2);
  assert.equal(posts.withLinks, 1);
  assert.equal(posts.withVideo, 0);
  assert.equal(posts.textOnly, 3);
  assert.equal(posts.words, 3 + 1 + 1 + 1 + 1 + 2);
  assert.equal(posts.nearLimit, 1);
  assert.equal(posts.images, 3);
  assert.equal(posts.alts, 2);
  assert.deepEqual(posts.altByYear, [
    { year: 2025, images: 2, alts: 1 },
    { year: 2026, images: 1, alts: 1 },
  ]);

  // One year: its own posts, the alt text by year still whole.
  const year = summarize(index, { year: 2026, now: NOW }).posts;
  assert.equal(year?.posts, 1);
  assert.equal(year?.altByYear.length, 2);
});

test('an export with no dated record has no periods', async () => {
  const { archive } = repo([{ key: 'app.bsky.actor.profile/self', value: { displayName: 'x' } }]);
  const summary = summarize(await indexArchive(archive), { now: NOW });
  assert.deepEqual(summary.periods, []);
  assert.deepEqual(summary.collections[0].counts, []);
  assert.equal(summary.undated, 1);
  assert.equal(summary.posts, null);
  assert.equal(summary.media.blobs, 0);
});
