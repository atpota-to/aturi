'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { subscribeHash } from '@/components/explore/graph/fullScreen';
import { fmt } from '@/components/explore/graph/shared';
import NetworkExplorer from '@/components/explore/network/NetworkExplorer';
import NetworkView, { DEFAULT_PREFS, type GraphPrefs } from '@/components/explore/network/NetworkView';
import { closeGraph, GRAPH_QUERY_KEYS, isGraphHash, openGraph, setGraphQuery } from '@/components/explore/network/open';
import { GRAPH_SAMPLES, useGraphSample } from '@/components/explore/network/useGraphSample';
import { MIN_SPLIT, RUNS } from '@/lib/networkCommunities';
import { nodeNamed, viewBlocks, viewFor, type GraphSample } from '@/lib/networkGraph';
import { ToolCard, ToolError, ToolForm, ToolSection, ToolShell, ToolSkeleton } from './ToolFrame';
import { useToolQuery } from './useToolQuery';

const SLUG = 'graph';
const SAMPLE = GRAPH_SAMPLES[0];
/** The section the map is in, which the blocks section's button scrolls back to. */
const MAP_ID = 'graph-map';

/**
 * How the map's finer communities are found, for the notes: unlike the
 * file's own, they are worked out in the browser (lib/networkCommunities.ts).
 */
const finerNote = (many: string) =>
  `Not in the file: found in the browser when the map’s Communities menu asks for them. Each community is split again by the same method (Louvain, resolution 1), using only the ${many} among its own accounts, so every finer community sits inside one of the file’s; the finest are each of those split once more. A community under ${MIN_SPLIT} accounts is left whole. Each split is run ${RUNS} times with the accounts in a different order and the best run kept; a finer community’s firmness is how often two of its members were put together by the other runs.`;

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * The social graph explorer as a tool: a community's graph as a map, in
 * the page, with a button to give it the whole window. Experimental, and
 * for now it draws only the sample it ships with; the map itself takes any
 * graph file (src/lib/networkGraph.ts).
 *
 * The address holds what is being looked at (`?view=`, `?layer=`,
 * `?split=`, `?account=`, `?with=`), so a link reopens it. The field in the head card finds an
 * account and adds a history entry, as the other tools' inputs do; picking
 * on the map replaces the address instead, so Back never has to walk
 * through every dot that was clicked (network/open.ts).
 */
export default function SocialGraph() {
  const [{ view, layer, split, account, with: other }, setQuery] = useToolQuery(GRAPH_QUERY_KEYS);
  const [attempt, setAttempt] = useState(0);
  const state = useGraphSample(SAMPLE.id, attempt);
  const sample = state.status === 'done' ? state.sample : null;
  const [prefs, setPrefs] = useState<GraphPrefs>(DEFAULT_PREFS);

  // Full screen while the address carries the hash, and a moment longer
  // while it shrinks back into its button, as RelationshipHost does it.
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => '',
  );
  const open = isGraphHash(hash);
  const [leaving, setLeaving] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    setLeaving(!open);
  }
  useEffect(() => {
    if (!leaving) return undefined;
    // In case the animation never ends: a hidden tab doesn't run it.
    const t = window.setTimeout(() => setLeaving(false), 600);
    return () => window.clearTimeout(t);
  }, [leaving]);

  const examples = useMemo(() => (sample ? mostLinked(sample, 3).map((value) => ({ value })) : undefined), [sample]);
  // Every block in the file, whichever accounts the map is showing.
  const blocks = useMemo(() => (sample ? viewBlocks(sample, { ids: sample.nodes.map((_, i) => i) }) : null), [sample]);
  const onBlocks = layer === 'blocks';
  const switchLayer = () => {
    setQuery({ layer: onBlocks ? '' : 'blocks' }, { replace: true });
    document.getElementById(MAP_ID)?.scrollIntoView({ block: 'nearest' });
  };
  const params = new URLSearchParams(Object.entries({ view, layer, split, account, with: other }).filter(([, value]) => value));

  const form = (
    <ToolForm
      value={account}
      onSubmit={(v) => setQuery({ account: v.replace(/^@/, ''), with: '', view: '' })}
      label="Find an account in the graph"
      placeholder="A handle or DID from the sample"
      submitLabel="Find"
      examples={examples}
      mono
    />
  );

  const shared = sample
    ? { sample, viewId: viewFor(sample, view, account), layer, split, account, other, prefs, onPrefs: setPrefs, onQuery: setGraphQuery }
    : null;
  const full = shared && (open || leaving);

  return (
    <ToolShell slug={SLUG} wide form={form} share={params.size ? `/tools/${SLUG}?${params}` : undefined}>
      {state.status === 'error' ? (
        <ToolError onRetry={() => setAttempt((n) => n + 1)}>{state.message}</ToolError>
      ) : !sample || !shared ? (
        <ToolSkeleton rows={6} />
      ) : (
        <>
          {account && nodeNamed(sample, account) < 0 && (
            <ToolError>
              “{account}” isn’t in this graph. For now the explorer draws only the {sample.title} sample: {fmt(sample.nodes.length)} accounts, read on{' '}
              {day(sample.gathered)}.
            </ToolError>
          )}
          <ToolSection id={MAP_ID} title={`Sample: ${sample.title}`} meta={`Read on ${day(sample.gathered)}`}>
            <ToolCard flush className="fx-nx-card">
              {/* One map at a time: while it is full screen, the card keeps its place. */}
              {full ? <p className="fx-nx-away">Open full screen.</p> : <NetworkView {...shared} full={false} onFull={openGraph} />}
            </ToolCard>
          </ToolSection>
          <ToolSection title="What the sample shows">
            <ToolCard>
              <p className="fx-nx-summary-text">{sample.summary}</p>
              {sample.highlights.length > 0 && (
                <div className="fn-stat-grid fx-nx-highlights">
                  {sample.highlights.map((item) => (
                    <div key={item.label} className="fn-stat">
                      <span className="fn-stat-value">{item.value}</span>
                      <span className="fn-stat-label">{item.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </ToolCard>
          </ToolSection>
          {blocks && sample.blocks && (
            <ToolSection title="Blocks in the sample" meta={`Read on ${day(sample.blocks.gathered)}`}>
              <ToolCard>
                <p className="fx-nx-summary-text">
                  The same accounts, joined wherever one blocks another: a second layer over the map, chosen from its Layer menu. The lines become
                  blocks, a dot grows with the number of accounts here that block it, and the panel lists who is blocked most, who blocks most,
                  and which communities block which.
                </p>
                <div className="fn-stat-grid fx-nx-highlights">
                  {[
                    { value: fmt(blocks.count), label: 'blocks between its accounts' },
                    {
                      value: `${fmt(blocks.in.filter((list) => list.length).length)} of ${fmt(sample.nodes.length)}`,
                      label: 'accounts are blocked by another one here',
                    },
                    { value: fmt(blocks.mutual), label: 'pairs block each other' },
                    { value: fmt(blocks.listed), label: 'more blocks come through a block list' },
                  ].map((item) => (
                    <div key={item.label} className="fn-stat">
                      <span className="fn-stat-value">{item.value}</span>
                      <span className="fn-stat-label">{item.label}</span>
                    </div>
                  ))}
                </div>
                <p className="fx-nx-layer-switch">
                  <button type="button" className="fn-btn" onClick={switchLayer}>
                    {onBlocks ? `Back to ${sample.link.many} on the map` : 'Show the blocks on the map'}
                  </button>
                </p>
              </ToolCard>
            </ToolSection>
          )}
          {sample.notes.length > 0 && (
            <ToolSection title="How it was gathered">
              <ToolCard>
                <dl className="fx-nx-notes">
                  {[...sample.notes, ['Finer communities', finerNote(sample.link.many)]].map(([term, text]) => (
                    <div key={term}>
                      <dt className="fn-dt">{term}</dt>
                      <dd>{text}</dd>
                    </div>
                  ))}
                </dl>
              </ToolCard>
            </ToolSection>
          )}
        </>
      )}
      {full &&
        createPortal(
          <NetworkExplorer {...shared} leaving={!open} onLeft={() => setLeaving(false)} onClose={closeGraph} />,
          document.body,
        )}
    </ToolShell>
  );
}

/** The handles of the accounts with the most links in the whole file, for the field's examples. */
function mostLinked(sample: GraphSample, count: number): string[] {
  const degree = sample.nodes.map(() => 0);
  sample.links.forEach((list, i) => {
    degree[i] += list.length;
    for (const j of list) degree[j] += 1;
  });
  return degree
    .map((d, i) => ({ d, i }))
    .sort((a, b) => b.d - a.d || a.i - b.i)
    .slice(0, count)
    .map(({ i }) => sample.nodes[i].handle);
}
