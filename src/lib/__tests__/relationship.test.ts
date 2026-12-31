import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actsBetween,
  actsFromRecord,
  degreeOf,
  flowOf,
  followEdge,
  kindCount,
  kindsInOrder,
  kindsPhrase,
  leanOf,
  pairsOf,
  ringLayout,
  sharedFollows,
  strokeFor,
  windowStartAt,
  type Act,
} from '@/lib/relationship';
import { DAY_MS } from '@/lib/socialGraph';

const A = 'did:plc:aaaa';
const B = 'did:plc:bbbb';
const C = 'did:plc:cccc';
const post = (did: string, rkey = '3kabc') => `at://${did}/app.bsky.feed.post/${rkey}`;

test('actsFromRecord: a like and a repost are one act toward the author of what they name', () => {
  const like = actsFromRecord(A, 'app.bsky.feed.like', `at://${A}/app.bsky.feed.like/1`, { subject: { uri: post(B) } }, 5);
  assert.deepEqual(like, [{ from: A, to: B, kind: 'like', at: 5, uri: `at://${A}/app.bsky.feed.like/1`, subject: post(B) }]);
  const repost = actsFromRecord(A, 'app.bsky.feed.repost', 'r', { subject: { uri: post(C) } }, 6);
  assert.equal(repost[0].kind, 'repost');
  assert.equal(repost[0].to, C);
});

test('actsFromRecord: leaves out acts toward yourself and records with no subject', () => {
  assert.deepEqual(actsFromRecord(A, 'app.bsky.feed.like', 'l', { subject: { uri: post(A) } }, 1), []);
  assert.deepEqual(actsFromRecord(A, 'app.bsky.feed.like', 'l', {}, 1), []);
  assert.deepEqual(actsFromRecord(A, 'app.bsky.graph.follow', 'f', { subject: B }, 1), []);
});

test('actsFromRecord: a post can reply, quote and mention at once', () => {
  const acts = actsFromRecord(
    A,
    'app.bsky.feed.post',
    post(A),
    {
      reply: { parent: { uri: post(B) }, root: { uri: post(B) } },
      embed: { $type: 'app.bsky.embed.recordWithMedia', record: { record: { uri: post(C) } } },
      facets: [
        { features: [{ $type: 'app.bsky.richtext.facet#mention', did: B }] },
        { features: [{ $type: 'app.bsky.richtext.facet#mention', did: B }] },
        { features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://example.com' }] },
      ],
    },
    9,
  );
  assert.deepEqual(
    acts.map((a) => [a.kind, a.to, a.subject]),
    [
      ['reply', B, post(B)],
      ['quote', C, post(C)],
      // Linked twice, counted once.
      ['mention', B, null],
    ],
  );
});

test('actsFromRecord: embedding a feed or a list is not a quote', () => {
  const acts = actsFromRecord(
    A,
    'app.bsky.feed.post',
    post(A),
    { embed: { $type: 'app.bsky.embed.record', record: { uri: `at://${B}/app.bsky.feed.generator/x` } } },
    1,
  );
  assert.deepEqual(acts, []);
});

const act = (from: string, to: string, kind: Act['kind'], at: number): Act => ({ from, to, kind, at, uri: `${from}/${at}`, subject: null });

test('flowOf: counts one direction inside the window, by kind and by day', () => {
  const t0 = 1_000 * DAY_MS;
  const acts = [
    act(A, B, 'like', t0 + 10),
    act(A, B, 'like', t0 + DAY_MS * 2 + 1),
    act(A, B, 'reply', t0 + DAY_MS * 2 + 2),
    act(B, A, 'like', t0 + 5), // the other way
    act(A, C, 'like', t0 + 5), // someone else
    act(A, B, 'like', t0 - 1), // before the window
    act(A, B, 'like', t0 + DAY_MS * 3), // after a three-day window
  ];
  const f = flowOf(acts, A, B, { t0, days: 3 });
  assert.equal(f.total, 3);
  assert.deepEqual(f.kinds, { like: 2, reply: 1 });
  assert.deepEqual(f.daily, [1, 0, 2]);
  assert.equal(f.activeDays, 2);
  assert.equal(f.last, t0 + DAY_MS * 2 + 2);
  assert.equal(flowOf([], A, B, { t0, days: 3 }).last, null);
});

test('windowStartAt: local midnight 29 days back, so the last of 30 days is today', () => {
  const now = new Date(2026, 10, 29, 22, 15).getTime();
  const start = new Date(windowStartAt(now));
  assert.deepEqual([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours()], [2026, 9, 31, 0]);
  // An act late today lands in the last bucket.
  const late = new Date(2026, 10, 29, 21, 0).getTime();
  assert.equal(flowOf([act(A, B, 'like', late)], A, B, { t0: windowStartAt(now) }).daily[29], 1);
});

test('actsBetween: both directions, newest first, nobody else', () => {
  const acts = [act(A, B, 'like', 1), act(B, A, 'reply', 3), act(A, C, 'like', 2), act(C, B, 'like', 4)];
  assert.deepEqual(
    actsBetween(acts, A, B).map((a) => a.at),
    [3, 1],
  );
});

test('followEdge reads the date from the record key', () => {
  const e = followEdge(`at://${A}/app.bsky.graph.follow/3jzfcijpj2z2a`);
  assert.ok(e);
  assert.equal(new Date(e.at!).getUTCFullYear(), 2023);
  assert.equal(followEdge(undefined), null);
  assert.equal(followEdge(`at://${A}/app.bsky.graph.follow/self`)?.at, null);
});

test('sharedFollows keeps the first list’s order and leaves out the pair', () => {
  assert.deepEqual(sharedFollows(A, [C, B, 'did:x', 'did:y'], B, ['did:y', A, C]), [C, 'did:y']);
});

test('degreeOf: a follow either way is one step, a shared follow or a bridge two, else unknown', () => {
  const edge = { uri: 'u', at: null };
  assert.equal(degreeOf({ follows: { ab: edge, ba: null }, shared: 0 }), 1);
  assert.equal(degreeOf({ follows: { ab: null, ba: edge }, shared: 0 }), 1);
  assert.equal(degreeOf({ follows: { ab: null, ba: null }, shared: 3 }), 2);
  assert.equal(degreeOf({ follows: null, shared: 0, bridges: 1 }), 2);
  assert.equal(degreeOf({ follows: { ab: null, ba: null }, shared: 0 }), null);
});

test('pairsOf: every pair once, in order', () => {
  assert.deepEqual(pairsOf([1, 2, 3]), [
    [1, 2],
    [1, 3],
    [2, 3],
  ]);
  assert.deepEqual(pairsOf([1]), []);
});

test('leanOf and kindsInOrder', () => {
  assert.equal(leanOf({ total: 2 }, { total: 1 }), 'both');
  assert.equal(leanOf({ total: 2 }, { total: 0 }), 'ab');
  assert.equal(leanOf({ total: 0 }, { total: 4 }), 'ba');
  assert.equal(leanOf({ total: 0 }, { total: 0 }), 'none');
  assert.deepEqual(kindsInOrder({ like: 2, reply: 5, quote: 0 }), [
    ['reply', 5],
    ['like', 2],
  ]);
});

test('kindCount and kindsPhrase say one and many properly', () => {
  assert.equal(kindCount(1, 'reply'), '1 reply');
  assert.equal(kindCount(2, 'reply'), '2 replies');
  assert.equal(kindCount(1200, 'like'), '1,200 likes');
  assert.equal(kindsPhrase({ mention: 1, like: 4 }), '4 likes, 1 mention');
  assert.equal(kindsPhrase({}), '');
});

test('ringLayout: two side by side, more round a circle from the top, centred top to bottom', () => {
  assert.deepEqual(ringLayout(2, 400, 200, 50), [
    { x: 50, y: 100 },
    { x: 350, y: 100 },
  ]);
  const three = ringLayout(3, 400, 400, 50);
  assert.equal(three.length, 3);
  assert.ok(Math.abs(three[0].x - 200) < 1e-9);
  // Radius 150: the point 150 above the centre, the base 75 below, so the
  // whole triangle moves down 37.5 to sit in the middle.
  assert.ok(Math.abs(three[0].y - 87.5) < 1e-9);
  assert.ok(Math.abs(three[1].y - 312.5) < 1e-9);
  const four = ringLayout(4, 400, 400, 50);
  assert.ok(Math.abs(four[0].y - 50) < 1e-9, 'an even number is already centred');
});

test('strokeFor: nothing for nothing, then a square-root scale up to the widest', () => {
  assert.equal(strokeFor(0, 10), 0);
  assert.equal(strokeFor(10, 10), 9);
  assert.ok(strokeFor(1, 100) < strokeFor(25, 100));
  assert.equal(strokeFor(1, 100, { min: 1, maxWidth: 11 }), 2);
});
