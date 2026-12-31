/**
 * Lexicon-ecosystem tools: what the network is doing beyond any one app,
 * via microcosm's UFOs API, plus published-schema lookup through the
 * standard `_lexicon` DNS authority method, and the two together: how often
 * records set each field a schema declares.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  fetchCollections,
  fetchCollectionStatsResult,
  fetchRecentRecordsResult,
  fetchTimeseries,
  searchLexiconsResult,
} from '@/utils/ufos/client';
import {
  findMovers,
  findNewLexicons,
  percentChange,
  sampleRecordAccounts,
  statsInBatches,
  UFOS_HISTORY_BEGINS,
  type Direction,
} from '@/lib/lexiconTrends';
import {
  declaredRecordFields,
  fieldReport,
  measureFieldUsage,
  mergeSamples,
  type SampledRecord,
} from '@/lib/lexiconFieldUsage';
import { collectJetstream } from '@/lib/mcp/tools/jetstream';
import { summarizeLexicon } from '@/lib/lexiconSchema';
import { WINDOWS, type Window } from '@/utils/ufos/windows';
import { countsEnd, windowRange } from '@/utils/ufos/horizon';
import type { CollectionOrder, JustCount } from '@/utils/ufos/config';
import { lexiconPathFor, publisherForNsid, schemaPathFor } from '@/utils/ufos/nsid';
import { lexiconAuthorityDomain, resolveLexiconDid } from '@/utils/atproto/spaceLexicon';
import { resolveHandle } from '@/utils/atproto/identity';
import { getRecordByUri } from '@/utils/atproto/slingshot';
import { getRecord as getPdsRecord } from '@/utils/atproto/pdsClient';
import { isValidNsid } from '@/utils/atproto/spaceUri';
import { toAtUri } from '@/utils/atproto/urls';
import { McpToolError } from '@/lib/mcp/errors';
import { resolveGuardedIdentity } from '@/lib/mcp/identityResolve';
import { toolHandler, exploreLink, recordLink, siteLink, READ_ONLY } from '@/lib/mcp/respond';

const SCHEMA_COLLECTION = 'com.atproto.lexicon.schema';
/** Serialized schema budget; whole lexicon documents can run to megabytes. */
const MAX_SCHEMA_BYTES = 48_000;

const nsidSchema = z
  .string()
  .min(1)
  .max(512)
  .describe('A collection NSID, e.g. app.bsky.feed.post or com.whtwnd.blog.entry.');

const windowSchema = z
  .enum(['1d', '7d', '30d'])
  .optional()
  .describe('Time window; default varies by tool.');

function assertNsid(nsid: string): void {
  if (!isValidNsid(nsid)) {
    throw new McpToolError(
      'invalid_parameter',
      `"${nsid}" is not a valid NSID`,
      'Expected a reverse-domain name like app.bsky.feed.post. search_lexicons finds NSIDs from free text.',
    );
  }
}

function change(now: JustCount, before: JustCount) {
  return {
    creates: percentChange(now.creates ?? 0, before.creates ?? 0),
    didsEstimate: percentChange(now.dids_estimate ?? 0, before.dids_estimate ?? 0),
  };
}

type PublishedSchema =
  | { status: 'no_authority'; domain: string | null; publisher: string }
  | { status: 'unpublished'; did: string; resolvedVia: string }
  | { status: 'found'; did: string; resolvedVia: string; record: { uri: string; cid: string; value: unknown } };

/**
 * The schema record for an NSID. Authority resolution: the DNS method is the
 * spec; the reversed-NSID handle convention catches publishers who
 * registered the handle but never added the TXT record.
 */
export async function findPublishedSchema(nsid: string): Promise<PublishedSchema> {
  const domain = lexiconAuthorityDomain(nsid);
  let did = domain ? await resolveLexiconDid(domain) : null;
  let resolvedVia = did ? '_lexicon DNS' : null;
  if (!did) {
    did = await resolveHandle(publisherForNsid(nsid));
    if (did) resolvedVia = 'publisher handle convention';
  }
  if (!did || !resolvedVia) return { status: 'no_authority', domain, publisher: publisherForNsid(nsid) };

  const uri = toAtUri({ did, collection: SCHEMA_COLLECTION, rkey: nsid });
  let record = await getRecordByUri(uri);
  if (!record) {
    // Slingshot misses new or rarely-read records; the authority's own
    // PDS is the source of truth before declaring the schema unpublished.
    try {
      const bundle = await resolveGuardedIdentity(did);
      record = await getPdsRecord(bundle.pds, { repo: did, collection: SCHEMA_COLLECTION, rkey: nsid });
    } catch {
      record = null;
    }
  }
  if (!record) return { status: 'unpublished', did, resolvedVia };
  return { status: 'found', did, resolvedVia, record };
}

/**
 * The Jetstream window get_lexicon_field_usage can add: as long as
 * sample_jetstream's, and with the schema lookup beside it, inside the tool
 * budget. A run on a busy lexicon ends at the record cap first.
 */
const USAGE_JETSTREAM_MAX_SECONDS = 15;
const USAGE_JETSTREAM_MAX_RECORDS = 1000;
const USAGE_JETSTREAM_MAX_BYTES = 4_000_000;

/** A share to three places, the precision a sample of a few dozen records can carry and then some. */
function share(records: number, of: number): number | null {
  return of > 0 ? Math.round((records / of) * 1000) / 1000 : null;
}

function counts(entry: JustCount) {
  return {
    creates: entry.creates ?? 0,
    updates: entry.updates ?? 0,
    deletes: entry.deletes ?? 0,
    didsEstimate: entry.dids_estimate ?? 0,
  };
}

export function registerLexiconTools(server: McpServer): void {
  server.registerTool(
    'list_trending_lexicons',
    {
      title: 'Trending lexicons',
      description:
        'You want the network pulse: which lexicons (record types, i.e. apps) saw the most ' +
        'activity in a window, ranked by records created or by distinct accounts. Set compare to ' +
        'add each one\'s counts in the window before (this week against last, for 7d) and the ' +
        'percent change. This is how you discover what exists in the Atmosphere beyond Bluesky; ' +
        'follow up with sample_recent_records on anything unfamiliar.',
      // No cursor, and that is upstream's rule rather than an omission: the
      // UFOs /collections endpoint answers `cursor` alongside `order` with
      // "`cursor` is mutually exclusive with `order`. ordered results cannot
      // be paged", and returns no cursor at all on an ordered response. This
      // is a ranked top-N; `limit` is the only way to widen it.
      inputSchema: z.object({
        window: windowSchema,
        sort: z
          .enum(['records-created', 'dids-estimate'])
          .optional()
          .describe('Rank by record volume (default) or by distinct accounts.'),
        limit: z.number().int().min(1).max(50).optional().describe('Default 20.'),
        compare: z
          .boolean()
          .optional()
          .describe('Add counts for the previous window of the same length, and the change. Default false.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ window, sort, limit, compare }) => {
      const win: Window = window ?? '1d';
      // Windows end where UFOs' counts do (src/utils/ufos/horizon.ts): the
      // hours after that read as zero until it rolls them up, which made a
      // window ending now look like a fall against the one before it.
      const range = windowRange(WINDOWS[win].hours, await countsEnd());
      const { since, until } = range;
      const { collections, failed } = await fetchCollections({
        order: (sort ?? 'records-created') as CollectionOrder,
        since,
        until,
        limit: limit ?? 20,
      });
      if (failed) {
        throw new McpToolError(
          'upstream_error',
          'The UFOs lexicon-stats service is unavailable',
          'Safe to retry; if it persists, ufos-api.microcosm.blue is down.',
        );
      }

      // The ranked listing reads low. In October 2026, 22 of the top 50 by
      // accounts over 7d were more than 1% under what /collections/stats and
      // the unordered listing both report for the same window, one by 32%,
      // and aligning the window to the hour or the day did not change that.
      // So the counts shown come from stats, the rows are re-sorted by them,
      // and the ranked listing only chooses which lexicons appear. Comparing
      // its numbers with stats for the window before would also have
      // invented changes.
      const nsids = collections.map((c) => c.nsid);
      const [current, previous] = await Promise.all([
        statsInBatches(nsids, since, until),
        compare ? statsInBatches(nsids, range.priorSince, range.priorUntil) : null,
      ]);
      if (compare && (!current || !previous)) {
        throw new McpToolError(
          'upstream_error',
          'The UFOs lexicon-stats service is unavailable',
          'Retry shortly, or call without compare; a missing window would read as a change to or from zero.',
        );
      }
      const metric = sort === 'dids-estimate' ? 'dids_estimate' : 'creates';
      const rows = collections
        .map((c) => ({ nsid: c.nsid, now: current?.get(c.nsid) ?? c, before: previous?.get(c.nsid) }))
        .sort((a, b) => (b.now[metric] ?? 0) - (a.now[metric] ?? 0));
      const links = { explore: exploreLink('/lexicons') };

      if (!compare) {
        return {
          window: win,
          countsUntil: until,
          sort: sort ?? 'records-created',
          // Without stats the ranked listing is still a ranking, so this
          // answers with its numbers rather than failing a call that worked
          // before the correction existed.
          ...(current
            ? {}
            : { note: 'Counts are from the UFOs ranked listing, which can read low; /collections/stats did not answer.' }),
          lexicons: rows.map(({ nsid, now }) => ({ nsid, ...counts(now) })),
          links,
        };
      }
      return {
        window: win,
        countsUntil: until,
        sort: sort ?? 'records-created',
        comparedWith: { since: range.priorSince, until: range.priorUntil },
        lexicons: rows.map(({ nsid, now, before }) => ({
          nsid,
          ...counts(now),
          previous: before ? counts(before) : null,
          change: before ? change(now, before) : null,
        })),
        links,
      };
    }),
  );

  server.registerTool(
    'list_new_lexicons',
    {
      title: 'New lexicons',
      description:
        'You want what is new in the Atmosphere: lexicons (record types) UFOs saw for the first ' +
        'time in a window, used by at least minAccounts accounts. This answers "what launched this ' +
        'week?", which list_trending_lexicons cannot: established types fill its top-N. Most ' +
        'first-time NSIDs are one developer testing, which the account threshold filters out; ' +
        'set sample to see how many accounts wrote each one\'s recent records. Follow up with ' +
        'get_lexicon_schema for who publishes one and sample_recent_records for its records.',
      inputSchema: z.object({
        window: windowSchema,
        // The floor is 2, not 1, because the threshold also sets how many
        // NSIDs need a history request. In October 2026 a 30d window held
        // 5,953 active NSIDs, 1,460 of them with two or more accounts.
        minAccounts: z
          .number()
          .int()
          .min(2)
          .max(1000)
          .optional()
          .describe('Distinct accounts an NSID needs in the window. Default 3.'),
        limit: z.number().int().min(1).max(200).optional().describe('Default 50.'),
        sample: z
          .boolean()
          .optional()
          .describe('Count the accounts behind each result\'s recent records; one request per result. Default false.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ window, minAccounts, limit, sample }) => {
      const win: Window = window ?? '7d';
      const threshold = minAccounts ?? 3;
      const found = await findNewLexicons(win, threshold);
      const max = limit ?? 50;
      const shown = found.lexicons.slice(0, max);
      const samples = sample ? await sampleRecordAccounts(shown.map((c) => c.nsid)) : null;
      return {
        window: win,
        since: found.since,
        minAccounts: threshold,
        activeInWindow: found.activeInWindow,
        checked: found.checked,
        count: found.lexicons.length,
        truncated: found.lexicons.length > max,
        lexicons: shown.map((c) => ({
          nsid: c.nsid,
          ...counts(c),
          ...(samples ? { recentSample: samples.get(c.nsid) ?? null } : {}),
        })),
        note:
          'New means UFOs recorded no activity for the NSID from the start of its history ' +
          `(${UFOS_HISTORY_BEGINS}) until the window began, so a lexicon idle since before then ` +
          'also counts. Account counts are estimates.' +
          (samples
            ? ' recentSample counts the accounts behind the newest records UFOs keeps for each ' +
              'lexicon; one account behind all of them means concentrated activity, not ' +
              'necessarily a test. Null means the sample did not load.'
            : ''),
        links: { explore: exploreLink('/lexicons') },
      };
    }),
  );

  server.registerTool(
    'list_lexicon_movers',
    {
      title: 'Rising and falling lexicons',
      description:
        'You want what is growing or fading: lexicons whose account count rose or fell most ' +
        'against the window of the same length before (this week against last, for 7d), across ' +
        'every lexicon UFOs saw rather than a top-N. This finds an app taking off before it is ' +
        'big enough to trend. Lexicons with no accounts last window are left to ' +
        'list_new_lexicons. Follow up with get_lexicon_activity for the shape of a change.',
      inputSchema: z.object({
        window: windowSchema,
        direction: z.enum(['rising', 'falling']).optional().describe('Default rising.'),
        minAccounts: z
          .number()
          .int()
          .min(1)
          .max(100_000)
          .optional()
          .describe('Accounts a lexicon needs in the busier of the two windows. Default 10.'),
        limit: z.number().int().min(1).max(100).optional().describe('Default 25.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ window, direction, minAccounts, limit }) => {
      const win: Window = window ?? '7d';
      const dir: Direction = direction ?? 'rising';
      const threshold = minAccounts ?? 10;
      const found = await findMovers(win, dir, threshold);
      const max = limit ?? 25;
      return {
        window: win,
        direction: dir,
        minAccounts: threshold,
        since: found.since,
        countsUntil: found.until,
        comparedWith: { since: found.previousSince, until: found.since },
        activeInWindow: found.activeInWindow,
        activeInPreviousWindow: found.activeInPreviousWindow,
        ...(dir === 'rising' ? { absentLastWindow: found.absentLastWindow } : {}),
        count: found.movers.length,
        truncated: found.movers.length > max,
        lexicons: found.movers.slice(0, max).map(({ nsid, now, before }) => ({
          nsid,
          ...counts(now),
          previous: counts(before),
          change: change(now, before),
        })),
        note:
          `Ranked by (accounts now + ${threshold}) / (accounts before + ${threshold}), so a jump ` +
          'from 1 account to 12 does not outrank one from 46 to 1,144. Account counts are estimates.' +
          (dir === 'rising'
            ? ' absentLastWindow counts lexicons over the threshold now that had no accounts last ' +
              'window; list_new_lexicons says which of them are new.'
            : ''),
        links: { explore: exploreLink('/lexicons') },
      };
    }),
  );

  server.registerTool(
    'get_lexicon_activity',
    {
      title: 'Activity for one lexicon',
      description:
        'You have an NSID and want its activity profile: creates/updates/deletes and distinct ' +
        'accounts over a window, with a time series showing whether it is growing, steady, or a ' +
        'spike. Use get_lexicon_schema for what the records mean, sample_recent_records for ' +
        'what they look like.',
      inputSchema: z.object({ nsid: nsidSchema, window: windowSchema }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ nsid, window }) => {
      assertNsid(nsid);
      const win: Window = window ?? '7d';
      // Ends where UFOs' counts do, as the trending tools do, so the series
      // doesn't fall to zero over the hours not yet rolled up.
      const { since, until } = windowRange(WINDOWS[win].hours, await countsEnd());

      const [statsResult, timeseries] = await Promise.all([
        fetchCollectionStatsResult({ collections: [nsid], since, until }),
        fetchTimeseries({ collection: nsid, since, until, step: WINDOWS[win].step }),
      ]);
      if (statsResult.failed) {
        throw new McpToolError(
          'upstream_error',
          'The UFOs lexicon-stats service is unavailable',
          'Retry shortly; zeroes here would read as "this lexicon is idle", which is not what happened.',
        );
      }
      const entry = statsResult.stats.get(nsid) ?? null;
      const buckets = timeseries.series.get(nsid) ?? [];
      const series = timeseries.range.map((time, i) => ({
        time,
        ...(buckets[i] ? counts(buckets[i]) : { creates: 0, updates: 0, deletes: 0, didsEstimate: 0 }),
      }));

      return {
        nsid,
        window: win,
        countsUntil: until,
        stats: entry ? counts(entry) : null,
        series,
        links: {
          explore: siteLink(lexiconPathFor(nsid)),
          schema: siteLink(schemaPathFor(nsid)),
        },
      };
    }),
  );

  server.registerTool(
    'search_lexicons',
    {
      title: 'Find lexicons by name',
      description:
        'You have a word or fragment ("blog", "recipe", "leaflet") and want matching lexicon ' +
        'NSIDs with their activity counts — the way into a corner of the Atmosphere when you do ' +
        'not know its NSIDs yet. Zero matches on a sensible query genuinely means nothing is ' +
        'published under that name.',
      inputSchema: z.object({
        query: z.string().min(2).max(100).describe('Free text; at least two alphanumeric characters.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ query }) => {
      const { matches, failed } = await searchLexiconsResult(query);
      if (failed) {
        throw new McpToolError(
          'upstream_error',
          'The UFOs lexicon index is unavailable',
          'Retry shortly; an empty answer here would read as "nothing is published under that name", which is not what happened.',
        );
      }
      return {
        query,
        count: matches.length,
        matches: matches.map((m) => ({ nsid: m.nsid, ...counts(m) })),
        links: { explore: exploreLink('/lexicons') },
      };
    }),
  );

  server.registerTool(
    'sample_recent_records',
    {
      title: 'Recent records in a lexicon',
      description:
        'You want to see what activity in a lexicon actually looks like right now: the newest ' +
        'records network-wide in that collection, straight from the live stream sample, with full ' +
        'record values. The concrete follow-up to list_trending_lexicons. An empty result means ' +
        'the lexicon is currently quiet.',
      inputSchema: z.object({
        nsid: nsidSchema,
        limit: z.number().int().min(1).max(100).optional().describe('Default 10.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ nsid, limit }) => {
      assertNsid(nsid);
      const { records: all, failed } = await fetchRecentRecordsResult([nsid]);
      if (failed) {
        throw new McpToolError(
          'upstream_error',
          'The UFOs record sampler is unavailable',
          'Retry shortly; an empty answer here would read as "this lexicon is quiet", which is not what happened.',
        );
      }
      const max = limit ?? 10;
      const records = all.slice(0, max).map((r) => ({
        uri: toAtUri({ did: r.did, collection: r.collection, rkey: r.rkey }),
        did: r.did,
        rkey: r.rkey,
        seenAt: new Date(r.time_us / 1000).toISOString(),
        record: r.record,
        link: recordLink(r.did, r.collection, r.rkey),
      }));
      return {
        nsid,
        count: records.length,
        truncated: all.length > max,
        records,
        links: { explore: siteLink(lexiconPathFor(nsid)) },
      };
    }),
  );

  server.registerTool(
    'get_lexicon_schema',
    {
      title: 'Published schema for an NSID',
      description:
        'You have an NSID and want its published schema: the com.atproto.lexicon.schema record ' +
        'defining the type, found via the _lexicon DNS authority method (with the publisher-handle ' +
        'convention as fallback). Many older lexicons never published one — that answer is ' +
        'not_found with an explanation, not an error to retry.',
      inputSchema: z.object({ nsid: nsidSchema }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ nsid }) => {
      assertNsid(nsid);

      const found = await findPublishedSchema(nsid);
      if (found.status === 'no_authority') {
        throw new McpToolError(
          'not_found',
          `No authority found for ${nsid}`,
          `Neither a _lexicon TXT record on ${found.domain ?? 'its domain'} nor the handle ${found.publisher} resolves; the publisher has not made this lexicon discoverable.`,
        );
      }
      const { did, resolvedVia } = found;
      if (found.status === 'unpublished') {
        throw new McpToolError(
          'not_found',
          `${did} is the authority for ${nsid} but has published no schema record`,
          'The lexicon works without one; get_lexicon_field_usage shows the fields its records set in practice.',
        );
      }
      const { record } = found;

      const serialized = JSON.stringify(record.value);
      const truncated = serialized.length > MAX_SCHEMA_BYTES;
      const value = truncated
        ? {
            id: (record.value as { id?: string }).id ?? nsid,
            defs: Object.keys((record.value as { defs?: Record<string, unknown> }).defs ?? {}),
          }
        : record.value;

      return {
        nsid,
        authorityDid: did,
        resolvedVia,
        uri: record.uri,
        cid: record.cid,
        truncated,
        ...(truncated ? { note: 'Schema too large to inline; defs lists its definitions. Fetch in full with get_record.' } : {}),
        value,
        links: {
          explore: siteLink(schemaPathFor(nsid)),
          aturi: recordLink(did, SCHEMA_COLLECTION, nsid),
        },
      };
    }),
  );

  server.registerTool(
    'get_lexicon_field_usage',
    {
      title: 'How often each field is used',
      description:
        'You have a record NSID and want to know which of its fields are used in practice: for each ' +
        'field, the share of the newest records UFOs sampled network-wide that set it, how many ' +
        'accounts those came from, and what kinds of value it held. Checked against the published ' +
        'schema when there is one, naming declared fields no sampled record sets, required ones some ' +
        'leave out, and fields records set that the schema does not declare. Without a schema, it is ' +
        'the shape the records take. Set jetstream_seconds to add records written live in the next ' +
        'few seconds to that few-dozen sample.',
      inputSchema: z.object({
        nsid: nsidSchema,
        jetstream_seconds: z
          .number()
          .int()
          .min(1)
          .max(USAGE_JETSTREAM_MAX_SECONDS)
          .optional()
          .describe(
            `Also listen to Jetstream this long (max ${USAGE_JETSTREAM_MAX_SECONDS}) and add the records written, ` +
              `up to ${USAGE_JETSTREAM_MAX_RECORDS}. Default: no live sample.`,
          ),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ nsid, jetstream_seconds }) => {
      assertNsid(nsid);
      const [sampled, published, streamed] = await Promise.all([
        fetchRecentRecordsResult([nsid]),
        // The schema only sharpens the answer, so failing to find it is a
        // status in the result rather than a failed call.
        findPublishedSchema(nsid).catch(() => null),
        // So does Jetstream: a window that can't connect leaves the UFOs
        // sample, and says so.
        jetstream_seconds
          ? collectJetstream({
              collections: [nsid],
              dids: [],
              operations: new Set(['create', 'update']),
              maxEvents: USAGE_JETSTREAM_MAX_RECORDS,
              durationMs: jetstream_seconds * 1000,
              maxPayloadBytes: USAGE_JETSTREAM_MAX_BYTES,
            }).catch(() => null)
          : undefined,
      ]);
      const live = (streamed?.events ?? [])
        .filter((e) => e.collection === nsid && e.record)
        .map((e) => ({
          did: e.did,
          rkey: e.rkey,
          record: e.record,
          ...(e.seenAt ? { time_us: Date.parse(e.seenAt) * 1000 } : {}),
        }));
      // Without a live sample, a UFOs outage leaves nothing to measure.
      if (sampled.failed && live.length === 0) {
        throw new McpToolError(
          'upstream_error',
          'The UFOs record sampler is unavailable',
          'Retry shortly; with no records every field would read as unused, which is not what happened.',
        );
      }

      const summary = published?.status === 'found' ? summarizeLexicon(published.record.value, nsid) : null;
      const declared = declaredRecordFields(summary);
      const schema =
        published === null
          ? { status: 'unavailable' }
          : published.status === 'no_authority'
            ? { status: 'no_authority' }
            : published.status === 'unpublished'
              ? { status: 'unpublished', authorityDid: published.did }
              : {
                  // found: a record schema to compare with; not_a_record: its
                  // main definition is a query or the like, or it has none;
                  // unreadable: the record is not a lexicon document.
                  status: declared ? 'found' : summary ? 'not_a_record' : 'unreadable',
                  authorityDid: published.did,
                  uri: published.record.uri,
                  cid: published.record.cid,
                  ...(summary?.main ? { mainType: summary.main.type } : {}),
                };

      const merged = mergeSamples<SampledRecord & { rkey: string }>(sampled.records, live);
      const sample = measureFieldUsage(merged);
      const sampleInfo = {
        records: sample.records,
        accounts: sample.accounts,
        newest: sample.newest === null ? null : new Date(sample.newest).toISOString(),
        oldest: sample.oldest === null ? null : new Date(sample.oldest).toISOString(),
        sources: { ufos: merged.length - live.length, jetstream: live.length },
        ...(sampled.failed ? { ufos: 'unavailable' } : {}),
        ...(jetstream_seconds
          ? {
              jetstream: streamed
                ? { seconds: jetstream_seconds, records: live.length, reachedMax: streamed.reachedMax }
                : { seconds: jetstream_seconds, status: 'unavailable' },
            }
          : {}),
      };
      const links = { explore: siteLink(lexiconPathFor(nsid)) };
      if (sample.records === 0) {
        return {
          nsid,
          sample: sampleInfo,
          schema,
          fields: [],
          note:
            (jetstream_seconds ? 'Neither UFOs nor the Jetstream window' : 'UFOs') +
            ' saw any records of this lexicon recently, so there is nothing to measure: it is quiet, or not a ' +
            'record type.' +
            (jetstream_seconds ? '' : ' jetstream_seconds can wait for new ones.'),
          links,
        };
      }

      const rows = fieldReport(sample, declared);
      return {
        nsid,
        sample: sampleInfo,
        schema,
        fields: rows.map((r) => ({
          path: r.path,
          declared: r.declared,
          required: r.required,
          records: r.records,
          of: r.of,
          share: share(r.records, r.of),
          accounts: r.accounts,
          kinds: r.kinds,
        })),
        ...(declared
          ? {
              declaredUnused: rows.filter((r) => r.declared && r.records === 0 && r.of > 0).map((r) => r.path),
              undeclared: rows.filter((r) => r.declared === false).map((r) => r.path),
              requiredMissing: rows
                .filter((r) => r.required && r.records < r.of)
                .map((r) => ({ path: r.path, missingFrom: r.of - r.records })),
            }
          : {}),
        note:
          'share is records / of. of is the whole sample for a top-level field and, for a nested path ' +
          '(a.b), the records that set its parent object. Fields inside arrays and typed objects are not ' +
          'counted. The sample is the newest records UFOs keeps, a few dozen at most and often from few ' +
          'accounts, plus any written during the Jetstream window, so read shares as indicative and ' +
          'accounts as how many stand behind each.',
        links,
      };
    }),
  );
}
