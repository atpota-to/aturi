'use client';

import { useMemo } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { parseLexiconLocation, type LexiconLocation } from '@/lib/lexiconExplorer';
import LexiconDetail from './LexiconDetail';
import LexiconGroup from './LexiconGroup';
import LexiconsExplorer from './LexiconsExplorer';

/** The route a page was mounted for, as an address with nothing in its query. */
function routePath({ nsid, group }: { nsid?: string; group?: string }): string {
  if (nsid) return `/explore/lexicons/${encodeURIComponent(nsid)}`;
  if (group) return `/explore/lexicons/group/${encodeURIComponent(group)}`;
  return '/explore/lexicons';
}

/**
 * What the three lexicon routes render: the landing, a namespace's group
 * page and a lexicon's page. The landing's `?q=` is a search, drawn as a
 * group page for the term, which is why the address is read here rather
 * than the route's params alone; those are the fallback.
 *
 * It reads the query, which a static page only has in the browser, so each
 * route renders it under a Suspense boundary. Its three pages draw their
 * own loading states.
 */
export default function LexiconRoute(props: { nsid?: string; group?: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { nsid, group } = props;
  const fallback = useMemo<LexiconLocation>(
    () =>
      parseLexiconLocation(routePath({ nsid, group }), new URLSearchParams()) ??
      // A route param no lexicon address can spell: the landing, rather than nothing.
      (parseLexiconLocation('/explore/lexicons', new URLSearchParams()) as LexiconLocation),
    [nsid, group],
  );

  const loc = parseLexiconLocation(pathname, searchParams) ?? fallback;
  if (loc.nsid) return <LexiconDetail nsid={loc.nsid} />;
  if (loc.scope.kind === 'namespace') return <LexiconGroup prefix={loc.scope.prefix} />;
  if (loc.scope.kind === 'search') return <LexiconGroup prefix={loc.scope.term} />;
  return <LexiconsExplorer />;
}
