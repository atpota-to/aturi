'use client';

import { useEffect, useState } from 'react';
import AppearIn from '../AppearIn';
import TrendingLexicons from '../TrendingLexicons';
import LexiconSearchBox from './LexiconSearchBox';
import BrowseAllLexicons from './BrowseAllLexicons';
import NewLexicons from './NewLexicons';
import { countsEnd, formatWhen, hoursBehind } from '@/utils/ufos/horizon';

/**
 * The dedicated lexicons explorer (`/explore/lexicons`). Composes the
 * lexicon search box, the existing trending strip, the new-lexicons list,
 * and the full-catalog browser, with a footnote on how current UFOs'
 * counts are (Freshness).
 */
export default function LexiconsExplorer() {
  return (
    <div className="fn-lexicons">
      <AppearIn rise>
        <header className="fn-lexicons-intro" aria-labelledby="fn-lexicons-title">
          <div>
            <span className="fn-kicker">Lexicon trends</span>
            <h1 id="fn-lexicons-title">Every lexicon in the Atmosphere</h1>
          </div>
          <div>
            <LexiconSearchBox />
          </div>
        </header>
      </AppearIn>

      <div className="fn-lexicons-grid">
        <TrendingLexicons showExploreAllLink={false} />
        <NewLexicons />
      </div>

      <AppearIn delay={0.08}>
        <BrowseAllLexicons />
      </AppearIn>

      <Freshness />
    </div>
  );
}

/**
 * Subtle line under the lists saying how current their counts are. UFOs
 * takes in the firehose live but rolls its counts up later, and the lists'
 * windows end where its counts do (utils/ufos/horizon.ts), so this names
 * that point rather than when the stream was last seen.
 */
function Freshness() {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    countsEnd().then((end) => {
      if (cancelled) return;
      const behind = hoursBehind(end, new Date());
      setLabel(
        behind
          ? `Counts through ${formatWhen(end)}, about ${behind} hours behind the firehose`
          : 'Counts up to the last hour',
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!label) return null;
  return (
    <p className="fn-freshness">{label}</p>
  );
}
