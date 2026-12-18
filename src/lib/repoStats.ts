/**
 * The explorer's Stats tab, read out of a repository's whole export: how many
 * records each collection holds, how many bytes they take, and when they were
 * written. The download and the reading of the file are elsewhere (the tab's
 * hook, and carRepo.ts); this is the counting.
 *
 * Times come from record keys, as the activity calendar reads them
 * (lib/tools/activity.ts): a TID key is the moment the record was created.
 * A key that is not a TID (`self`, a name) falls back to the record's own
 * `createdAt`, which means decoding that one record; TID-keyed records are
 * never decoded. A record with neither, or with a date before atproto existed
 * or after tomorrow, is counted as undated rather than placed.
 *
 * An export holds only the records that still exist, so the timeline is when
 * the remaining records were written, not everything ever posted: a deleted
 * post or an undone like leaves nothing behind.
 *
 * Times fall into periods of the viewer's local calendar, sized to the span:
 * months for a repository older than about nine months, weeks or days for a
 * younger one, so a chart never has three columns or three hundred. Periods
 * are built from local year, month and day rather than by adding hours,
 * which would drift across a daylight-saving change.
 */

import { appOf, recordTime } from '@/lib/tools/activity';
import { CidLink, decodeCbor, type CborValue } from '@/lib/tools/cbor';
import type { RepoArchive } from '@/lib/tools/carRepo';

export type Period = 'month' | 'week' | 'day';

export type CollectionSummary = {
  nsid: string;
  /** The first two segments of the NSID, as the explorer groups collections. */
  app: string;
  records: number;
  /** Bytes the collection's record blocks take in the export. */
  bytes: number;
  /** Dated records in each of the summary's periods, by index. */
  counts: number[];
  /** Records with no usable date. */
  undated: number;
  /** Earliest and latest dated record, in epoch ms; null when none is dated. */
  first: number | null;
  last: number | null;
};

/** The same figures, added up over every collection of one app. */
export type AppSummary = Omit<CollectionSummary, 'nsid' | 'app'> & {
  app: string;
  /** How many collections the app's records are in. */
  collections: number;
};

export type RepoSummary = {
  did: string;
  /** The commit's rev: which state of the repository this describes. */
  rev: string;
  /** Size of the whole export in bytes: records, tree and commit. */
  exportBytes: number;
  records: number;
  recordBytes: number;
  undated: number;
  /** Most records first. */
  collections: CollectionSummary[];
  period: Period;
  /** Start of each period in epoch ms, oldest first. Empty when no record is dated. */
  periods: number[];
};

const DAY_MS = 86_400_000;

/**
 * Nothing in atproto is older than this: the floor `tidToDate` holds TIDs
 * to, applied here to `createdAt` as well, where a client can write any
 * date at all.
 */
export const EARLIEST_RECORD_MS = Date.UTC(2020, 0, 1);

/** A clock a little ahead is normal; a record dated next month is a mistake. */
const FUTURE_SLACK_MS = DAY_MS;

/**
 * The period that gives a span a readable number of columns: months from
 * about nine of them (nine columns and up), weeks from six (six to about
 * forty), days below that.
 */
export function choosePeriod(first: number, last: number): Period {
  const span = last - first;
  if (span >= 270 * DAY_MS) return 'month';
  if (span >= 42 * DAY_MS) return 'week';
  return 'day';
}

/** The start of the local month, week (from Monday) or day a time falls in. */
export function periodStart(ms: number, period: Period): number {
  const date = new Date(ms);
  const y = date.getFullYear();
  const m = date.getMonth();
  if (period === 'month') return new Date(y, m, 1).getTime();
  const d = date.getDate();
  if (period === 'week') return new Date(y, m, d - ((date.getDay() + 6) % 7)).getTime();
  return new Date(y, m, d).getTime();
}

function nextPeriod(start: number, period: Period): number {
  const date = new Date(start);
  const y = date.getFullYear();
  const m = date.getMonth();
  if (period === 'month') return new Date(y, m + 1, 1).getTime();
  return new Date(y, m, date.getDate() + (period === 'week' ? 7 : 1)).getTime();
}

/** Every period from the one holding `first` to the one holding `last`. */
export function periodStarts(first: number, last: number, period: Period): number[] {
  const starts: number[] = [];
  for (let start = periodStart(first, period); start <= last; start = nextPeriod(start, period)) {
    starts.push(start);
  }
  return starts;
}

/** Which period a time falls in: the last start at or before it. */
export function periodIndex(periods: readonly number[], ms: number): number {
  let lo = 0;
  let hi = periods.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (periods[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function isMap(value: CborValue): value is { [key: string]: CborValue } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Uint8Array) &&
    !(value instanceof CidLink)
  );
}

/** The `createdAt` a record block carries, read only when its key says nothing. */
function createdAtOf(block: Uint8Array | undefined): unknown {
  if (!block) return undefined;
  try {
    const value = decodeCbor(block);
    return isMap(value) ? value.createdAt : undefined;
  } catch {
    return undefined;
  }
}

function recordMs(rkey: string, block: Uint8Array | undefined): number | null {
  const fromKey = recordTime(rkey, undefined).ms;
  return fromKey ?? recordTime(rkey, createdAtOf(block)).ms;
}

/** Records read between two chances for the page to draw, as in carRepo.ts. */
const RECORDS_PER_SLICE = 20_000;

/**
 * Count an opened export. Runs a slice of records at a time with a pause in
 * between, like `openArchive`, so a repository of a few hundred thousand
 * records can be counted without freezing the page, and stopped part-way.
 */
export async function summarizeArchive(
  archive: RepoArchive,
  options: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    /** For tests: the clock "after tomorrow" is measured from. */
    now?: number;
  } = {},
): Promise<RepoSummary> {
  const latest = (options.now ?? Date.now()) + FUTURE_SLACK_MS;
  const total = archive.recordCount;
  let done = 0;
  let sinceBreak = 0;
  let first = Infinity;
  let last = -Infinity;

  // First pass: each record's time and size. Times are kept per collection
  // (NaN for undated) until the span, and so the periods, are known.
  const working: { nsid: string; times: Float64Array; bytes: number; undated: number }[] = [];
  for (const collection of archive.collections) {
    const times = new Float64Array(collection.rkeys.length);
    let bytes = 0;
    let undated = 0;
    for (let i = 0; i < collection.rkeys.length; i++) {
      const block = archive.car.blocks.get(collection.cids[i]);
      if (block) bytes += block.length;
      const ms = recordMs(collection.rkeys[i], block);
      if (ms === null || ms < EARLIEST_RECORD_MS || ms > latest) {
        times[i] = NaN;
        undated++;
      } else {
        times[i] = ms;
        if (ms < first) first = ms;
        if (ms > last) last = ms;
      }
      done++;
      if (++sinceBreak >= RECORDS_PER_SLICE) {
        sinceBreak = 0;
        options.onProgress?.(done, total);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (options.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      }
    }
    working.push({ nsid: collection.nsid, times, bytes, undated });
  }

  const dated = first <= last;
  const period = dated ? choosePeriod(first, last) : 'month';
  const periods = dated ? periodStarts(first, last, period) : [];

  // Second pass: into the periods.
  const collections: CollectionSummary[] = working.map(({ nsid, times, bytes, undated }) => {
    const counts = new Array<number>(periods.length).fill(0);
    let cFirst: number | null = null;
    let cLast: number | null = null;
    for (const ms of times) {
      if (Number.isNaN(ms)) continue;
      counts[periodIndex(periods, ms)]++;
      if (cFirst === null || ms < cFirst) cFirst = ms;
      if (cLast === null || ms > cLast) cLast = ms;
    }
    return { nsid, app: appOf(nsid), records: times.length, bytes, counts, undated, first: cFirst, last: cLast };
  });
  collections.sort((a, b) => b.records - a.records || (a.nsid < b.nsid ? -1 : 1));

  return {
    did: archive.commit.did,
    rev: archive.commit.rev,
    exportBytes: archive.car.size,
    records: done,
    recordBytes: collections.reduce((sum, c) => sum + c.bytes, 0),
    undated: collections.reduce((sum, c) => sum + c.undated, 0),
    collections,
    period,
    periods,
  };
}

/** The collections added up by app, most records first. */
export function appsOf(summary: RepoSummary): AppSummary[] {
  const byApp = new Map<string, AppSummary>();
  for (const c of summary.collections) {
    const app = byApp.get(c.app);
    if (!app) {
      byApp.set(c.app, {
        app: c.app,
        records: c.records,
        bytes: c.bytes,
        counts: [...c.counts],
        undated: c.undated,
        first: c.first,
        last: c.last,
        collections: 1,
      });
      continue;
    }
    app.records += c.records;
    app.bytes += c.bytes;
    app.undated += c.undated;
    app.collections += 1;
    c.counts.forEach((count, i) => (app.counts[i] += count));
    if (c.first !== null && (app.first === null || c.first < app.first)) app.first = c.first;
    if (c.last !== null && (app.last === null || c.last > app.last)) app.last = c.last;
  }
  return [...byApp.values()].sort((a, b) => b.records - a.records || (a.app < b.app ? -1 : 1));
}

/** Dated records in each period, across the given collections. */
export function periodTotals(rows: readonly { counts: readonly number[] }[], length: number): number[] {
  const totals = new Array<number>(length).fill(0);
  for (const row of rows) row.counts.forEach((count, i) => (totals[i] += count));
  return totals;
}
