'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { subscribeHash } from '../graph/fullScreen';
import { closeRelationships, parseRelationshipsHash } from './open';

/**
 * Loaded only once the explorer is first opened: everything else on a page
 * pays for this host alone, a hash listener.
 */
const RelationshipExplorer = dynamic(() => import('./RelationshipExplorer'), { ssr: false });

/**
 * The relationship explorer, once for the whole site (root layout), open
 * while the address carries its hash (open.ts). Closed, it stays up a
 * moment longer while it shrinks back into the button it came from, as the
 * thread explorer does.
 */
export default function RelationshipHost() {
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => '',
  );
  const dids = useMemo(() => parseRelationshipsHash(hash), [hash]);
  const open = dids !== null;
  const [shown, setShown] = useState<string[] | null>(dids);
  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setLeaving(!open);
  }
  // The accounts last shown, kept through the way out.
  if (dids && dids.join() !== shown?.join()) setShown(dids);

  useEffect(() => {
    if (!leaving) return undefined;
    // In case the animation never ends: a hidden tab doesn't run it.
    const t = window.setTimeout(() => setLeaving(false), 600);
    return () => window.clearTimeout(t);
  }, [leaving]);

  if ((!open && !leaving) || !shown) return null;
  return createPortal(
    <RelationshipExplorer
      dids={shown}
      leaving={!open}
      onLeft={() => setLeaving(false)}
      onClose={closeRelationships}
    />,
    document.body,
  );
}
