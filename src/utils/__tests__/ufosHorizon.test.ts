import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hoursBehind, rollupHorizon, windowRange } from '@/utils/ufos/horizon';

const NOW = new Date('2026-11-30T23:34:09Z');
// 2026-11-29T06:34:12.080Z, as /meta spells it: microseconds.
const ROLLUP_US = 1795934052080461;

test('the counts end at the last whole hour the roll-up has reached', () => {
  const meta = { storage: { rollup_cursor: ROLLUP_US }, consumer: { jetstream: { latest_cursor: 1796081649909821 } } };
  assert.equal(rollupHorizon(meta, NOW)?.toISOString(), '2026-11-29T06:00:00.000Z');
  // Read from the consumer when storage doesn't carry it.
  assert.equal(
    rollupHorizon({ consumer: { jetstream: { rollup_cursor: ROLLUP_US } } }, NOW)?.toISOString(),
    '2026-11-29T06:00:00.000Z',
  );
});

test('a cursor ahead of the clock is held to the current hour', () => {
  const ahead = { storage: { rollup_cursor: (NOW.getTime() + 3 * 3600_000) * 1000 } };
  assert.equal(rollupHorizon(ahead, NOW)?.toISOString(), '2026-11-30T23:00:00.000Z');
});

test('no usable cursor is no horizon', () => {
  assert.equal(rollupHorizon(null, NOW), null);
  assert.equal(rollupHorizon({ storage: {} }, NOW), null);
  assert.equal(rollupHorizon({ storage: { rollup_cursor: '1795934052080461' } }, NOW), null);
  assert.equal(rollupHorizon({ storage: { rollup_cursor: 0 } }, NOW), null);
});

test('a window and the one before it are the same length, ending where the counts do', () => {
  const end = new Date('2026-11-29T06:00:00Z');
  assert.deepEqual(windowRange(24 * 7, end), {
    since: '2026-11-22T06:00:00.000Z',
    until: '2026-11-29T06:00:00.000Z',
    priorSince: '2026-11-15T06:00:00.000Z',
    priorUntil: '2026-11-22T06:00:00.000Z',
  });
  const day = windowRange(24, end);
  assert.equal(day.since, '2026-11-28T06:00:00.000Z');
  assert.equal(day.priorUntil, day.since);
});

test('a lag under two hours reads as keeping up', () => {
  assert.equal(hoursBehind(new Date('2026-11-30T23:00:00Z'), NOW), 0);
  assert.equal(hoursBehind(new Date('2026-11-30T22:00:00Z'), NOW), 0);
  assert.equal(hoursBehind(new Date('2026-11-30T21:00:00Z'), NOW), 2);
  assert.equal(hoursBehind(new Date('2026-11-29T06:00:00Z'), NOW), 41);
});
