'use client';

import { Suspense, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { lexiconAddress, parseLexiconLocation, type LexiconLocation } from '@/lib/lexiconExplorer';
import { useBreadcrumbTrail } from '../BreadcrumbContext';
import { SkeletonBar, SkeletonTreePane } from '../skeletons/primitives';
import RailScrollHint from '../RailScrollHint';
import { useRailFlow } from '../useRailFlow';
import LexiconRail, { type AddressFor } from './LexiconRail';

/**
 * What the lexicon pages are drawn inside: a sidebar on the left and the
 * page beside it, as an account's pages are (AccountFrame), so the explorer
 * has one shape wherever you are in it.
 *
 * The sidebar (LexiconRail) is finding a lexicon, the visitor's pinned
 * ones, and the busiest namespaces as a tree. Its links are the pages' own
 * addresses: a namespace's group page, a lexicon's page.
 *
 * It is the lexicon routes' layout, so it stays mounted from one lexicon
 * page to the next, with its tree opened as far as it was.
 */
export default function LexiconFrame({ children }: { children: ReactNode }) {
  const { scrolledPast } = useBreadcrumbTrail();
  const frameRef = useRef<HTMLDivElement>(null);
  useRailFlow(frameRef);
  return (
    <div ref={frameRef} className="fx-frame" data-crumbs={scrolledPast || undefined}>
      <aside className="fx-rail fx-side" aria-label="Lexicons" data-tree>
        {/* The rail reads the query (a search, the window), which a static
            page only has in the browser. */}
        <Suspense fallback={<RailSkeleton />}>
          <AddressedLexiconRail />
        </Suspense>
        <RailScrollHint />
      </aside>
      <div className="fx-frame-main">{children}</div>
    </div>
  );
}

const LANDING = parseLexiconLocation('/explore/lexicons', new URLSearchParams()) as LexiconLocation;

function AddressedLexiconRail() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const loc = useMemo(
    () => parseLexiconLocation(pathname, searchParams) ?? LANDING,
    [pathname, searchParams],
  );
  const addressFor = useCallback<AddressFor>(
    ({ scope, nsid = null }) => lexiconAddress({ ...loc, scope, nsid }),
    [loc],
  );
  const navigate = useCallback((to: string) => router.push(to), [router]);
  return <LexiconRail loc={loc} addressFor={addressFor} navigate={navigate} />;
}

/** The rail's head, find field and tree, before the query has been read. */
function RailSkeleton() {
  return (
    <>
      <div className="fx-lx-railhead" aria-hidden>
        <SkeletonBar width="32px" height="32px" shape="control" style={{ flex: 'none' }} />
        <div className="fx-wb-acct-names" style={{ gap: 7 }}>
          <SkeletonBar width="5rem" height="0.85rem" />
          <SkeletonBar width="9rem" height="0.6rem" />
        </div>
      </div>
      <div className="fx-lx-find" aria-hidden>
        <SkeletonBar width="100%" height="32px" shape="control" />
      </div>
      <div className="fx-wb-tree" aria-hidden>
        <h2 className="fx-wb-label">Active namespaces</h2>
        <SkeletonTreePane rows={10} sidebar />
      </div>
    </>
  );
}
