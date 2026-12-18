import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TID } from '@atproto/common-web';
import { readCar } from '@/lib/tools/car';
import { readRepo } from '@/lib/tools/carRepo';
import {
  appsOf,
  choosePeriod,
  periodIndex,
  periodStart,
  periodStarts,
  periodTotals,
  summarizeArchive,
} from '@/lib/repoStats';
import { block, carFile, commit, node, type Block, type Encodable } from '@/lib/tools/__tests__/carFixtures';

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 1).getTime();
const tid = (ms: number, clock = 1) => TID.fromTime(ms * 1000, clock).toString();

/** A repository of one tree node holding the given records, keys sorted. */
function repo(records: { key: string; value: Encodable }[]) {
  const sorted = [...records].sort((a, b) => (a.key < b.key ? -1 : 1));
  const blocks: Block[] = sorted.map((r) => block(r.value));
  const top = node(
    null,
    sorted.map((r, i) => ({ p: 0, k: r.key, v: blocks[i].cid })),
  );
  const head = commit('did:plc:example0000000000000000', top.cid);
  return { blocks, archive: readRepo(readCar(carFile([head.cid], [head, top, ...blocks]))) };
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
    // A createdAt in the future, and one from before atproto: both undated.
    { key: 'com.example.thing/later', value: { createdAt: new Date(NOW + 40 * DAY).toISOString() } },
    { key: 'com.example.thing/older', value: { createdAt: '1999-01-01T00:00:00.000Z' } },
  ]);

  const summary = await summarizeArchive(archive, { now: NOW });
  assert.equal(summary.records, 8);
  assert.equal(summary.undated, 3);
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

test('collections add up by app, and periods add up across rows', async () => {
  const day = new Date(2025, 3, 2).getTime();
  const { archive } = repo([
    { key: `app.bsky.feed.like/${tid(day)}`, value: { a: 1 } },
    { key: `app.bsky.feed.post/${tid(day + DAY)}`, value: { a: 2 } },
    { key: `app.bsky.feed.post/${tid(day + 2 * DAY)}`, value: { a: 3 } },
    { key: `sh.tangled.repo/${tid(day + 2 * DAY)}`, value: { a: 4 } },
  ]);
  const summary = await summarizeArchive(archive, { now: NOW });
  assert.equal(summary.period, 'day');
  assert.deepEqual(summary.periods, [day, day + DAY, day + 2 * DAY].map((ms) => periodStart(ms, 'day')));

  const apps = appsOf(summary);
  assert.deepEqual(
    apps.map((a) => [a.app, a.records, a.collections]),
    [
      ['app.bsky', 3, 2],
      ['sh.tangled', 1, 1],
    ],
  );
  assert.deepEqual(apps[0].counts, [1, 1, 1]);
  assert.equal(apps[0].first, day);
  assert.equal(apps[0].last, day + 2 * DAY);
  assert.deepEqual(periodTotals(apps, summary.periods.length), [1, 1, 2]);
});

test('an export with no dated record has no periods', async () => {
  const { archive } = repo([{ key: 'app.bsky.actor.profile/self', value: { displayName: 'x' } }]);
  const summary = await summarizeArchive(archive, { now: NOW });
  assert.deepEqual(summary.periods, []);
  assert.deepEqual(summary.collections[0].counts, []);
  assert.equal(summary.undated, 1);
});
