/**
 * Read / write the user's Aturi preferences to their PDS as a
 * `to.aturi.actor.preferences/self` record.
 *
 * The record lives in one of two places:
 *
 *   - **A personal space** (`at:space/{did}/to.aturi.preferences/self`), when
 *     the account's PDS supports spaces and the session was granted the
 *     private-settings scope. Only the account can read it. This is the
 *     default wherever it is possible.
 *   - **The public repo**, otherwise. Anyone can read a public record, which is
 *     why the settings screen says so when this is where sync is going.
 *
 * The record's shape is the same in both, so moving from one to the other is
 * a copy, and `PreferencesProvider` does that move: write the space copy, read
 * it back, and only then delete the public one.
 *
 * Lexicon (informal):
 *
 *   $type: to.aturi.actor.preferences
 *   // app-wide palette; unknown values fall back to 'moss' on read
 *   colorScheme?: 'moss' | 'ember' | 'tide' | 'dusk'
 *               | 'sol' | 'bloom' | 'trans' | 'noir'
 *   waypointGroups?: Array<{
 *     id: string,
 *     name: string,
 *     waypointIds: string[],
 *     collapsed?: boolean,
 *   }>
 *   customWaypoints?: Array<{
 *     id, name, domain?, description?,
 *     supportedTypes: string[],
 *     templates: { post?, profile?, list?, record?: string },
 *     redirectCompat?: string[]     // compat families, for auto-redirect
 *   }>
 *   autoRedirect?: boolean          // skip the picker and open the favorite client
 *   favoriteByFamily?: Record<string, string>  // compat family → waypoint id
 *   followDeclaredClients?: boolean   // fill empty families from to.aturi.client.declaration; unset → true
 *   waypointLayout?: 'dense' | 'grid' | 'classic'  // picker layout; unknown → 'dense'
 *   knownWaypointIds?: string[]       // built-ins the user has been notified about
 *   lastSeenReleaseId?: string        // newest release whose notes were seen
 *   announceReleases?: boolean        // show the "What's new" modal after a release
 *   pinnedLexicons?: string[]         // NSIDs pinned in the explorer
 *   pinnedLexiconsOthers?: string[]   // separate list for others' repos in split mode
 *   pinScope?: 'own' | 'all' | 'split'
 *   lexiconExplorerPins?: string[]    // NSIDs and `prefix.*` pinned in the lexicons explorer
 *   collectionGroupsCollapsedByDefault?: boolean
 *   hideRelationshipBar?: boolean         // hide the explorer relationship strip
 *   hideRepoGlance?: boolean              // hide the "Repo at a glance" section
 *   repoGlanceCollapsedByDefault?: boolean // start that section collapsed
 *   recordSections?: Array<{ id: string, hidden: boolean }>  // record-page layout (source of truth)
 *   repoSections?: Array<{ id: string, hidden: boolean }>    // repo-page layout (source of truth)
 *   minimalProfile?: boolean              // derived: profile card hidden on repo pages
 *   hideRichPreview?: boolean             // derived: rich preview card hidden on record pages
 *   hideRichJsonPreview?: boolean         // derived: field table hidden on record pages
 *   showRawRecordJson?: boolean           // derived: raw JSON shown on record pages
 *   updatedAt: datetime
 *
 *   // Legacy — still written for back-compat with older Aturi clients
 *   // that read these fields directly. New code migrates them into
 *   // `waypointGroups` on read.
 *   hiddenWaypoints?: string[]
 *   waypointOrder?: string[]
 */

import type { Agent } from '@atproto/api';
import {
  createSpace,
  getSpaceRecord,
  putSpaceRecord,
  spaceErrorCode,
  SPACE_POLICY,
  type SpaceTransport,
} from './spaceClient';
import { formatSpaceRef } from './spaceUri';
import {
  DEFAULT_PREFERENCES,
  mergeWithDefaults,
  type Preferences,
} from '../preferences';
import { sectionHidden } from '../exploreSections';

export const PREFERENCES_NSID = 'to.aturi.actor.preferences';
export const PREFERENCES_RKEY = 'self';

/**
 * The personal space the settings record is kept in. The type is this app's
 * own NSID and the key is `self`, so every account has exactly one, at an
 * address that can be computed from the DID alone. Must match the space type
 * the OAuth scope names (`PREFERENCES_SPACE_TYPE` in `@/lib/oauth/scopes`);
 * a test checks that.
 */
export const PREFERENCES_SPACE_TYPE = 'to.aturi.preferences';
export const PREFERENCES_SPACE_KEY = 'self';

export function preferencesSpaceRef(did: string): string {
  return formatSpaceRef({
    authority: did,
    spaceType: PREFERENCES_SPACE_TYPE,
    skey: PREFERENCES_SPACE_KEY,
  });
}

export type PdsReadResult =
  | { status: 'ok'; prefs: Preferences }
  | { status: 'missing' }
  | { status: 'error'; error: string };

/**
 * Fetch the user's preferences record from their PDS. Returns
 * `{ status: 'missing' }` when the record doesn't exist (common case for
 * first-time sign-in), `{ status: 'error' }` for transport failures.
 */
export async function readPreferencesFromPds(
  agent: Agent,
  did: string,
): Promise<PdsReadResult> {
  try {
    const res = await agent.com.atproto.repo.getRecord({
      repo: did,
      collection: PREFERENCES_NSID,
      rkey: PREFERENCES_RKEY,
    });
    const value = (res?.data || res) as { value?: unknown };
    const prefs = mergeWithDefaults(value?.value as Partial<Preferences> | null);
    return { status: 'ok', prefs };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const errName = (err as { error?: string })?.error ?? '';
    // The PDS responds with `RecordNotFound` when the record simply hasn't
    // been created yet. Treat ONLY that as "no prefs in PDS". A bare HTTP 400
    // must NOT be treated as missing: the caller writes local prefs to the PDS
    // on a `missing` result, so misclassifying a transient InvalidRequest/rate
    // limit as missing would overwrite the user's saved preferences.
    if (
      /RecordNotFound/i.test(errName) ||
      /RecordNotFound|Could not locate record/i.test(msg)
    ) {
      return { status: 'missing' };
    }
    return { status: 'error', error: msg };
  }
}

/**
 * Persist preferences to the user's PDS. Always writes a fresh `updatedAt`
 * so concurrent edits from another device are detectable on next load.
 */
export async function writePreferencesToPds(
  agent: Agent,
  did: string,
  prefs: Preferences,
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: did,
    collection: PREFERENCES_NSID,
    rkey: PREFERENCES_RKEY,
    record: buildPreferencesRecord(prefs),
  });
}

/**
 * Remove the public copy. Called only after a space copy has been written and
 * read back, so there is never a moment with no copy at all. Succeeds when the
 * record is already gone.
 */
export async function deletePublicPreferences(agent: Agent, did: string): Promise<void> {
  await agent.com.atproto.repo.deleteRecord({
    repo: did,
    collection: PREFERENCES_NSID,
    rkey: PREFERENCES_RKEY,
  });
}

/* -------------------------------------------------------------------------- *
 * The personal-space copy
 * -------------------------------------------------------------------------- */

/**
 * Read the settings record out of the account's personal space, over its own
 * OAuth session. A missing space and a missing record both read as `missing`:
 * either way nothing has been synced there yet.
 */
export async function readPreferencesFromSpace(
  transport: SpaceTransport,
  did: string,
): Promise<PdsReadResult> {
  try {
    const res = await getSpaceRecord(transport, '', {
      space: preferencesSpaceRef(did),
      repo: did,
      collection: PREFERENCES_NSID,
      rkey: PREFERENCES_RKEY,
    });
    return { status: 'ok', prefs: mergeWithDefaults(res.value as Partial<Preferences> | null) };
  } catch (err) {
    const code = spaceErrorCode(err);
    // The same rule as the public read: only an explicit "not there" counts
    // as missing, because the caller writes on `missing`.
    if (code === 'SpaceNotFound' || code === 'RecordNotFound' || code === 'RepoNotFound') {
      return { status: 'missing' };
    }
    return { status: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Write the settings record into the account's personal space, creating the
 * space first if this is the first write. A space has to exist before
 * anything can be written to it, and `createSpace` is answered with
 * `SpaceAlreadyExists` if another tab or device got there first, which is
 * fine: the space is there either way.
 */
export async function writePreferencesToSpace(
  transport: SpaceTransport,
  did: string,
  prefs: Preferences,
): Promise<void> {
  const params = {
    space: preferencesSpaceRef(did),
    repo: did,
    collection: PREFERENCES_NSID,
    rkey: PREFERENCES_RKEY,
    record: buildPreferencesRecord(prefs),
  };
  try {
    await putSpaceRecord(transport, params);
  } catch (err) {
    if (spaceErrorCode(err) !== 'SpaceNotFound') throw err;
    try {
      await createSpace(transport, {
        spaceType: PREFERENCES_SPACE_TYPE,
        skey: PREFERENCES_SPACE_KEY,
        policy: { $type: SPACE_POLICY.personal },
      });
    } catch (createErr) {
      if (spaceErrorCode(createErr) !== 'SpaceAlreadyExists') throw createErr;
    }
    await putSpaceRecord(transport, params);
  }
}

/** The record both copies hold. */
function buildPreferencesRecord(prefs: Preferences): Record<string, unknown> {
  return {
    $type: PREFERENCES_NSID,
    colorScheme: prefs.colorScheme,
    waypointGroups: prefs.waypointGroups,
    customWaypoints: prefs.customWaypoints,
    // Auto-redirect. Same field names as the extension's stored prefs, so a
    // record written here means the same thing when the extension reads it.
    autoRedirect: prefs.autoRedirect,
    favoriteByFamily: prefs.favoriteByFamily,
    followDeclaredClients: prefs.followDeclaredClients,
    waypointLayout: prefs.waypointLayout,
    knownWaypointIds: prefs.knownWaypointIds,
    lastSeenReleaseId: prefs.lastSeenReleaseId,
    announceReleases: prefs.announceReleases,
    pinnedLexicons: prefs.pinnedLexicons,
    pinnedLexiconsOthers: prefs.pinnedLexiconsOthers,
    pinScope: prefs.pinScope,
    lexiconExplorerPins: prefs.lexiconExplorerPins,
    collectionGroupsCollapsedByDefault: prefs.collectionGroupsCollapsedByDefault,
    repoGlanceCollapsedByDefault: prefs.repoGlanceCollapsedByDefault,
    // Section layout — the source of truth for explore-page visibility/order.
    recordSections: prefs.recordSections,
    repoSections: prefs.repoSections,
    // Per-section visibility booleans, derived from the section lists so
    // older clients (and the browser extension) that read them stay in sync.
    hideRelationshipBar: sectionHidden(prefs.repoSections, 'relationship'),
    hideRepoGlance: sectionHidden(prefs.repoSections, 'repoGlance'),
    minimalProfile: sectionHidden(prefs.repoSections, 'profile'),
    hideRichPreview: sectionHidden(prefs.recordSections, 'richPreview'),
    hideRichJsonPreview: sectionHidden(prefs.recordSections, 'structuredJson'),
    showRawRecordJson: !sectionHidden(prefs.recordSections, 'rawJson'),
    // Legacy fields kept for back-compat with older clients.
    hiddenWaypoints: prefs.hiddenWaypoints,
    waypointOrder: prefs.waypointOrder,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Pick the "newer" of two preferences blobs by `updatedAt`. When the
 * timestamps are equal, prefer `b` (typically the PDS copy on first
 * sign-in, since cross-device sync is the higher-value direction).
 */
export function pickNewer(a: Preferences, b: Preferences): Preferences {
  if (!a) return b;
  if (!b) return a;
  return new Date(b.updatedAt).getTime() >= new Date(a.updatedAt).getTime() ? b : a;
}

export { DEFAULT_PREFERENCES };
