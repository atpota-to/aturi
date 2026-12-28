'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  backlinkDetailsVersion,
  cachedProfile,
  loadProfiles,
  subscribeBacklinkDetails,
  type LinkerProfile,
} from '@/utils/atproto/backlinkDetails';
import { mapWithConcurrency, resolveMiniDoc } from '@/utils/atproto/slingshot';
import { shortDid } from '@/utils/atproto/urls';

/**
 * Accounts named the way the rest of the explorer names them: from the
 * profile cache the backlinks lists fill (one AppView request per batch), so
 * a records list and the record opened beside it never ask twice.
 */
export function useProfiles(dids: readonly string[]): (did: string) => LinkerProfile | null | undefined {
  useSyncExternalStore(subscribeBacklinkDetails, backlinkDetailsVersion, () => 0);
  const joined = Array.from(new Set(dids)).join(' ');
  useEffect(() => {
    if (joined) void loadProfiles(joined.split(' '));
  }, [joined]);
  return cachedProfile;
}

const handles = new Map<string, string | null>();
const listeners = new Set<() => void>();
let version = 0;

function subscribeHandles(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** AT Protocol's placeholder for a handle that doesn't point back. */
const usable = (handle: string | null | undefined) =>
  handle && handle !== 'handle.invalid' ? handle : null;

/** Accounts looked up between two repaints, and how many of them at once. */
const LOOKUP_BATCH = 24;
const LOOKUPS_AT_ONCE = 6;

/**
 * Fill the handle cache from DID documents, one request an account. Each is
 * asked for once a page load, found or not.
 */
async function loadHandles(dids: readonly string[]): Promise<void> {
  const wanted = dids.filter((did) => !handles.has(did));
  wanted.forEach((did) => handles.set(did, null));
  for (let i = 0; i < wanted.length; i += LOOKUP_BATCH) {
    await mapWithConcurrency(wanted.slice(i, i + LOOKUP_BATCH), LOOKUPS_AT_ONCE, async (did) => {
      handles.set(did, usable((await resolveMiniDoc(did))?.handle));
    });
    version++;
    listeners.forEach((l) => l());
  }
}

/**
 * DIDs to handles, a list's worth at a time. The profile cache is tried
 * first (one request per 25 accounts) and the DID document after it, for the
 * accounts Bluesky has no profile for: ones that never made one, and ones
 * deactivated or taken down, which a block list has plenty of.
 *
 * The lookup answers null while a handle is on its way and when there is
 * none, and is a new function whenever an answer could have changed.
 */
export function useHandles(dids: readonly string[]): (did: string) => string | null {
  const resolved = useSyncExternalStore(subscribeHandles, () => version, () => 0);
  const profiled = useSyncExternalStore(subscribeBacklinkDetails, backlinkDetailsVersion, () => 0);
  const joined = Array.from(new Set(dids)).join(' ');
  useEffect(() => {
    if (joined) void loadProfiles(joined.split(' '));
  }, [joined]);
  useEffect(() => {
    if (joined) void loadHandles(joined.split(' ').filter((did) => cachedProfile(did) === null));
  }, [joined, profiled]);
  return useCallback(
    (did: string) => usable(cachedProfile(did)?.handle) ?? handles.get(did) ?? null,
    // The caches live outside React; their versions stand in for them here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolved, profiled],
  );
}

/**
 * A DID as a handle. A lexicon's authority is often an account with no
 * Bluesky profile (Bluesky's own lexicons are published by one), which
 * useHandles covers.
 */
export function useDidLabel(did: string): string {
  const handle = useHandles([did])(did);
  return handle ? `@${handle}` : shortDid(did);
}
