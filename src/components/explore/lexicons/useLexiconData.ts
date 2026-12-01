'use client';

import { useEffect, useState } from 'react';
import { fetchCollections, fetchPrefix } from '@/utils/ufos/client';
import { isoAgo, orderForMetric, type JustCount, type PrefixChild } from '@/utils/ufos/config';
import { namespaceKey } from '@/utils/ufos/nsid';
import { WINDOWS, type Window } from '@/utils/ufos/windows';

/**
 * The lexicon sidebar's reads from UFOs (ufos-api.microcosm.blue), each kept
 * for the visit and shared between whoever asks: the sidebar stays mounted
 * from one lexicon page to the next, and a namespace opened again should
 * find its listing as it was rather than ask again. UFOs is run by a
 * volunteer and rolls its counts up hourly, so nothing here is fetched twice
 * in a visit for the same window.
 */

const PREFIX_PAGE = 200;
/** The pool the sidebar's namespaces are drawn from, by accounts. */
const ACTIVE_POOL = 200;

/** Namespaces left out of the sidebar: private DM traffic, as the Top list does. */
const HIDDEN_NAMESPACES = ['chat.'];

type Loaded<T> = { data: T | null; error: string | null; loading: boolean };

const memo = new Map<string, Promise<unknown>>();

/** One request per key per visit; a failure is forgotten so the next asker retries. */
function once<T>(key: string, compute: () => Promise<T>): Promise<T> {
  const hit = memo.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const value = compute();
  memo.set(key, value);
  value.catch(() => {
    if (memo.get(key) === value) memo.delete(key);
  });
  return value;
}

/**
 * Reads `load()` for `key`, keeping the last answer up while the next loads
 * (a window change re-sorts a list; it shouldn't blank it).
 */
function useLoad<T>(key: string | null, load: () => Promise<T>): Loaded<T> & { key: string | null } {
  const [state, setState] = useState<Loaded<T> & { key: string | null }>({
    data: null,
    error: null,
    loading: key !== null,
    key: null,
  });
  useEffect(() => {
    if (key === null) {
      setState({ data: null, error: null, loading: false, key: null });
      return undefined;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    load().then(
      (data) => {
        if (!cancelled) setState({ data, error: null, loading: false, key });
      },
      (err: unknown) => {
        if (!cancelled) {
          setState((prev) => ({
            ...prev,
            error: err instanceof Error ? err.message : String(err),
            loading: false,
          }));
        }
      },
    );
    return () => {
      cancelled = true;
    };
    // `load` is rebuilt every render; the key names everything it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

// ─── Namespaces ──────────────────────────────────────────────────────────────

export type NamespaceEntry = {
  /** A collection's NSID, or a deeper namespace's prefix. */
  name: string;
  kind: 'lexicon' | 'namespace';
  counts: JustCount;
};

type NamespaceListing = {
  prefix: string;
  entries: NamespaceEntry[];
};

/**
 * `/prefix` sometimes lists a namespace as a collection of the same name
 * beside itself (`app.bsky.actor` the collection, with one create, and
 * `app.bsky.actor` the namespace). Both are kept; they open different
 * places.
 */
function entriesOf(children: PrefixChild[]): NamespaceEntry[] {
  return children.map((c) => {
    const name = c.type === 'prefix' ? c.prefix : c.nsid;
    const kind = c.type === 'prefix' ? 'namespace' : 'lexicon';
    const counts = { creates: c.creates, updates: c.updates, deletes: c.deletes, dids_estimate: c.dids_estimate };
    return { name, kind, counts };
  });
}

async function loadNamespace(prefix: string, window: Window): Promise<NamespaceListing> {
  const current = await fetchPrefix({ prefix, limit: PREFIX_PAGE, since: isoAgo(WINDOWS[window].hours) });
  return { prefix, entries: entriesOf(current.children) };
}

/** A namespace's children in the window, for the sidebar's tree to open. */
export function namespaceListing(prefix: string, window: Window): Promise<NamespaceListing> {
  return once(`ns|${window}|${prefix}`, () => loadNamespace(prefix, window));
}

// ─── The sidebar's namespaces ────────────────────────────────────────────────

type ActiveNamespace = { prefix: string; top: string; lexicons: number };

/**
 * The namespaces with the most-used lexicons in the window, in the order of
 * their busiest one. Drawn from a pool of the top lexicons by accounts, so
 * `lexicons` counts how many of a namespace's made that pool, not how many
 * it has.
 */
export function useActiveNamespaces(window: Window) {
  const key = `active|${window}`;
  return useLoad<ActiveNamespace[]>(key, () =>
    once(key, async () => {
      const res = await fetchCollections({
        order: orderForMetric('dids'),
        limit: ACTIVE_POOL,
        since: isoAgo(WINDOWS[window].hours),
      });
      if (res.failed) throw new Error('the UFOs API is unavailable');
      const out = new Map<string, ActiveNamespace>();
      for (const c of res.collections) {
        if (HIDDEN_NAMESPACES.some((h) => c.nsid.startsWith(h))) continue;
        const prefix = namespaceKey(c.nsid);
        if (!prefix.includes('.') || prefix === c.nsid) continue;
        const entry = out.get(prefix);
        if (entry) entry.lexicons++;
        else out.set(prefix, { prefix, top: c.nsid, lexicons: 1 });
      }
      return Array.from(out.values());
    }),
  );
}
