'use client';

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Maximize2, Minus, Plus, Scan, Search, Shapes, SlidersHorizontal, Type, X } from 'lucide-react';
import PageToolbar from '@/components/PageToolbar';
import {
  areLinked,
  buildView,
  facetCounts,
  findNode,
  pathBetween,
  searchNodes,
  sharedLinks,
  type GraphFacetValue,
  type GraphSample,
} from '@/lib/networkGraph';
import { fmt } from '../graph/shared';
import NetworkCanvas, { type CanvasHandle, type LinksMode, type ZoomState } from './NetworkCanvas';
import NetworkSide, { sameSpot, type Spot } from './NetworkSide';
import type { GraphQuery } from './open';

/** How the map is drawn. Kept by the tool, so the map in the page and the full-screen one agree. */
export type GraphPrefs = {
  /** The facet the dots are coloured by, or -1 for their community. */
  colorBy: number;
  links: LinksMode;
  territories: boolean;
  names: boolean;
};

export const DEFAULT_PREFS: GraphPrefs = { colorBy: 0, links: 'near', territories: true, names: true };

/**
 * The colours of a facet's values, from the graph drawings' own palette
 * (graph.css), so they follow the theme: one each for up to four values,
 * and the quiet grey for the value a facet marks as its background.
 */
const PALETTE = ['var(--g-mutual)', 'var(--g-following)', 'var(--g-follower)', 'var(--g-second)'];
const MUTED = 'var(--g-further)';
const colorOfValue = (values: readonly GraphFacetValue[], value: number) =>
  values[value].muted ? MUTED : PALETTE[values.slice(0, value).filter((v) => !v.muted).length % PALETTE.length];
const colorOfCluster = (c: number) => PALETTE[c % PALETTE.length];

const SHEET_ID = 'fx-nx-tools';
const FOUND = 8;

/**
 * The social graph explorer: the map, the tools over it and the details
 * beside it. Drawn twice from the same state, never at once: in the tool
 * page's card, and full screen in the thread explorer's frame (`full`,
 * inside NetworkExplorer), where it also draws the frame's header and the
 * phone's bottom toolbar.
 *
 * What is being looked at comes from the address (`viewId`, `account`,
 * `other`) and goes back to it (`onQuery`); how it is drawn is `prefs`.
 * What is only passing (the search, what the key narrows the map to, the
 * zoom) lives here and starts again when the map moves between the page
 * and the full screen.
 */
export default function NetworkView({
  sample,
  viewId,
  account,
  other: otherName,
  prefs,
  onPrefs,
  full,
  onQuery,
  onFull,
  onClose,
  sheet = false,
  onSheet,
  escapeRef,
}: {
  sample: GraphSample;
  viewId: string;
  account: string;
  other: string;
  prefs: GraphPrefs;
  onPrefs: (next: GraphPrefs) => void;
  full: boolean;
  onQuery: (next: Partial<GraphQuery>) => void;
  onFull?: () => void;
  onClose?: () => void;
  /** Full screen on a phone: whether the search and options are up as a sheet. The explorer's frame owns it (graph.css keys off the frame). */
  sheet?: boolean;
  onSheet?: (open: boolean) => void;
  /** Full screen: what Escape undoes here before it closes the explorer. Returns whether it undid anything. */
  escapeRef?: RefObject<(() => boolean) | null>;
}) {
  const view = useMemo(() => buildView(sample, viewId), [sample, viewId]);
  const selected = useMemo(() => findNode(sample, view, account), [sample, view, account]);
  const found = useMemo(() => (selected >= 0 ? findNode(sample, view, otherName) : -1), [sample, view, selected, otherName]);
  const other = found === selected ? -1 : found;

  const canvasRef = useRef<CanvasHandle>(null);
  const [zoom, setZoom] = useState<ZoomState>({ atMin: false, atMax: false });
  const [spot, setSpot] = useState<Spot | null>(null);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState(-1);
  const [openOn] = useState(selected);

  // The key and the lists name positions in one view; another view starts clean.
  const [seenView, setSeenView] = useState(view);
  if (seenView !== view) {
    setSeenView(view);
    setSpot(null);
    setPreview(-1);
  }

  const colorable = sample.facets.map((f, i) => ({ f, i })).filter(({ f }) => !f.list);
  const colorBy = prefs.colorBy >= 0 && sample.facets[prefs.colorBy] && !sample.facets[prefs.colorBy].list ? prefs.colorBy : -1;
  const valueColor = (facet: number, value: number) => colorOfValue(sample.facets[facet].values, value);
  const colors = useMemo(
    () =>
      view.ids.map((id, pos) =>
        colorBy < 0 ? colorOfCluster(view.cluster[pos]) : colorOfValue(sample.facets[colorBy].values, sample.nodes[id].f[colorBy]),
      ),
    [sample, view, colorBy],
  );

  const shared = useMemo(() => (selected >= 0 && other >= 0 ? sharedLinks(view, selected, other) : []), [view, selected, other]);
  const chain = useMemo(
    () => (selected >= 0 && other >= 0 && !shared.length && !areLinked(view, selected, other) ? pathBetween(view, selected, other) : null),
    [view, selected, other, shared],
  );
  const matches = useMemo(() => searchNodes(sample, view, query), [sample, view, query]);
  const searching = query.trim().length > 0;

  const spotted = useMemo(() => {
    if (!spot) return null;
    const out = new Set<number>();
    view.ids.forEach((id, pos) => {
      if (spot.kind === 'cluster' ? view.cluster[pos] === spot.cluster : sample.nodes[id].f[spot.facet] === spot.value) out.add(pos);
    });
    return out;
  }, [sample, view, spot]);

  // What the map keeps at full strength, most specific first: the pair and
  // what joins it, the picked account and its links, what the key or a list
  // narrowed it to, then whatever the search finds.
  const lit = useMemo(() => {
    if (selected >= 0 && other >= 0) return new Set([selected, other, ...shared, ...(chain ?? [])]);
    if (selected >= 0) return new Set([selected, ...view.adj[selected]]);
    if (spotted) return spotted;
    return searching ? new Set(matches) : null;
  }, [view, selected, other, shared, chain, spotted, searching, matches]);

  const nameAt = (pos: number) => sample.nodes[view.ids[pos]].handle || sample.nodes[view.ids[pos]].did;
  // The account last picked here. One that arrives any other way (the
  // page's own field, a link, Back) is brought to the middle of the map,
  // since nothing says it is on screen.
  const pickedHere = useRef(selected);
  useEffect(() => {
    if (selected >= 0 && selected !== pickedHere.current) canvasRef.current?.focusOn(selected);
    pickedHere.current = selected;
  }, [selected]);
  const open = (pos: number) => {
    pickedHere.current = pos;
    onQuery({ account: pos < 0 ? '' : nameAt(pos), with: '' });
  };
  // Another view may not draw the accounts picked in this one.
  const changeView = (id: string) => {
    const to = sample.views.find((v) => v.id === id);
    const drawn = (pos: number) => pos < 0 || !to || to.nodes === null || to.nodes.includes(view.ids[pos]);
    onQuery({
      view: id === sample.views[0].id ? '' : id,
      ...(!drawn(selected) ? { account: '', with: '' } : !drawn(other) ? { with: '' } : {}),
    });
  };
  const compare = (pos: number) => onQuery({ with: pos < 0 || pos === selected ? '' : nameAt(pos) });
  const { one, many } = sample.link;

  // A click on the map: an account opens; with one open, another is
  // compared with it, and a second click on that one opens it instead.
  // Empty ground undoes the last thing picked.
  const pick = (pos: number) => {
    if (pos < 0) {
      if (other >= 0) compare(-1);
      else if (selected >= 0) open(-1);
      else if (spot) setSpot(null);
    } else if (selected < 0 || pos === other) open(pos);
    else if (pos === selected) {
      if (other >= 0) compare(-1);
      else open(-1);
    } else compare(pos);
  };

  useEffect(() => {
    if (!escapeRef) return undefined;
    escapeRef.current = () => {
      if (other >= 0) onQuery({ with: '' });
      else if (selected >= 0) onQuery({ account: '', with: '' });
      else if (spot) setSpot(null);
      else return false;
      return true;
    };
    return () => {
      escapeRef.current = null;
    };
  });

  const tipFor = (pos: number) => {
    const node = sample.nodes[view.ids[pos]];
    const lines = [`${fmt(view.degree[pos])} ${view.degree[pos] === 1 ? one : many} here · community ${view.clusters[view.cluster[pos]]}`];
    if (colorBy >= 0) lines.push(sample.facets[colorBy].values[node.f[colorBy]].label);
    if (selected >= 0 && pos !== selected) {
      const common = sharedLinks(view, selected, pos).length;
      const linked = areLinked(view, selected, pos);
      lines.push(`${linked ? `A ${one}` : `Not a ${one}`} of @${nameAt(selected)} · ${fmt(common)} in common`);
    }
    const hint =
      selected < 0 ? 'Click for details' : pos === selected ? undefined : pos === other ? 'Click again to open' : `Click to compare with @${nameAt(selected)}`;
    return { title: `@${node.handle}`, lines, hint };
  };

  const locate = (pos: number) => canvasRef.current?.focusOn(pos);
  const choose = (pos: number) => {
    open(pos);
    setQuery('');
    locate(pos);
    onSheet?.(false);
  };

  /* ── The key: what each colour is, and a way to narrow the map to it ── */

  const keyCounts = useMemo(() => (colorBy >= 0 ? facetCounts(sample, view, colorBy) : []), [sample, view, colorBy]);
  const key = (
    <ul className="fx-graph-legend fx-nx-key" aria-label={colorBy >= 0 ? sample.facets[colorBy].label : 'Community'}>
      {(colorBy >= 0
        ? sample.facets[colorBy].values.map((value, i) => ({
            spot: { kind: 'facet', facet: colorBy, value: i } as Spot,
            color: valueColor(colorBy, i),
            label: value.label,
            hint: value.hint,
            n: keyCounts[i],
          }))
        : view.clusters.map((label, c) => ({
            spot: { kind: 'cluster', cluster: c } as Spot,
            color: colorOfCluster(c),
            label: `Community ${label}`,
            hint: undefined,
            n: view.cluster.filter((cl) => cl === c).length,
          }))
      )
        .filter((item) => item.n > 0)
        .map((item) => (
          <li key={item.label}>
            <button
              type="button"
              aria-pressed={sameSpot(spot, item.spot)}
              title={`${fmt(item.n)} ${item.n === 1 ? 'account' : 'accounts'}${item.hint ? ` · ${item.hint}` : ''}. Click to show only these.`}
              onClick={() => setSpot(sameSpot(spot, item.spot) ? null : item.spot)}
            >
              <span className="fx-graph-swatch" style={{ background: item.color }} aria-hidden />
              {item.label}
            </button>
          </li>
        ))}
    </ul>
  );

  const zoomTools = (
    <>
      <button type="button" className="fx-graph-tool" onClick={() => canvasRef.current?.zoomBy(0.8)} disabled={zoom.atMin} aria-label="Zoom out">
        <Minus size={14} aria-hidden />
      </button>
      <button type="button" className="fx-graph-tool" onClick={() => canvasRef.current?.zoomBy(1.25)} disabled={zoom.atMax} aria-label="Zoom in">
        <Plus size={14} aria-hidden />
      </button>
      <button type="button" className="fx-graph-tool" onClick={() => canvasRef.current?.fit()}>
        <Scan size={14} aria-hidden />
        Fit
      </button>
    </>
  );

  const spotLabel = !spot
    ? null
    : spot.kind === 'cluster'
      ? `Community ${view.clusters[spot.cluster]}`
      : sample.facets[spot.facet].values[spot.value].label;

  const bar = (
    <div id={full ? SHEET_ID : undefined} className={full ? 'fx-tx-bar fx-nx-bar' : 'fx-nx-bar'} role="toolbar" aria-label="Map tools">
      <FindBox
        query={query}
        onQuery={setQuery}
        matches={matches}
        rowFor={(pos) => ({
          handle: nameAt(pos),
          sub: `${fmt(view.degree[pos])} ${many} · community ${view.clusters[view.cluster[pos]]}`,
        })}
        onChoose={choose}
        onPreview={setPreview}
      />
      <span className="fx-tx-bar-group">
        {sample.views.length > 1 && (
          <label className="fx-tx-select">
            <span className="fx-tx-visually-hidden">Accounts shown</span>
            <select value={view.id} onChange={(e) => changeView(e.target.value)}>
              {sample.views.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="fx-tx-select">
          <span className="fx-tx-visually-hidden">Colour by</span>
          <select value={colorBy} onChange={(e) => onPrefs({ ...prefs, colorBy: Number(e.target.value) })}>
            {colorable.map(({ f, i }) => (
              <option key={f.key} value={i}>
                Colour: {f.label.toLowerCase()}
              </option>
            ))}
            <option value={-1}>Colour: community</option>
          </select>
        </label>
        <label className="fx-tx-select">
          <span className="fx-tx-visually-hidden">Links drawn</span>
          <select value={prefs.links} onChange={(e) => onPrefs({ ...prefs, links: e.target.value as LinksMode })}>
            <option value="near">Closest links</option>
            <option value="all">Every link</option>
            <option value="none">No links</option>
          </select>
        </label>
      </span>
      <span className="fx-tx-bar-group" role="group" aria-label="Show">
        <Toggle on={prefs.territories} onChange={(on) => onPrefs({ ...prefs, territories: on })} label="Communities" title="Shade the ground each community holds">
          <Shapes size={14} aria-hidden />
        </Toggle>
        <Toggle on={prefs.names} onChange={(on) => onPrefs({ ...prefs, names: on })} label="Names" title="Name the most linked accounts; zooming in names more">
          <Type size={14} aria-hidden />
        </Toggle>
      </span>
      <div className="fx-tx-summary fx-nx-summary">
        {spotLabel && spotted ? (
          <button type="button" className="fx-tx-stat" onClick={() => setSpot(null)} title="Show every account again">
            <X size={13} aria-hidden />
            Only {spotLabel}: {fmt(spotted.size)}
          </button>
        ) : (
          <>
            <span className="fx-tx-stat">{fmt(view.ids.length)} accounts</span>
            <span className="fx-tx-stat">
              {fmt(view.links)} pairs of {many}
            </span>
          </>
        )}
      </div>
    </div>
  );

  const label = `Map of ${fmt(view.ids.length)} accounts in ${view.clusters.length} communities, joined where two are ${many}. The lists beside it hold every account and community as buttons.`;
  const body = (
    <div className="fx-nx-body" data-picked={selected >= 0 || undefined}>
      <NetworkCanvas
        ref={canvasRef}
        sample={sample}
        view={view}
        colors={colors}
        clusterColors={colorBy < 0 ? view.clusters.map((_, c) => colorOfCluster(c)) : undefined}
        lit={lit}
        selected={selected}
        other={other}
        shared={shared}
        chain={chain}
        preview={preview}
        linksMode={prefs.links}
        showTerritories={prefs.territories}
        showNames={prefs.names}
        plainWheel={full}
        openOn={openOn}
        label={label}
        tipFor={tipFor}
        onPick={pick}
        onZoom={setZoom}
      />
      <div className="fx-nx-side">
        <NetworkSide
          sample={sample}
          view={view}
          colorBy={colorBy}
          valueColor={valueColor}
          clusterColor={colorOfCluster}
          selected={selected}
          other={other}
          shared={shared}
          chain={chain}
          spot={spot}
          onSpot={setSpot}
          onOpen={open}
          onCompare={compare}
          onPreview={setPreview}
          onLocate={locate}
        />
      </div>
    </div>
  );

  if (!full) {
    return (
      <div className="fx-nx fx-nx-inline">
        <div className="fx-nx-inline-head">
          {key}
          <div className="fx-tx-tools">
            {zoomTools}
            {onFull && (
              <button type="button" className="fx-graph-tool" onClick={onFull}>
                <Maximize2 size={14} aria-hidden />
                Full screen
              </button>
            )}
          </div>
        </div>
        {bar}
        {body}
      </div>
    );
  }

  return (
    <>
      <div className="fx-tx-head">
        <div className="fx-tx-title">
          <h2 id="fx-nx-title">Social graph</h2>
          <span className="fx-graph-status">
            {sample.title} sample · {fmt(view.ids.length)} accounts
          </span>
        </div>
        <div className="fx-tx-keys">{key}</div>
        <div className="fx-tx-tools">
          {zoomTools}
          <button type="button" className="fx-graph-tool fx-tx-close" onClick={onClose}>
            <X size={14} aria-hidden />
            Close
          </button>
        </div>
      </div>
      {bar}
      {body}
      {/* On a phone the header's controls move down here, under the thumb,
          and the search and options open from it as a sheet, as the thread
          explorer's do (graph.css). */}
      <PageToolbar
        label="Social graph"
        start={[
          {
            id: 'tools',
            label: 'Search and options',
            wide: true,
            icon: searching ? <Search size={17} aria-hidden /> : <SlidersHorizontal size={17} aria-hidden />,
            text: searching ? query : undefined,
            status: searching ? fmt(matches.length) : undefined,
            expanded: sheet,
            controls: SHEET_ID,
            onClick: () => onSheet?.(!sheet),
          },
        ]}
        end={[
          { id: 'out', group: 'Zoom', label: 'Zoom out', icon: <Minus size={18} aria-hidden />, onClick: () => canvasRef.current?.zoomBy(0.8), disabled: zoom.atMin },
          { id: 'in', group: 'Zoom', label: 'Zoom in', icon: <Plus size={18} aria-hidden />, onClick: () => canvasRef.current?.zoomBy(1.25), disabled: zoom.atMax },
          { id: 'fit', label: 'Fit the map to the screen', icon: <Scan size={17} aria-hidden />, onClick: () => canvasRef.current?.fit() },
          { id: 'close', label: 'Close', icon: <X size={19} aria-hidden />, onClick: () => onClose?.() },
        ]}
      />
    </>
  );
}

function Toggle({
  on,
  onChange,
  label,
  title,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <button type="button" className="fx-graph-tool fx-tx-toggle" aria-pressed={on} data-on={on || undefined} onClick={() => onChange(!on)} title={title}>
      {children}
      <span className="fx-tx-tool-label">{label}</span>
    </button>
  );
}

/**
 * Find an account by its handle: the matches drop down under the field,
 * most linked first, and the map fades everything else back as you type.
 * Arrow keys move through them and Enter opens one, which also brings it
 * to the middle of the map.
 */
function FindBox({
  query,
  onQuery,
  matches,
  rowFor,
  onChoose,
  onPreview,
}: {
  query: string;
  onQuery: (q: string) => void;
  matches: number[];
  rowFor: (pos: number) => { handle: string; sub: string };
  onChoose: (pos: number) => void;
  onPreview: (pos: number) => void;
}) {
  const listId = useId();
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(false);
  const shown = matches.slice(0, FOUND);
  const active = Math.min(at, shown.length - 1);
  const searching = query.trim().length > 0;
  const expanded = open && searching && shown.length > 0;

  const move = (to: number) => {
    setAt(to);
    onPreview(shown[to] ?? -1);
  };
  const choose = (pos: number) => {
    setOpen(false);
    onPreview(-1);
    onChoose(pos);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!shown.length) return;
      e.preventDefault();
      setOpen(true);
      move((active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown.length) choose(shown[Math.max(0, active)]);
    } else if (e.key === 'Escape' && query) {
      // Clears the search first; a second Esc goes on to the explorer.
      e.stopPropagation();
      onQuery('');
      onPreview(-1);
    }
  };

  return (
    <div className="fx-tx-people fx-nx-find">
      <div className="fx-tx-search" data-active={searching || undefined}>
        <Search size={14} aria-hidden className="fx-tx-search-icon" />
        <input
          type="search"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
          value={query}
          placeholder="Find an account"
          aria-label="Find an account in the graph by its handle"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => {
            onQuery(e.target.value);
            setAt(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            onPreview(-1);
          }}
          onKeyDown={onKeyDown}
        />
        {searching && (
          <span className="fx-tx-search-count" role="status" aria-live="polite">
            {matches.length ? `${fmt(matches.length)} found` : 'No matches'}
          </span>
        )}
      </div>
      <div className="fx-tx-pop fx-nx-found" hidden={!expanded}>
        <ul id={listId} className="fx-tx-pop-list" role="listbox" aria-label="Accounts found">
          {expanded &&
            shown.map((pos, i) => {
              const row = rowFor(pos);
              return (
                <li
                  key={pos}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className="fx-tx-person fx-nx-option"
                  // Before the field's blur closes the list.
                  onPointerDown={(e) => e.preventDefault()}
                  onPointerEnter={() => move(i)}
                  onClick={() => choose(pos)}
                >
                  <span className="fx-tx-person-face" aria-hidden>
                    {row.handle.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="fx-tx-person-names">
                    <span className="fx-tx-person-name">{row.handle}</span>
                    <span className="fx-tx-person-sub">{row.sub}</span>
                  </span>
                </li>
              );
            })}
        </ul>
        {matches.length > FOUND && <p className="fx-tx-pop-note">{fmt(matches.length - FOUND)} more: keep typing to narrow them down.</p>}
      </div>
    </div>
  );
}
