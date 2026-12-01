/**
 * Where UFOs' counts end, and windows that end there.
 *
 * UFOs takes in the firehose as it happens but rolls its counts up some
 * time later, a day and a half behind or more, and until then reports the
 * hours in between as zero. A window that ends now therefore ends in
 * empty buckets, and set against the full window before it, every lexicon
 * reads as falling: a week's chart drops to nothing at its end and a day's
 * window is all zeros. `/meta` says how far the roll-up has got
 * (`rollup_cursor`, in microseconds), so a window here ends at the last
 * whole hour before it, and the window it is compared with is the same
 * length immediately before that.
 */

import { fetchMeta } from './client';

const HOUR_MS = 60 * 60 * 1000;

/**
 * The last whole hour UFOs has counted, from `/meta`, or null when the
 * answer doesn't say. Never later than the current hour, should a cursor
 * run ahead of the clock.
 */
export function rollupHorizon(meta: unknown, now: Date): Date | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as {
    storage?: { rollup_cursor?: unknown };
    consumer?: { jetstream?: { rollup_cursor?: unknown } };
  };
  const cursor = m.storage?.rollup_cursor ?? m.consumer?.jetstream?.rollup_cursor;
  if (typeof cursor !== 'number' || !Number.isFinite(cursor) || cursor <= 0) return null;
  const ms = Math.min(cursor / 1000, now.getTime());
  return new Date(Math.floor(ms / HOUR_MS) * HOUR_MS);
}

export type WindowRange = {
  since: string;
  until: string;
  priorSince: string;
  priorUntil: string;
};

/** A window of `hours` ending at `end`, and the one of the same length before it. */
export function windowRange(hours: number, end: Date): WindowRange {
  const until = end.getTime();
  const since = until - hours * HOUR_MS;
  const priorSince = since - hours * HOUR_MS;
  return {
    since: new Date(since).toISOString(),
    until: new Date(until).toISOString(),
    priorSince: new Date(priorSince).toISOString(),
    priorUntil: new Date(since).toISOString(),
  };
}

/**
 * How many whole hours behind `now` the counts end: what a label needs to
 * say. Under two is UFOs keeping up, and reads as now.
 */
export function hoursBehind(end: Date, now: Date): number {
  const behind = Math.floor((now.getTime() - end.getTime()) / HOUR_MS);
  return behind < 2 ? 0 : behind;
}

/** Where a window ends, in the reader's own time: "Nov 29, 6:00 AM". */
export function formatWhen(date: Date): string {
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

const HORIZON_TTL_MS = 5 * 60 * 1000;
let cached: { at: number; value: Promise<Date> } | null = null;

/**
 * Where the counts end, asked of `/meta` once every few minutes however
 * many lists on the page want it: UFOs is run by a volunteer. Without an
 * answer it is the current hour, which is what every window was before.
 */
export function countsEnd(): Promise<Date> {
  const now = Date.now();
  if (cached && now - cached.at < HORIZON_TTL_MS) return cached.value;
  const value = fetchMeta().then((meta) => {
    const at = new Date();
    return rollupHorizon(meta, at) ?? new Date(Math.floor(at.getTime() / HOUR_MS) * HOUR_MS);
  });
  cached = { at: now, value };
  return value;
}
