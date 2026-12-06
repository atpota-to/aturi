'use client';

import { useCallback, useMemo, useRef, type MouseEvent as ReactMouseEvent } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { parsePdsLocation, pdsAddress, type PdsLocation } from '@/lib/pdsExplorer';
import { normalizePdsBase } from '@/utils/atproto/pdsServer';
import { useBreadcrumbTrail } from '../BreadcrumbContext';
import PdsExplorer from '../PdsExplorer';
import RailScrollHint from '../RailScrollHint';
import { useRailFlow } from '../useRailFlow';
import PdsRail, { type AddressPatch } from './PdsRail';

/** What /explore/pds/{host} renders. Keyed by host: another PDS starts with its own rail and list. */
export default function PdsRoute({ host }: { host: string }) {
  return <PdsPage key={host} host={host} />;
}

/**
 * The PDS page beside a sidebar, the shape an account's pages and the
 * lexicons' have (AccountFrame, LexiconFrame).
 *
 * The sidebar (PdsRail) is the host with its address to copy, then its
 * accounts by how they stand and when they last committed, each with its
 * count. Those groups narrow the page's account list, which reads the same
 * `status` and `commit` from the address (src/lib/pdsExplorer.ts); a pick
 * replaces the address as the list's own controls do, so no server render
 * is spent on it.
 */
function PdsPage({ host }: { host: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const base = normalizePdsBase(host);
  const loc = useMemo(
    () =>
      parsePdsLocation(pathname, searchParams) ??
      (parsePdsLocation(`/explore/pds/${encodeURIComponent(host)}`, new URLSearchParams()) as PdsLocation),
    [pathname, searchParams, host],
  );
  const addressFor = useCallback(
    (patch: AddressPatch) => pdsAddress({ ...loc, ...patch, tab: 'accounts', account: null }, 'accounts'),
    [loc],
  );
  const { scrolledPast } = useBreadcrumbTrail();
  const frameRef = useRef<HTMLDivElement>(null);
  useRailFlow(frameRef);

  // A group in the sidebar narrows the list on this page: rewrite the query
  // in place. Links elsewhere (the tools) navigate as usual.
  const onClickCapture = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    let url: URL;
    try {
      url = new URL(anchor.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin || url.pathname !== window.location.pathname) return;
    event.preventDefault();
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
  }, []);

  return (
    <div ref={frameRef} className="fx-frame" data-crumbs={scrolledPast || undefined}>
      <aside className="fx-rail fx-side" aria-label="PDS" onClickCapture={onClickCapture}>
        <PdsRail base={base} host={host} loc={loc} addressFor={addressFor} />
        <RailScrollHint />
      </aside>
      <div className="fx-frame-main">
        <PdsExplorer host={host} />
      </div>
    </div>
  );
}
