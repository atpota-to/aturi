'use client';

import { useEffect, useMemo, useState } from 'react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import { flowOf, pairKey, sharedFollows, windowStartAt, type Flow, type PairFollows } from '@/lib/relationship';
import { getProfileWithViewer, knownFollowersOf, type KnownFollowers } from '@/utils/atproto/appview';
import type { Profile } from '@/utils/atproto/graphData';
import {
  cachedActivity,
  readActivity,
  readFollowList,
  readFollowLinks,
  readProfiles,
  type ActivityRead,
  type FollowAccount,
  type FollowsRead,
} from '@/utils/atproto/relationshipData';

export type Read<T> = T | 'failed' | undefined;

export type RelationshipData = {
  dids: readonly string[];
  profiles: Map<string, Profile>;
  /** Who follows whom, keyed `pairKey(a, b)` in list order; null until read. */
  links: Map<string, PairFollows> | null;
  activity: Map<string, Read<ActivityRead>>;
  follows: Map<string, Read<FollowsRead>>;
  /** For the signed-in visitor, per other account: their followers the visitor follows. */
  known: Map<string, KnownFollowers | null>;
  viewer: string | null;
  /** The window's start, the same for every pair. */
  t0: number;
};

/** What the drawing and the panels need for one pair, a before b. */
export type PairView = {
  a: string;
  b: string;
  follows: PairFollows | null;
  /** Null until both accounts' records are read; `failed` names whose read failed. */
  ab: Flow | null;
  ba: Flow | null;
  failed: string[];
  shared: FollowAccount[] | null;
  sharedPartial: boolean;
  /** The visitor's follows who follow the other account, when the visitor is one of the pair. */
  bridges: KnownFollowers | null;
};

/**
 * Everything the relationship explorer reads for a set of accounts, as it
 * lands. Each piece is read per account and cached (relationshipData.ts),
 * so adding an account reads only that one, and a piece read for the
 * account card is already here when the explorer opens.
 */
export function useRelationships(dids: readonly string[]): RelationshipData {
  const { agent, did: viewer } = useAtprotoSession();
  const key = dids.join(',');
  const [profiles, setProfiles] = useState<Map<string, Profile>>(() => new Map());
  const [links, setLinks] = useState<Map<string, PairFollows> | null>(null);
  const [activity, setActivity] = useState<Map<string, Read<ActivityRead>>>(
    () => new Map(dids.map((d) => [d, cachedActivity(d)])),
  );
  const [follows, setFollows] = useState<Map<string, Read<FollowsRead>>>(() => new Map());
  const [known, setKnown] = useState<Map<string, KnownFollowers | null>>(() => new Map());
  // Fixed while the explorer is open, so a count doesn't shift under a
  // pointer as the clock moves.
  const [t0] = useState(() => windowStartAt(Date.now()));

  useEffect(() => {
    let live = true;
    const list = key.split(',').filter(Boolean);
    const put = <T,>(set: (fn: (m: Map<string, T>) => Map<string, T>) => void, did: string, v: T) => {
      if (live) set((m) => new Map(m).set(did, v));
    };
    readProfiles(list).then((p) => {
      if (live) setProfiles((m) => new Map([...m, ...p]));
    });
    readFollowLinks(list).then((l) => {
      if (live) setLinks(l);
    });
    for (const did of list) {
      readActivity({ did }).then((a) => put(setActivity, did, a ?? 'failed'));
      readFollowList(did).then((f) => put(setFollows, did, f ?? 'failed'));
    }
    if (agent && viewer && list.includes(viewer)) {
      for (const did of list) {
        if (did === viewer) continue;
        getProfileWithViewer(agent, did).then((p) => put(setKnown, did, knownFollowersOf(p) ?? null));
      }
    }
    return () => {
      live = false;
    };
  }, [key, agent, viewer]);

  return useMemo(
    () => ({ dids, profiles, links, activity, follows, known, viewer, t0 }),
    // `dids` is the same list `key` spells.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, profiles, links, activity, follows, known, viewer, t0],
  );
}

/** One pair's view of the data, a before b as the list has them. */
export function pairView(data: RelationshipData, a: string, b: string): PairView {
  const actsA = data.activity.get(a);
  const actsB = data.activity.get(b);
  const failed = [actsA === 'failed' ? a : null, actsB === 'failed' ? b : null].filter((d): d is string => !!d);
  const ab = actsA && actsA !== 'failed' ? flowOf(actsA.acts, a, b, { t0: data.t0 }) : null;
  const ba = actsB && actsB !== 'failed' ? flowOf(actsB.acts, b, a, { t0: data.t0 }) : null;
  const fa = data.follows.get(a);
  const fb = data.follows.get(b);
  let shared: FollowAccount[] | null = null;
  if (fa && fb && fa !== 'failed' && fb !== 'failed') {
    const byDid = new Map(fa.list.map((p) => [p.did, p]));
    shared = sharedFollows(
      a,
      fa.list.map((p) => p.did),
      b,
      fb.list.map((p) => p.did),
    ).map((d) => byDid.get(d)!);
  }
  const other = data.viewer === a ? b : data.viewer === b ? a : null;
  return {
    a,
    b,
    follows: data.links?.get(pairKey(a, b)) ?? null,
    ab,
    ba,
    failed,
    shared,
    sharedPartial: (fa && fa !== 'failed' && fa.capped) || (fb && fb !== 'failed' && fb.capped) || false,
    bridges: other ? (data.known.get(other) ?? null) : null,
  };
}
