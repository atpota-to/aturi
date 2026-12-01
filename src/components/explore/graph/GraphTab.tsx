'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { relationOf } from '@/lib/socialGraph';
import {
  forgetNeighbourhood,
  loadNeighbourhood,
  STAGE_LABELS,
  STAGE_ORDER,
  type Neighbourhood,
} from '@/utils/atproto/graphData';
import { Segmented } from '../lexicons/primitives';
import { ExchangeAccount } from './ExchangeView';
import { FlowAccount } from './FlowView';
import { LedgerAccount } from './LedgerView';
import { OrbitAccount } from './OrbitView';
import { GraphDetail, GraphTip, Legend, atName, fmt, usePickedDetails, type GraphFocus } from './shared';

export const GRAPH_LAYOUTS = ['orbit', 'ledger', 'flow', 'exchange'] as const;
export type GraphLayout = (typeof GRAPH_LAYOUTS)[number];

export const GRAPH_LAYOUT_OPTIONS: { value: GraphLayout; label: string }[] = [
  { value: 'orbit', label: 'Orbit' },
  { value: 'ledger', label: 'Ledger' },
  { value: 'flow', label: 'Flow' },
  { value: 'exchange', label: 'Exchange' },
];

/**
 * The account's Graph tab: who sits around it, in four views of the same
 * read. Orbit shows where everyone sits at once, Ledger who engages with
 * whom, Flow lets you walk outward from the account one relationship at a
 * time, and Exchange counts engagement as relationships, in, out and both
 * ways. The layout is kept in the address (`?layout=`), so Back and a
 * shared link land on the same view.
 *
 * Nothing is read until the tab is opened; the read is staged (see
 * graphData.ts). A finished read is kept in the browser for a day
 * (graphStore.ts) and shown again without a request; the head says how old
 * it is and Refresh reads it again. A progress bar names each stage as it runs, and the drawing
 * fills in underneath it as the data lands: dots appear as accounts are
 * found and move rings as follows are checked.
 *
 * The drawing gets the full width until someone in it is clicked, and their
 * details slide in beside it (usePickedDetails). The account itself isn't
 * described: it is in the explorer's left pane already.
 */
export default function GraphTab({ identity }: { identity: IdentityBundle }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const param = searchParams.get('layout');
  const layout: GraphLayout = (GRAPH_LAYOUTS as readonly string[]).includes(param ?? '') ? (param as GraphLayout) : 'orbit';
  const [data, setData] = useState<Neighbourhood | null>(null);
  const [failed, setFailed] = useState(false);
  // Bumped by Refresh, to run the read below again once the kept one is gone.
  const [reads, setReads] = useState(0);
  const {
    picked: selected,
    pick,
    preview,
    tip,
    tipPicked,
    rootRef,
    closePane,
    onKeyDown,
    drawingProps,
  } = usePickedDetails<HTMLDivElement>(layout === 'orbit');

  useEffect(() => {
    const ac = new AbortController();
    loadNeighbourhood({ did: identity.did, pds: identity.pds }, setData, ac.signal).then((done) => {
      if (!done && !ac.signal.aborted) setFailed(true);
    });
    return () => ac.abort();
  }, [identity.did, identity.pds, reads]);

  async function refresh() {
    setData(null);
    setFailed(false);
    await forgetNeighbourhood(identity.did);
    setReads((n) => n + 1);
  }

  function selectLayout(next: GraphLayout) {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'orbit') params.delete('layout');
    else params.set('layout', next);
    const qs = params.toString();
    router.replace(qs ? `?${qs}` : '?', { scroll: false });
  }

  // The thread explorer's error card (graph.css), in place of the legacy red
  // box, with Refresh to read again rather than leaving the page.
  if (failed && !data) {
    return (
      <div className="fx-tx-error" role="alert">
        <p className="fx-tx-error-kicker">
          <TriangleAlert size={14} aria-hidden />
          Couldn’t read
        </p>
        <h3>This account’s graph couldn’t be read</h3>
        <p>The AppView didn’t answer for its followers or engagement. It may be having trouble; try again in a moment.</p>
        <div>
          <button type="button" className="fx-btn fx-btn-sm" onClick={refresh}>
            <RefreshCw size={13} aria-hidden />
            Try again
          </button>
        </div>
      </div>
    );
  }

  const subjectName = data ? atName(data.subject) : identity.handle ? `@${identity.handle}` : 'this account';
  const empty = data?.stage === 'done' && data.people.length === 0;
  const loading = !data || data.stage !== 'done';
  // The read keeps going after a click, so the details follow the latest
  // copy of whoever was clicked rather than the one the click caught.
  const latest = selected?.kind === 'person' ? data?.people.find((p) => p.did === selected.person.did) : undefined;
  const shown: GraphFocus | null = latest && selected?.kind === 'person' ? { ...selected, person: latest } : selected;

  return (
    <div ref={rootRef} className="fx-graph" data-pick onKeyDown={onKeyDown}>
      <div className="fx-graph-head">
        <Segmented ariaLabel="Graph layout" options={GRAPH_LAYOUT_OPTIONS} value={layout} onChange={selectLayout} />
        {!loading && (
          <>
            <p className="fx-graph-status">
              {fmt(data.people.length)} accounts ·{' '}
              <time dateTime={new Date(data.windowEnd).toISOString()} title={new Date(data.windowEnd).toLocaleString()}>
                read {readAgo(data.windowEnd)}
              </time>
            </p>
            <button type="button" className="fx-btn fx-btn-sm fx-graph-refresh" onClick={refresh}>
              <RefreshCw size={13} aria-hidden />
              Refresh
            </button>
          </>
        )}
      </div>
      {loading && <GraphProgress data={data} />}
      {empty ? (
        <p className="explore-placeholder">
          Nothing to draw: this account follows no one and nobody engaged either way in the last 30 days.
        </p>
      ) : data ? (
        <>
          {/* Exchange names its own directions on its figures, so it carries no
              key, and Flow shows its own once it draws people (FlowAccount). */}
          {layout === 'orbit' && <Legend subject={subjectName} />}
          <div className="fx-graph-split" data-open={shown ? '' : undefined}>
            <div className="fx-graph-main" {...drawingProps}>
              {layout === 'orbit' && <OrbitAccount data={data} focus={shown} onFocus={preview} onSelect={pick} />}
              {layout === 'ledger' && <LedgerAccount data={data} focus={shown} onFocus={preview} onSelect={pick} />}
              {layout === 'flow' && <FlowAccount data={data} focus={shown} onFocus={preview} onSelect={pick} />}
              {layout === 'exchange' && <ExchangeAccount data={data} focus={shown} onFocus={preview} onSelect={pick} />}
            </div>
            {shown && (
              <GraphDetail focus={shown} subjectName={subjectName} subjectDid={identity.did} onClose={closePane} />
            )}
          </div>
          {tip && <GraphTip tip={tip} picked={tipPicked} subjectName={subjectName} />}
        </>
      ) : (
        <div className="fx-graph-placeholder" aria-hidden />
      )}
    </div>
  );
}

/** How long ago a read started, in words: "just now", "12 minutes ago", "3 hours ago". */
function readAgo(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'} ago`;
}

/**
 * The read, as it happens: one segment per stage, filling as the stage runs,
 * and a line naming the stage with what has been found so far. The stage name
 * is the live region; the running counts change too often to announce.
 */
function GraphProgress({ data }: { data: Neighbourhood | null }) {
  const stage = data?.stage ?? 'follows';
  const at = Math.max(0, STAGE_ORDER.indexOf(stage));
  const done = data?.stageDone ?? 0;
  const found: string[] = [];
  if (data && at > 0) found.push(`${fmt(data.follows.length)} follows`);
  if (data && at > 1) found.push(`${fmt(data.people.filter((p) => relationOf(p) === 'mutual').length)} follow back`);
  if (data && at > 2) found.push(`${fmt(data.records)} of their likes, reposts and posts`);
  if (data && at > 3) found.push(`${fmt(data.people.filter((p) => p.in > 0).length)} accounts engaged with them`);
  return (
    <div className="fx-graph-progress">
      <div
        className="fx-graph-progress-track"
        role="progressbar"
        aria-label="Reading this account’s graph"
        aria-valuemin={0}
        aria-valuemax={STAGE_ORDER.length}
        aria-valuenow={at + done}
      >
        {STAGE_ORDER.map((s, i) => (
          <span key={s} className="fx-graph-progress-step" data-state={i < at ? 'done' : i === at ? 'active' : undefined}>
            <span style={{ width: `${i < at ? 100 : i === at ? Math.max(6, done * 100) : 0}%` }} />
          </span>
        ))}
      </div>
      <p className="fx-graph-progress-text">
        <span role="status">{STAGE_LABELS[stage]}…</span>
        {found.length > 0 && <span className="fx-graph-progress-found"> {found.join(' · ')}</span>}
      </p>
    </div>
  );
}
