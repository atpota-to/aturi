/**
 * What a repository's whole export says, for the explorer's Stats and Blobs
 * tabs. The download and the reading of the file are elsewhere (the tabs'
 * hook, and carRepo.ts); this is the counting, in two steps:
 *
 *   indexArchive  reads the opened export once: each record's time and size
 *                 by collection, the blobs the records point to, and a few
 *                 facts about each Bluesky post. This is all that is kept
 *                 once the export itself is let go.
 *   summarize     counts the index for the charts, over the repository's
 *                 whole life or one year of it. Cheap enough to run again
 *                 each time the year changes.
 *
 * Times come from record keys, as the activity calendar reads them
 * (lib/tools/activity.ts): a TID key is the moment the record was created.
 * A key that is not a TID (`self`, a name) falls back to the record's own
 * `createdAt`, which means decoding that one record. Most records are never
 * decoded: only those without a TID key, Bluesky posts (for the posting
 * breakdown), and records whose bytes mention a blob.
 *
 * The timeline runs over the account's life. A record dated before the
 * account was created (its DID's first PLC operation) wasn't written then:
 * it was copied in from somewhere else, a mirror of another service or an
 * import, and kept the original's date. Those are counted apart, as are
 * dates past tomorrow and records with no date at all, rather than
 * stretching the timeline years back. A did:web has no creation date, so
 * only the floor of atproto itself applies to it.
 *
 * An export holds only the records that still exist, so the timeline is when
 * the remaining records were written, not everything ever posted: a deleted
 * post or an undone like leaves nothing behind.
 *
 * Times fall into periods of the viewer's local calendar, sized to the span:
 * months for a repository older than about nine months, weeks or days for a
 * younger one (and for a single year, weeks), so a chart never has three
 * columns or three hundred. Periods are built from local year, month and
 * day rather than by adding hours, which would drift across a
 * daylight-saving change.
 */

import { appOf, recordTime } from '@/lib/tools/activity';
import { CidLink, decodeCbor, type CborValue } from '@/lib/tools/cbor';
import type { RepoArchive } from '@/lib/tools/carRepo';

export type Period = 'month' | 'week' | 'day';

const DAY_MS = 86_400_000;

/**
 * Nothing in atproto is older than this: the floor `tidToDate` holds TIDs
 * to, applied here to `createdAt` as well, where a client can write any
 * date at all.
 */
export const EARLIEST_RECORD_MS = Date.UTC(2020, 0, 1);

/** A clock a little ahead is normal; a record dated next month is a mistake. */
const FUTURE_SLACK_MS = DAY_MS;

/* -------------------------------------------------------------------------- *
 * Periods
 * -------------------------------------------------------------------------- */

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

/* -------------------------------------------------------------------------- *
 * The index
 * -------------------------------------------------------------------------- */

export type CollectionIndex = {
  nsid: string;
  /** The first two segments of the NSID, as the explorer groups collections. */
  app: string;
  /** Each record's time in epoch ms; NaN for a record that carries none. */
  times: Float64Array;
  /** Each record's block size in bytes. */
  sizes: Uint32Array;
};

/** One blob some record points to. */
export type BlobRef = {
  cid: string;
  mimeType: string;
  /** Bytes, as the record that points to it says. */
  size: number;
  /** The earliest record found pointing to it. */
  collection: string;
  rkey: string;
  /** That record's time; NaN when it carries none. */
  ms: number;
  /** The `alt` text written beside it, where the record has one. */
  alt: string | null;
  /** How many records point to it. */
  refs: number;
};

/** Bits of `PostFacts.embeds`. */
export const POST_QUOTE = 1;
export const POST_IMAGES = 2;
export const POST_VIDEO = 4;
export const POST_LINK = 8;

/** Kinds in `PostFacts.kind`. */
export const POST_NEW = 0;
export const POST_REPLY = 1;
/** A reply to one of the account's own posts: a thread carried on. */
export const POST_THREAD = 2;

/** What the posting breakdown needs of each Bluesky post, a column a fact. */
export type PostFacts = {
  count: number;
  times: Float64Array;
  kind: Uint8Array;
  /** POST_QUOTE | POST_IMAGES | POST_VIDEO | POST_LINK. */
  embeds: Uint8Array;
  /** Images attached, and how many of them carry alt text. */
  images: Uint8Array;
  alts: Uint8Array;
  /** Length in graphemes, as Bluesky's 300-character limit counts it. */
  chars: Uint16Array;
  words: Uint16Array;
};

export type RepoIndex = {
  did: string;
  /** The commit's rev: which state of the repository this describes. */
  rev: string;
  /** Size of the whole export in bytes: records, tree and commit. */
  exportBytes: number;
  /** When the account was created, in epoch ms; null when unknown. */
  created: number | null;
  records: number;
  collections: CollectionIndex[];
  /** Newest first; blobs whose record has no date last. */
  blobs: BlobRef[];
  /** Null when the repository has no Bluesky posts. */
  posts: PostFacts | null;
};

const POST_COLLECTION = 'app.bsky.feed.post';

function isMap(value: CborValue | undefined): value is { [key: string]: CborValue } {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Uint8Array) &&
    !(value instanceof CidLink)
  );
}

function decode(block: Uint8Array): CborValue | undefined {
  try {
    return decodeCbor(block);
  } catch {
    return undefined;
  }
}

/** `blob` as a CBOR text string: what `$type: 'blob'` writes into a block. */
const BLOB_TEXT = [0x64, 0x62, 0x6c, 0x6f, 0x62];

/**
 * Whether a record's bytes could hold a blob, without decoding them. Most
 * records (likes, follows) can't, and this skips them.
 */
function mentionsBlob(block: Uint8Array): boolean {
  const end = block.length - BLOB_TEXT.length;
  outer: for (let i = 0; i <= end; i++) {
    if (block[i] !== BLOB_TEXT[0]) continue;
    for (let j = 1; j < BLOB_TEXT.length; j++) if (block[i + j] !== BLOB_TEXT[j]) continue outer;
    return true;
  }
  return false;
}

type FoundBlob = { cid: string; mimeType: string; size: number; alt: string | null };

/**
 * Every blob in a record, with the `alt` text of the object holding it: an
 * image in a post is `{ alt, image: blob }`. Only the current blob shape,
 * which says how large it is; the legacy one (a bare `cid`) doesn't.
 */
function blobsIn(value: CborValue, alt: string | null, out: FoundBlob[], depth = 0) {
  if (depth > 32) return;
  if (Array.isArray(value)) {
    for (const item of value) blobsIn(item, alt, out, depth + 1);
    return;
  }
  if (!isMap(value)) return;
  if (
    value.$type === 'blob' &&
    value.ref instanceof CidLink &&
    typeof value.mimeType === 'string' &&
    typeof value.size === 'number'
  ) {
    out.push({ cid: value.ref.toString(), mimeType: value.mimeType, size: value.size, alt });
    return;
  }
  const own = typeof value.alt === 'string' && value.alt.trim() ? value.alt.trim() : null;
  for (const key in value) blobsIn(value[key], own, out, depth + 1);
}

const graphemes =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function lengthOf(text: string): number {
  if (!graphemes) return Array.from(text).length;
  let count = 0;
  const segments = graphemes.segment(text)[Symbol.iterator]();
  while (!segments.next().done) count++;
  return count;
}

function uriOf(value: CborValue | undefined): string | null {
  return isMap(value) && typeof value.uri === 'string' ? value.uri : null;
}

/** The posting breakdown's facts about one post. */
function factsOf(value: CborValue | undefined, did: string) {
  const post = isMap(value) ? value : {};
  const text = typeof post.text === 'string' ? post.text : '';
  const parent = isMap(post.reply) ? uriOf(post.reply.parent) : null;
  const kind = parent === null ? POST_NEW : parent.startsWith(`at://${did}/`) ? POST_THREAD : POST_REPLY;

  let embeds = 0;
  let images = 0;
  let alts = 0;
  const embed = isMap(post.embed) ? post.embed : null;
  if (embed) {
    const type = embed.$type;
    const quoted =
      type === 'app.bsky.embed.record'
        ? uriOf(embed.record)
        : type === 'app.bsky.embed.recordWithMedia' && isMap(embed.record)
          ? uriOf(embed.record.record)
          : null;
    if (quoted?.includes(`/${POST_COLLECTION}/`)) embeds |= POST_QUOTE;
    const media = type === 'app.bsky.embed.recordWithMedia' ? embed.media : embed;
    const mediaType = isMap(media) ? media.$type : null;
    if (mediaType === 'app.bsky.embed.images' && isMap(media) && Array.isArray(media.images)) {
      embeds |= POST_IMAGES;
      for (const image of media.images) {
        if (!isMap(image)) continue;
        images++;
        if (typeof image.alt === 'string' && image.alt.trim()) alts++;
      }
    } else if (mediaType === 'app.bsky.embed.video') {
      embeds |= POST_VIDEO;
    } else if (mediaType === 'app.bsky.embed.external') {
      embeds |= POST_LINK;
    }
  }
  return {
    kind,
    embeds,
    images: Math.min(images, 255),
    alts: Math.min(alts, 255),
    chars: Math.min(lengthOf(text), 65_535),
    words: Math.min(text.match(/\S+/g)?.length ?? 0, 65_535),
  };
}

/** Records read between two chances for the page to draw, as in carRepo.ts. */
const RECORDS_PER_SLICE = 10_000;

/**
 * Read an opened export into its index. Runs a slice of records at a time
 * with a pause in between, like `openArchive`, so a repository of a few
 * hundred thousand records can be read without freezing the page, and
 * stopped part-way.
 */
export async function indexArchive(
  archive: RepoArchive,
  options: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
    /** When the account was created, if known. */
    created?: number | null;
  } = {},
): Promise<RepoIndex> {
  const did = archive.commit.did;
  const total = archive.recordCount;
  let done = 0;
  let sinceBreak = 0;

  const collections: CollectionIndex[] = [];
  const blobs = new Map<string, BlobRef>();
  const found: FoundBlob[] = [];
  const postCount = archive.collections.find((c) => c.nsid === POST_COLLECTION)?.rkeys.length ?? 0;
  const posts: PostFacts | null =
    postCount > 0
      ? {
          count: 0,
          times: new Float64Array(postCount),
          kind: new Uint8Array(postCount),
          embeds: new Uint8Array(postCount),
          images: new Uint8Array(postCount),
          alts: new Uint8Array(postCount),
          chars: new Uint16Array(postCount),
          words: new Uint16Array(postCount),
        }
      : null;

  for (const collection of archive.collections) {
    const n = collection.rkeys.length;
    const times = new Float64Array(n);
    const sizes = new Uint32Array(n);
    const isPost = collection.nsid === POST_COLLECTION;
    for (let i = 0; i < n; i++) {
      const rkey = collection.rkeys[i];
      const block = archive.car.blocks.get(collection.cids[i]);
      if (block) sizes[i] = block.length;

      const fromKey = recordTime(rkey, undefined).ms;
      const value = block && (fromKey === null || isPost || mentionsBlob(block)) ? decode(block) : undefined;
      const ms = fromKey ?? recordTime(rkey, isMap(value) ? value.createdAt : undefined).ms;
      times[i] = ms ?? NaN;

      if (value !== undefined) {
        found.length = 0;
        blobsIn(value, null, found);
        for (const blob of found) {
          const seen = blobs.get(blob.cid);
          if (!seen) {
            blobs.set(blob.cid, { ...blob, collection: collection.nsid, rkey, ms: times[i], refs: 1 });
            continue;
          }
          seen.refs++;
          seen.alt ??= blob.alt;
          if (!Number.isNaN(times[i]) && (Number.isNaN(seen.ms) || times[i] < seen.ms)) {
            seen.collection = collection.nsid;
            seen.rkey = rkey;
            seen.ms = times[i];
          }
        }
      }
      if (isPost && posts) {
        const facts = factsOf(value, did);
        const at = posts.count++;
        posts.times[at] = times[i];
        posts.kind[at] = facts.kind;
        posts.embeds[at] = facts.embeds;
        posts.images[at] = facts.images;
        posts.alts[at] = facts.alts;
        posts.chars[at] = facts.chars;
        posts.words[at] = facts.words;
      }

      done++;
      if (++sinceBreak >= RECORDS_PER_SLICE) {
        sinceBreak = 0;
        options.onProgress?.(done, total);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        if (options.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      }
    }
    collections.push({ nsid: collection.nsid, app: appOf(collection.nsid), times, sizes });
  }

  const sortedBlobs = [...blobs.values()].sort((a, b) => {
    const at = Number.isNaN(a.ms) ? -Infinity : a.ms;
    const bt = Number.isNaN(b.ms) ? -Infinity : b.ms;
    return bt - at || (a.cid < b.cid ? -1 : 1);
  });

  return {
    did,
    rev: archive.commit.rev,
    exportBytes: archive.car.size,
    created: options.created ?? null,
    records: done,
    collections,
    blobs: sortedBlobs,
    posts,
  };
}

/* -------------------------------------------------------------------------- *
 * The summary
 * -------------------------------------------------------------------------- */

export type CollectionSummary = {
  nsid: string;
  app: string;
  records: number;
  /** Bytes the collection's record blocks take in the export. */
  bytes: number;
  /** Records in each of the summary's periods, by index. */
  counts: number[];
  /** Records the timeline leaves out: no date, or one outside the account's life. */
  undated: number;
  /** Earliest and latest record on the timeline, in epoch ms; null when none is. */
  first: number | null;
  last: number | null;
};

/** The same figures, added up over every collection of one app. */
export type AppSummary = Omit<CollectionSummary, 'nsid' | 'app'> & {
  app: string;
  /** How many collections the app's records are in. */
  collections: number;
};

/** How many apps and collections had been written to by the end of each period. */
export type Footprint = {
  apps: number[];
  collections: number[];
  /** What was written to for the first time in each period. */
  newApps: string[][];
  newCollections: string[][];
};

export type MediaKind = 'image' | 'video' | 'audio' | 'other';

export type MediaSummary = {
  blobs: number;
  bytes: number;
  /** Most bytes first; kinds with nothing left out. */
  kinds: { kind: MediaKind; blobs: number; bytes: number }[];
  /** Where the blobs are pointed to from, most bytes first. */
  collections: { nsid: string; app: string; blobs: number; bytes: number }[];
};

export type PostSummary = {
  posts: number;
  newPosts: number;
  replies: number;
  threads: number;
  quotes: number;
  withImages: number;
  withVideo: number;
  withLinks: number;
  textOnly: number;
  words: number;
  medianChars: number;
  /** Posts within five characters of the 300 Bluesky allows. */
  nearLimit: number;
  images: number;
  alts: number;
  /** Images and alt text by year, over the whole life whatever the view. */
  altByYear: { year: number; images: number; alts: number }[];
};

export type RepoSummary = {
  did: string;
  rev: string;
  exportBytes: number;
  created: number | null;
  /** The year counted, or null for the repository's whole life. */
  year: number | null;
  /** Records counted: every one for the whole life, those placed in the year for one year. */
  records: number;
  recordBytes: number;
  /** Records on the timeline. */
  placed: number;
  /** Over the whole life only: records with no date, dated before the account, or after tomorrow. */
  undated: number;
  early: number;
  late: number;
  /** Where the early records are, most first. */
  earlyIn: { nsid: string; count: number }[];
  /** Most records first. A year leaves out the collections it has nothing in. */
  collections: CollectionSummary[];
  period: Period;
  /** Start of each period in epoch ms, oldest first. Empty when nothing is on the timeline. */
  periods: number[];
  footprint: Footprint;
  media: MediaSummary;
  /** Null when there are no Bluesky posts to count. */
  posts: PostSummary | null;
};

/** The earliest time a record of this account can really have been written. */
function floorOf(created: number | null): number {
  return created === null ? EARLIEST_RECORD_MS : Math.max(EARLIEST_RECORD_MS, created - DAY_MS);
}

/** The local years that have records on the timeline, oldest first. */
export function yearsOf(index: RepoIndex, now = Date.now()): number[] {
  const floor = floorOf(index.created);
  const latest = now + FUTURE_SLACK_MS;
  const years = new Set<number>();
  for (const c of index.collections) {
    for (const ms of c.times) if (ms >= floor && ms <= latest) years.add(new Date(ms).getFullYear());
  }
  return [...years].sort((a, b) => a - b);
}

export function mediaKindOf(mimeType: string): MediaKind {
  const major = mimeType.split('/')[0];
  return major === 'image' || major === 'video' || major === 'audio' ? major : 'other';
}

/**
 * Count the index for the charts: over the whole life, or over `year`
 * (a local calendar year) when given.
 */
export function summarize(index: RepoIndex, options: { year?: number | null; now?: number } = {}): RepoSummary {
  const year = options.year ?? null;
  const floor = floorOf(index.created);
  const latest = (options.now ?? Date.now()) + FUTURE_SLACK_MS;
  const from = year === null ? floor : Math.max(floor, new Date(year, 0, 1).getTime());
  const until = year === null ? latest : Math.min(latest, new Date(year + 1, 0, 1).getTime() - 1);
  const inView = (ms: number) => ms >= from && ms <= until;

  // The span, and what lies outside the account's life.
  let first = Infinity;
  let last = -Infinity;
  let undated = 0;
  let early = 0;
  let late = 0;
  const earlyBy = new Map<string, number>();
  for (const c of index.collections) {
    for (const ms of c.times) {
      if (Number.isNaN(ms)) undated++;
      else if (ms < floor) {
        early++;
        earlyBy.set(c.nsid, (earlyBy.get(c.nsid) ?? 0) + 1);
      } else if (ms > latest) late++;
      else if (inView(ms)) {
        if (ms < first) first = ms;
        if (ms > last) last = ms;
      }
    }
  }
  const dated = first <= last;
  const period: Period = !dated
    ? 'month'
    : year === null
      ? choosePeriod(first, last)
      : last - first >= 42 * DAY_MS
        ? 'week'
        : 'day';
  const periods = dated ? periodStarts(first, last, period) : [];

  // Each collection, in the view.
  let placed = 0;
  let recordBytes = 0;
  const collections: CollectionSummary[] = [];
  for (const c of index.collections) {
    const counts = new Array<number>(periods.length).fill(0);
    let records = 0;
    let bytes = 0;
    let left = 0;
    let cFirst: number | null = null;
    let cLast: number | null = null;
    for (let i = 0; i < c.times.length; i++) {
      const ms = c.times[i];
      if (Number.isNaN(ms) || ms < floor || ms > latest) {
        if (year === null) {
          records++;
          bytes += c.sizes[i];
          left++;
        }
        continue;
      }
      if (!inView(ms)) continue;
      records++;
      bytes += c.sizes[i];
      counts[periodIndex(periods, ms)]++;
      if (cFirst === null || ms < cFirst) cFirst = ms;
      if (cLast === null || ms > cLast) cLast = ms;
    }
    if (records === 0 && year !== null) continue;
    placed += records - left;
    recordBytes += bytes;
    collections.push({ nsid: c.nsid, app: c.app, records, bytes, counts, undated: left, first: cFirst, last: cLast });
  }
  collections.sort((a, b) => b.records - a.records || (a.nsid < b.nsid ? -1 : 1));

  return {
    did: index.did,
    rev: index.rev,
    exportBytes: index.exportBytes,
    created: index.created,
    year,
    records: collections.reduce((sum, c) => sum + c.records, 0),
    recordBytes,
    placed,
    undated: year === null ? undated : 0,
    early: year === null ? early : 0,
    late: year === null ? late : 0,
    earlyIn: [...earlyBy.entries()]
      .map(([nsid, count]) => ({ nsid, count }))
      .sort((a, b) => b.count - a.count || (a.nsid < b.nsid ? -1 : 1)),
    collections,
    period,
    periods,
    footprint: footprintOf(index, periods, period, floor, latest),
    media: mediaOf(index, year === null ? null : (ms) => inView(ms)),
    posts: postsOf(index, year === null ? null : (ms) => inView(ms), floor, latest),
  };
}

/**
 * When each app and collection was first written to, over the whole life,
 * laid over the view's periods: what came before them is the starting
 * count, and what comes after them isn't counted.
 */
function footprintOf(
  index: RepoIndex,
  periods: readonly number[],
  period: Period,
  floor: number,
  latest: number,
): Footprint {
  const n = periods.length;
  const footprint: Footprint = {
    apps: new Array<number>(n).fill(0),
    collections: new Array<number>(n).fill(0),
    newApps: Array.from({ length: n }, () => []),
    newCollections: Array.from({ length: n }, () => []),
  };
  if (n === 0) return footprint;

  const firstOfCollection = new Map<string, number>();
  const firstOfApp = new Map<string, number>();
  for (const c of index.collections) {
    let first = Infinity;
    for (const ms of c.times) if (ms >= floor && ms <= latest && ms < first) first = ms;
    if (first === Infinity) continue;
    firstOfCollection.set(c.nsid, first);
    firstOfApp.set(c.app, Math.min(firstOfApp.get(c.app) ?? Infinity, first));
  }
  const end = nextPeriod(periods[n - 1], period);
  const lay = (firsts: Map<string, number>, totals: number[], added: string[][]) => {
    let before = 0;
    const sorted = [...firsts.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    for (const [name, ms] of sorted) {
      if (ms < periods[0]) before++;
      else if (ms < end) added[periodIndex(periods, ms)].push(name);
    }
    let running = before;
    for (let i = 0; i < n; i++) {
      running += added[i].length;
      totals[i] = running;
    }
  };
  lay(firstOfApp, footprint.apps, footprint.newApps);
  lay(firstOfCollection, footprint.collections, footprint.newCollections);
  return footprint;
}

/** The blobs records point to, all of them or those whose record falls in the view. */
function mediaOf(index: RepoIndex, inView: ((ms: number) => boolean) | null): MediaSummary {
  const kinds = new Map<MediaKind, { kind: MediaKind; blobs: number; bytes: number }>();
  const collections = new Map<string, { nsid: string; app: string; blobs: number; bytes: number }>();
  let blobs = 0;
  let bytes = 0;
  for (const blob of index.blobs) {
    if (inView && (Number.isNaN(blob.ms) || !inView(blob.ms))) continue;
    blobs++;
    bytes += blob.size;
    const kind = mediaKindOf(blob.mimeType);
    const k = kinds.get(kind) ?? { kind, blobs: 0, bytes: 0 };
    k.blobs++;
    k.bytes += blob.size;
    kinds.set(kind, k);
    const c = collections.get(blob.collection) ?? { nsid: blob.collection, app: appOf(blob.collection), blobs: 0, bytes: 0 };
    c.blobs++;
    c.bytes += blob.size;
    collections.set(blob.collection, c);
  }
  const byBytes = <T extends { bytes: number; blobs: number }>(a: T, b: T) => b.bytes - a.bytes || b.blobs - a.blobs;
  return {
    blobs,
    bytes,
    kinds: [...kinds.values()].sort(byBytes),
    collections: [...collections.values()].sort(byBytes),
  };
}

/** The posting breakdown, over all posts or those in the view. */
function postsOf(
  index: RepoIndex,
  inView: ((ms: number) => boolean) | null,
  floor: number,
  latest: number,
): PostSummary | null {
  const facts = index.posts;
  if (!facts || facts.count === 0) return null;
  const summary: PostSummary = {
    posts: 0,
    newPosts: 0,
    replies: 0,
    threads: 0,
    quotes: 0,
    withImages: 0,
    withVideo: 0,
    withLinks: 0,
    textOnly: 0,
    words: 0,
    medianChars: 0,
    nearLimit: 0,
    images: 0,
    alts: 0,
    altByYear: [],
  };
  const lengths: number[] = [];
  const byYear = new Map<number, { year: number; images: number; alts: number }>();
  for (let i = 0; i < facts.count; i++) {
    const ms = facts.times[i];
    const placed = ms >= floor && ms <= latest;
    if (placed && facts.images[i] > 0) {
      const y = new Date(ms).getFullYear();
      const entry = byYear.get(y) ?? { year: y, images: 0, alts: 0 };
      entry.images += facts.images[i];
      entry.alts += facts.alts[i];
      byYear.set(y, entry);
    }
    if (inView && !(placed && inView(ms))) continue;
    summary.posts++;
    const kind = facts.kind[i];
    if (kind === POST_NEW) summary.newPosts++;
    else if (kind === POST_THREAD) summary.threads++;
    else summary.replies++;
    const embeds = facts.embeds[i];
    if (embeds & POST_QUOTE) summary.quotes++;
    if (embeds & POST_IMAGES) summary.withImages++;
    if (embeds & POST_VIDEO) summary.withVideo++;
    if (embeds & POST_LINK) summary.withLinks++;
    if (embeds === 0) summary.textOnly++;
    summary.words += facts.words[i];
    summary.images += facts.images[i];
    summary.alts += facts.alts[i];
    lengths.push(facts.chars[i]);
    if (facts.chars[i] >= 295) summary.nearLimit++;
  }
  if (summary.posts === 0) return null;
  lengths.sort((a, b) => a - b);
  const mid = lengths.length >> 1;
  summary.medianChars = lengths.length % 2 ? lengths[mid] : Math.round((lengths[mid - 1] + lengths[mid]) / 2);
  summary.altByYear = [...byYear.values()].sort((a, b) => a.year - b.year);
  return summary;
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

/** Records in each period, across the given collections. */
export function periodTotals(rows: readonly { counts: readonly number[] }[], length: number): number[] {
  const totals = new Array<number>(length).fill(0);
  for (const row of rows) row.counts.forEach((count, i) => (totals[i] += count));
  return totals;
}
