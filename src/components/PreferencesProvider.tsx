'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEFAULT_PREFERENCES,
  preferencesAreEqual,
  readLocalPreferences,
  writeLocalPreferences,
  type Preferences,
} from '@/utils/preferences';
import {
  deletePublicPreferences,
  pickNewer,
  readPreferencesFromPds,
  readPreferencesFromSpace,
  writePreferencesToPds,
  writePreferencesToSpace,
} from '@/utils/atproto/preferencesPds';
import { oauthTransport } from '@/utils/atproto/spaceClient';
import { hasPreferencesSpaceScope } from '@/lib/oauth/scopes';
import { useAtprotoSession } from './AtprotoSessionProvider';

/**
 * Where signed-in preferences are synced. `space` is a personal space only the
 * account can read; `public` is an ordinary repo record anyone can read.
 */
export type PreferencesStorage = 'space' | 'public';

type PreferencesContextValue = {
  prefs: Preferences;
  /**
   * Replace the prefs with a new value. Always writes localStorage
   * synchronously; debounces a PDS write when signed in.
   */
  update: (updater: (prev: Preferences) => Preferences) => void;
  /** Drop user prefs back to defaults (local only — does NOT delete the PDS record). */
  reset: () => void;
  /** True until the first read (local + PDS if signed in) has settled. */
  loading: boolean;
  /** PDS sync state. `null` for anonymous users. */
  pdsSync: 'idle' | 'syncing' | 'error' | null;
  /** Where sync goes. `null` for anonymous users and while that is undecided. */
  storage: PreferencesStorage | null;
  /**
   * A public copy is still on the PDS after moving to a space: the session
   * couldn't delete it (most likely the delete permission was unticked).
   */
  publicCopyRemains: boolean;
};

const Ctx = createContext<PreferencesContextValue | null>(null);

const PDS_WRITE_DEBOUNCE_MS = 1500;

/**
 * How long to wait for the session to report its granted scope before
 * deciding where to sync. The same window `useSpaceGrant` uses, for the same
 * reason: the scope is read off the token asynchronously and `null` means both
 * "not yet" and "couldn't". Deciding early would sync publicly for a session
 * that was about to report the private-settings grant.
 */
const SCOPE_SETTLE_MS = 1000;

function hasLocalCustomization(local: Preferences): boolean {
  return (
    local.colorScheme !== DEFAULT_PREFERENCES.colorScheme ||
    local.customWaypoints.length > 0 ||
    local.hiddenWaypoints.length > 0 ||
    local.waypointOrder.length > 0 ||
    JSON.stringify(local.waypointGroups) !== JSON.stringify(DEFAULT_PREFERENCES.waypointGroups)
  );
}

/**
 * Local-first preferences with PDS mirror when signed in.
 *
 * The mirror is a personal space when the session can use one (see
 * `hasPreferencesSpaceScope`), and the public record otherwise. The two are
 * never both written: a session that can use the space writes only there, and
 * moves any public copy into it on sign-in (write the space copy, read it
 * back, then delete the public record). The public copy is folded in on every
 * sign-in rather than once, because a client that hasn't moved yet (the iOS
 * app, today) may write it again; whichever copy is newest wins, as it always
 * has.
 *
 * If the space can't be read for a reason other than "nothing there yet",
 * nothing is written anywhere: falling back to the public record on a
 * transient error would publish settings the user chose to keep private.
 *
 * Lifecycle:
 *
 *   - Mount: read localStorage into state. `loading = true` only during a
 *     PDS read (anonymous users settle in one tick).
 *   - Sign in: read PDS prefs. Merge with local (newer wins). If local was
 *     newer (or PDS was missing), write back to PDS so the cross-device
 *     copy catches up.
 *   - Sign out: drop the agent — keep local prefs in place so anonymous
 *     customization persists.
 *   - Every update(): write local immediately, schedule a debounced PDS
 *     write if signed in.
 */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { agent, did, session, grantedScope, loading: sessionLoading } = useAtprotoSession();
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [loading, setLoading] = useState(true);
  const [pdsSync, setPdsSync] = useState<PreferencesContextValue['pdsSync']>(null);
  const [storage, setStorage] = useState<PreferencesStorage | null>(null);
  const [publicCopyRemains, setPublicCopyRemains] = useState(false);
  const pdsWriteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedKey = useRef<string | null>(null);

  // Whether the granted scope has had time to arrive; see SCOPE_SETTLE_MS.
  const [scopeSettled, setScopeSettled] = useState(false);
  useEffect(() => {
    setScopeSettled(false);
    if (!session) return undefined;
    const timer = window.setTimeout(() => setScopeSettled(true), SCOPE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [session]);

  // Decided once the scope is known (or given up on). Null while undecided.
  const decidedStorage: PreferencesStorage | null =
    !session || (grantedScope === null && !scopeSettled)
      ? null
      : hasPreferencesSpaceScope(grantedScope)
        ? 'space'
        : 'public';
  const spaceTransport = useMemo(() => (session ? oauthTransport(session) : null), [session]);

  /**
   * One write to wherever sync goes. The space path never falls back to the
   * public record; see the provider's note.
   */
  const writeRemote = useCallback(
    async (next: Preferences) => {
      if (!agent || !did) return;
      if (storage === 'space' && spaceTransport) {
        await writePreferencesToSpace(spaceTransport, did, next);
      } else if (storage === 'public') {
        await writePreferencesToPds(agent, did, next);
      }
    },
    [agent, did, storage, spaceTransport],
  );

  // Step 1: hydrate from localStorage on mount.
  useEffect(() => {
    setPrefs(readLocalPreferences());
    setLoading(false);
  }, []);

  // Step 2: when the session resolves, reconcile with PDS prefs.
  useEffect(() => {
    if (sessionLoading) return;
    if (!agent || !did) {
      // Anonymous (or signed out) — no PDS sync, local prefs stand.
      setPdsSync(null);
      setStorage(null);
      setPublicCopyRemains(false);
      lastSyncedKey.current = null;
      return;
    }
    if (decidedStorage === null) return;
    // Avoid re-running for the same account and destination (a session
    // reload shouldn't reset prefs).
    const key = `${did}|${decidedStorage}`;
    if (lastSyncedKey.current === key) return;
    lastSyncedKey.current = key;

    let cancelled = false;
    setPdsSync('syncing');
    setLoading(true);
    setStorage(decidedStorage);
    setPublicCopyRemains(false);

    const adopt = (winning: Preferences) => {
      if (!preferencesAreEqual(prefs, winning)) {
        setPrefs(winning);
        writeLocalPreferences(winning);
      }
    };

    (async () => {
      const local = readLocalPreferences();

      if (decidedStorage === 'space' && spaceTransport) {
        const [space, pub] = await Promise.all([
          readPreferencesFromSpace(spaceTransport, did),
          readPreferencesFromPds(agent, did),
        ]);
        if (cancelled) return;
        // Not knowing what either copy says is not a basis for writing.
        if (space.status === 'error' || pub.status === 'error') {
          setPdsSync('error');
          setLoading(false);
          return;
        }
        let winning: Preferences | null = space.status === 'ok' ? space.prefs : null;
        if (pub.status === 'ok') winning = winning ? pickNewer(winning, pub.prefs) : pub.prefs;
        winning = winning ? pickNewer(local, winning) : hasLocalCustomization(local) ? local : null;
        if (winning) adopt(winning);

        const spaceIsCurrent =
          space.status === 'ok' && winning !== null && preferencesAreEqual(space.prefs, winning);
        try {
          if (winning && !spaceIsCurrent) {
            await writePreferencesToSpace(spaceTransport, did, winning);
          }
          if (pub.status === 'ok') {
            // Read the space copy back before removing the public one, so a
            // write that the host acknowledged but didn't keep can't leave the
            // account with no copy at all.
            const check = await readPreferencesFromSpace(spaceTransport, did);
            if (check.status !== 'ok') throw new Error('Space copy did not read back');
            try {
              await deletePublicPreferences(agent, did);
            } catch {
              if (!cancelled) setPublicCopyRemains(true);
            }
          }
          if (!cancelled) setPdsSync('idle');
        } catch {
          if (!cancelled) setPdsSync('error');
        }
        if (!cancelled) setLoading(false);
        return;
      }

      const result = await readPreferencesFromPds(agent, did);
      if (cancelled) return;

      if (result.status === 'error') {
        setPdsSync('error');
        // Local prefs stand for now; we'll retry on the next session change.
      } else if (result.status === 'missing') {
        // Nothing in the PDS yet — push the local copy up so the user's
        // anonymous customization carries over to other devices. Only
        // bother if they've actually customized something locally; an
        // unmodified default doesn't need to land on the PDS yet.
        if (hasLocalCustomization(local)) {
          try {
            await writePreferencesToPds(agent, did, local);
            if (!cancelled) setPdsSync('idle');
          } catch {
            if (!cancelled) setPdsSync('error');
          }
        } else {
          setPdsSync('idle');
        }
        // Local already matches state, so no state update needed.
      } else {
        // Both exist — pick the newer copy.
        const winning = pickNewer(local, result.prefs);
        adopt(winning);
        // If local won, push back up to PDS.
        if (winning === local && !preferencesAreEqual(local, result.prefs)) {
          try {
            await writePreferencesToPds(agent, did, local);
          } catch {
            if (!cancelled) setPdsSync('error');
            return;
          }
        }
        if (!cancelled) setPdsSync('idle');
      }
      if (!cancelled) setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // We don't depend on `prefs` here — that would re-sync on every local edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, did, sessionLoading, decidedStorage, spaceTransport]);

  const update = useCallback(
    (updater: (prev: Preferences) => Preferences) => {
      setPrefs((prev) => {
        const next = { ...updater(prev), updatedAt: new Date().toISOString() };
        writeLocalPreferences(next);
        // Debounce PDS write — burst edits (DnD reorder, typing) collapse
        // into a single network call.
        if (agent && did && storage) {
          if (pdsWriteTimer.current) clearTimeout(pdsWriteTimer.current);
          pdsWriteTimer.current = setTimeout(async () => {
            setPdsSync('syncing');
            try {
              await writeRemote(next);
              setPdsSync('idle');
            } catch {
              setPdsSync('error');
            }
          }, PDS_WRITE_DEBOUNCE_MS);
        }
        return next;
      });
    },
    [agent, did, storage, writeRemote],
  );

  const reset = useCallback(() => {
    update(() => ({ ...DEFAULT_PREFERENCES, updatedAt: new Date().toISOString() }));
  }, [update]);

  // Flush pending PDS write on unmount.
  useEffect(() => {
    return () => {
      if (pdsWriteTimer.current) clearTimeout(pdsWriteTimer.current);
    };
  }, []);

  const value = useMemo<PreferencesContextValue>(
    () => ({ prefs, update, reset, loading, pdsSync, storage, publicCopyRemains }),
    [prefs, update, reset, loading, pdsSync, storage, publicCopyRemains],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePreferences must be used inside <PreferencesProvider>');
  return v;
}
