'use client';

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { select, zoom as zoomBehavior, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3';
import { getReduceMotionSnapshot } from '@/lib/a11y';
import {
  allLinks,
  areLinked,
  BADGE_RISE,
  badgesShown,
  badgeWidth,
  blockWay,
  clusterAnchors,
  dotGrowth,
  dotScale,
  fitTransform,
  labelBudget,
  labelPlan,
  linkPath,
  nearestLinks,
  nodeAt,
  territories,
  type GraphBlocks,
  type GraphSample,
  type GraphTransform,
  type GraphView,
} from '@/lib/networkGraph';

export type LinksMode = 'near' | 'all' | 'none';

export type CanvasHandle = {
  zoomBy: (factor: number) => void;
  fit: () => void;
  /** Bring an account to the middle, zoomed in far enough to read its neighbours' names. */
  focusOn: (pos: number) => void;
};

export type ZoomState = { atMin: boolean; atMax: boolean };

/** How far out and in the map goes, as multiples of the zoom that fits it. */
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 16;
/** A community's shade: alternating, so neighbours are told apart without colour. */
const SHADES = [0.085, 0.04, 0.125, 0.06];

/**
 * The map itself: every account a dot, as wide as it has links, coloured
 * by whatever the key says, on the ground its community holds. It pans by
 * dragging and zooms by wheel, pinch or the buttons (d3-zoom); zooming in
 * pulls the dots apart faster than it grows them, and names more of them.
 *
 * Pointing at a dot names it and previews its links; a click picks it, and
 * the owner decides what that means (`onPick`). What is picked, compared
 * and spotlit all come in as props: this draws, and keeps only where the
 * window is and what the pointer is on.
 *
 * With `blocks` the map is on its blocks layer: `view` is `blocksView`'s,
 * so every line is a block, drawn in the danger colour, and the picked
 * account's are told apart by which way they run (solid for the ones it
 * made, dashed for the ones made on it, dotted for those through a list).
 *
 * In the page (`plainWheel` false) a wheel scrolls the page as usual and
 * zooms only with Ctrl or ⌘, which is also what a trackpad pinch sends,
 * and one finger scrolls the page past the map. Full screen there is
 * nothing to scroll, so the wheel zooms and one finger pans.
 */
const NetworkCanvas = forwardRef<
  CanvasHandle,
  {
    sample: GraphSample;
    view: GraphView;
    /** Each account's colour, by position in the view. */
    colors: readonly string[];
    /** Each community's colour, where the map is coloured by community. */
    clusterColors?: readonly string[];
    /**
     * Each community's community in the file, where the view's are finer
     * ones found inside those: their ground is cut out of their parent's,
     * and the parent's edge is drawn over it.
     */
    parents?: readonly number[];
    /** The accounts kept at full strength; null for all of them. */
    lit: ReadonlySet<number> | null;
    selected: number;
    other: number;
    /** With a pair picked: the accounts linked to both. */
    shared: readonly number[];
    /** With a pair picked that isn't linked: the chain that joins them, ends included. */
    chain: readonly number[] | null;
    /** The view's blocks, when they are what the map draws. */
    blocks?: GraphBlocks | null;
    /** An account pointed at outside the map, in a list beside it. */
    preview: number;
    linksMode: LinksMode;
    showTerritories: boolean;
    showNames: boolean;
    plainWheel: boolean;
    /** The account the map opens on, or -1 to open on the whole of it. Read once. */
    openOn: number;
    label: string;
    tipFor: (pos: number) => { title: string; lines: string[]; hint?: string };
    onPick: (pos: number) => void;
    onZoom: (state: ZoomState) => void;
  }
>(function NetworkCanvas(
  {
    sample,
    view,
    colors,
    clusterColors,
    parents,
    lit,
    selected,
    other,
    shared,
    chain,
    blocks,
    preview,
    linksMode,
    showTerritories,
    showNames,
    plainWheel,
    openOn,
    label,
    tipFor,
    onPick,
    onZoom,
  },
  ref,
) {
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [t, setT] = useState<GraphTransform>({ k: 1, x: 0, y: 0 });
  const [hover, setHover] = useState(-1);
  // Whether the window is still where Fit put it: then a resize, or another
  // view, fits again instead of leaving the map off to one side.
  const fittedRef = useRef(true);
  const wheelRef = useRef(plainWheel);
  const onZoomRef = useRef(onZoom);
  const lastZoom = useRef<ZoomState>({ atMin: false, atMax: false });
  useEffect(() => {
    wheelRef.current = plainWheel;
    onZoomRef.current = onZoom;
  });

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = () => setSize({ w: Math.round(box.clientWidth), h: Math.round(box.clientHeight) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  const fit = useMemo(() => fitTransform(view, Math.max(size.w, 1), Math.max(size.h, 1), 18), [view, size]);
  const ready = size.w > 0 && size.h > 0;

  // A layout effect, and declared before the one that fits: the commit that
  // first has a size must have the behaviour by the time it is fitted.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const zoom = zoomBehavior<SVGSVGElement, unknown>()
      .filter((event: Event) => {
        if (event.type === 'wheel') {
          const e = event as WheelEvent;
          return wheelRef.current || e.ctrlKey || e.metaKey;
        }
        if (event.type.startsWith('touch')) return wheelRef.current || (event as TouchEvent).touches.length > 1;
        return !(event as MouseEvent).button;
      })
      .on('zoom', (event: { transform: ZoomTransform; sourceEvent: Event | null }) => {
        const { k, x, y } = event.transform;
        if (event.sourceEvent) fittedRef.current = false;
        setT({ k, x, y });
        const [min, max] = zoom.scaleExtent();
        const next = { atMin: k <= min * 1.001, atMax: k >= max * 0.999 };
        if (next.atMin !== lastZoom.current.atMin || next.atMax !== lastZoom.current.atMax) {
          lastZoom.current = next;
          onZoomRef.current(next);
        }
      });
    zoomRef.current = zoom;
    // A double click is two picks, not a zoom.
    select(svg).call(zoom).on('dblclick.zoom', null);
    return () => {
      select(svg).on('.zoom', null);
      zoomRef.current = null;
    };
  }, [ready]);

  const moveTo = (to: ZoomTransform, ms: number) => {
    const svg = svgRef.current;
    const zoom = zoomRef.current;
    if (!svg || !zoom) return;
    if (ms && !getReduceMotionSnapshot()) select(svg).transition().duration(ms).call(zoom.transform, to);
    else select(svg).call(zoom.transform, to);
  };
  const fitted = () => zoomIdentity.translate(fit.x, fit.y).scale(fit.k);

  // Another view's accounts are other accounts: whoever was pointed at is gone.
  const [seen, setSeen] = useState(view);
  if (seen !== view) {
    setSeen(view);
    setHover(-1);
  }

  const fitFor = useRef<GraphView | null>(null);
  useLayoutEffect(() => {
    const zoom = zoomRef.current;
    if (!zoom || !ready) return;
    // A new view starts fitted.
    const first = fitFor.current === null;
    if (fitFor.current !== view) {
      fitFor.current = view;
      fittedRef.current = true;
    }
    // Opened by a link to an account: on that account, not on the whole map.
    if (first && openOn >= 0 && openOn < view.ids.length) {
      fittedRef.current = false;
      const k = fit.k * 2.4;
      moveTo(zoomIdentity.translate(size.w / 2 - view.x[openOn] * k, size.h / 2 - view.y[openOn] * k).scale(k), 0);
      return;
    }
    zoom
      .extent([
        [0, 0],
        [size.w, size.h],
      ])
      .scaleExtent([fit.k * MIN_ZOOM, fit.k * MAX_ZOOM])
      .translateExtent([
        [-view.width * 0.5, -view.height * 0.5],
        [view.width * 1.5, view.height * 1.5],
      ]);
    if (fittedRef.current) moveTo(fitted(), 0);
    // `fit` follows the view and the box; the rest is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit, ready]);

  useImperativeHandle(ref, () => ({
    zoomBy(factor) {
      const svg = svgRef.current;
      const zoom = zoomRef.current;
      if (!svg || !zoom) return;
      fittedRef.current = false;
      if (getReduceMotionSnapshot()) select(svg).call(zoom.scaleBy, factor);
      else select(svg).transition().duration(160).call(zoom.scaleBy, factor);
    },
    fit() {
      fittedRef.current = true;
      moveTo(fitted(), 380);
    },
    focusOn(pos) {
      if (pos < 0 || pos >= view.ids.length) return;
      fittedRef.current = false;
      const k = Math.max(t.k, fit.k * 2.4);
      moveTo(zoomIdentity.translate(size.w / 2 - view.x[pos] * k, size.h / 2 - view.y[pos] * k).scale(k), 520);
    },
  }));

  // On screen a dot is r·grow wide; in the drawing's own units, which the
  // group below scales by k, that is r·dot.
  const grow = dotScale(fit.k) * dotGrowth(t.k / fit.k);
  const dot = grow / t.k;
  const px = 1 / t.k;

  const worldOf = (e: { clientX: number; clientY: number }): [number, number] => {
    const b = svgRef.current!.getBoundingClientRect();
    return [(e.clientX - b.left - t.x) / t.k, (e.clientY - b.top - t.y) / t.k];
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const [x, y] = worldOf(e);
    const at = e.buttons ? -1 : nodeAt(view, x, y, 9 * px, dot);
    if (at !== hover) setHover(at);
  };
  const onClick = (e: React.MouseEvent) => {
    const [x, y] = worldOf(e);
    onPick(nodeAt(view, x, y, 12 * px, dot));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const svg = svgRef.current;
    const zoom = zoomRef.current;
    if (!svg || !zoom || e.target !== e.currentTarget) return;
    const step = 80 / t.k;
    const pan: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    if (pan[e.key]) {
      e.preventDefault();
      fittedRef.current = false;
      select(svg).call(zoom.translateBy, ...pan[e.key]);
    } else if (e.key === '+' || e.key === '=') {
      fittedRef.current = false;
      select(svg).call(zoom.scaleBy, 1.25);
    } else if (e.key === '-') {
      fittedRef.current = false;
      select(svg).call(zoom.scaleBy, 0.8);
    } else if (e.key === '0') {
      fittedRef.current = true;
      moveTo(fitted(), 0);
    }
  };

  const ground = useMemo(() => territories(view, parents), [view, parents]);
  const edges = useMemo(() => {
    if (!parents) return null;
    const count = Math.max(-1, ...parents) + 1;
    return territories({ ...view, cluster: view.cluster.map((c) => parents[c]), clusters: Array.from({ length: count }, () => '') });
  }, [view, parents]);
  const badges = useMemo(() => clusterAnchors(view, !!parents), [view, parents]);
  // The file's communities are few enough to badge them all; finer ones take turns with the zoom.
  const badged = useMemo(() => (parents ? badgesShown(view, badges, t.k) : view.clusters.map((_, c) => c)), [view, badges, parents, t.k]);
  const texture = useMemo(
    () => (linksMode === 'none' ? '' : linkPath(view, linksMode === 'all' ? allLinks(view) : nearestLinks(view, 2))),
    [view, linksMode],
  );

  // What the pointer adds: nothing picked, the account under it and its
  // links; something picked, only the one account, and its link to the
  // picked one if there is one.
  const pointed = hover >= 0 ? hover : preview;
  const around = selected < 0 && pointed >= 0 ? pointed : -1;
  const shown = useMemo(() => {
    if (lit || around < 0) return lit;
    return new Set([around, ...view.adj[around], ...(blocks ? [...blocks.listOut[around], ...blocks.listIn[around]] : [])]);
  }, [lit, around, view, blocks]);

  const spokes = useMemo(() => {
    const hub = selected >= 0 ? selected : around;
    if (hub < 0) return { own: '', both: '' };
    if (other < 0) return { own: linkPath(view, view.adj[hub].map((o) => [hub, o] as const)), both: '' };
    return {
      own: '',
      both: linkPath(view, [...shared.map((s) => [hub, s] as const), ...shared.map((s) => [other, s] as const)]),
    };
  }, [view, selected, around, other, shared]);
  // On the blocks layer the hub's lines are sorted by which way each block runs.
  const blockSpokes = useMemo(() => {
    const hub = selected >= 0 ? selected : around;
    if (!blocks || hub < 0 || other >= 0) return null;
    const to = (list: readonly number[]) => linkPath(view, list.map((o) => [hub, o] as const));
    const made = new Set(blocks.out[hub]);
    const taken = new Set(blocks.in[hub]);
    return {
      out: to(blocks.out[hub].filter((o) => !taken.has(o))),
      in: to(blocks.in[hub].filter((o) => !made.has(o))),
      both: to(blocks.out[hub].filter((o) => taken.has(o))),
      list: to([...new Set([...blocks.listOut[hub], ...blocks.listIn[hub]])]),
    };
  }, [view, blocks, selected, around, other]);

  const dots = useMemo(() => {
    const back: React.ReactNode[] = [];
    const front: React.ReactNode[] = [];
    view.ids.forEach((id, i) => {
      const dim = shown ? !shown.has(i) : false;
      (dim ? back : front).push(
        <circle key={id} cx={view.x[i]} cy={view.y[i]} r={view.r[i] * dot} fill={colors[i]} data-dim={dim || undefined} />,
      );
    });
    return [...back, ...front];
  }, [view, colors, shown, dot]);

  // Names depend on the zoom alone, not on where the window is, so panning
  // never makes one come and go.
  const zoomStep = Math.round((t.k / fit.k) * 20) / 20;
  const names = useMemo(() => {
    if (!ready) return [];
    const first = [selected, other, pointed].filter((p) => p >= 0);
    const budget = showNames ? labelBudget(zoomStep * fit.k, fit.k) * (shown ? 2 : 1) : 0;
    return labelPlan(sample, view, zoomStep * fit.k, dotScale(fit.k) * dotGrowth(zoomStep), budget, first, shown ?? undefined);
  }, [ready, sample, view, zoomStep, fit.k, showNames, shown, selected, other, pointed]);

  const ring = (pos: number, kind: string) =>
    pos >= 0 ? (
      <circle key={kind} cx={view.x[pos]} cy={view.y[pos]} r={view.r[pos] * dot + 3.5 * px} className="fx-nx-ring" data-kind={kind} />
    ) : null;
  // A block through a list is not one of the view's links, but is still a line between a pair.
  const joined = (a: number, b: number) => (blocks ? blockWay(blocks, a, b) !== null : areLinked(view, a, b));
  const wayTo = (pos: number) => (blocks ? (blockWay(blocks, selected, pos) ?? undefined) : undefined);
  const pairLinked = selected >= 0 && other >= 0 && joined(selected, other);
  const pointedLinked = selected >= 0 && pointed >= 0 && pointed !== selected && joined(selected, pointed);

  const tip = hover >= 0 ? tipFor(hover) : null;
  const tipX = hover >= 0 ? view.x[hover] * t.k + t.x : 0;
  const tipY = hover >= 0 ? view.y[hover] * t.k + t.y : 0;
  const tipBelow = tipY < 96;
  const tipR = hover >= 0 ? view.r[hover] * grow + 4 : 0;

  return (
    <div
      ref={boxRef}
      className="fx-nx-canvas"
      data-layer={blocks ? 'blocks' : undefined}
      data-wheel={plainWheel ? 'zoom' : undefined}
      data-hover={hover >= 0 || undefined}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Arrow keys move the map, plus and minus zoom, zero fits it.`}
      onKeyDown={onKeyDown}
    >
      {ready && (
        <svg
          ref={svgRef}
          width={size.w}
          height={size.h}
          className="fx-graph-svg fx-nx-svg"
          role="img"
          aria-label={label}
          onPointerMove={onPointerMove}
          onPointerLeave={() => setHover(-1)}
          onClick={onClick}
        >
          <g
            transform={`translate(${t.x},${t.y}) scale(${t.k})`}
            // --nx-fade thins the blocks' lines where the map is drawn small: on a phone they are as many in a ninth of the room.
            style={{ '--nx-px': `${px}px`, '--nx-fade': Math.min(1, t.k) } as CSSProperties}
          >
            {showTerritories && (
              <g className="fx-nx-ground" aria-hidden>
                {ground.map((d, c) => (
                  <path
                    key={c}
                    d={d}
                    fillRule="evenodd"
                    className="fx-nx-terr"
                    style={
                      clusterColors
                        ? { fill: clusterColors[c], stroke: clusterColors[c], fillOpacity: 0.13 }
                        : { fillOpacity: SHADES[c % SHADES.length] }
                    }
                  />
                ))}
                {edges?.map((d, c) => <path key={`edge:${c}`} d={d} fillRule="evenodd" className="fx-nx-terr-edge" />)}
              </g>
            )}
            {texture && <path d={texture} className="fx-nx-link" data-all={linksMode === 'all' || undefined} data-dim={shown ? '' : undefined} />}
            {blockSpokes
              ? (['list', 'in', 'out', 'both'] as const).map(
                  (way) =>
                    blockSpokes[way] && (
                      <path key={way} d={blockSpokes[way]} className="fx-nx-link-on" data-block={way} data-preview={selected < 0 || undefined} />
                    ),
                )
              : spokes.own && <path d={spokes.own} className="fx-nx-link-on" data-preview={selected < 0 || undefined} />}
            {spokes.both && <path d={spokes.both} className="fx-nx-link-on" data-shared />}
            {selected >= 0 && other >= 0 && (
              <>
                {chain && chain.length > 2 && !pairLinked && (
                  <path d={linkPath(view, chain.slice(1).map((p, i) => [chain[i], p] as const))} className="fx-nx-link-pair" data-chain />
                )}
                {pairLinked && <path d={linkPath(view, [[selected, other]])} className="fx-nx-link-pair" data-block={wayTo(other)} />}
              </>
            )}
            {pointedLinked && pointed !== other && (
              <path d={linkPath(view, [[selected, pointed]])} className="fx-nx-link-pair" data-pointed data-block={wayTo(pointed)} />
            )}
            <g className="fx-nx-dots">{dots}</g>
            {ring(pointed, 'pointed')}
            {ring(other, 'other')}
            {ring(selected, 'picked')}
            {showTerritories &&
              badged.map((c) => (
                <g key={c} transform={`translate(${badges[c].x},${badges[c].y - BADGE_RISE * px}) scale(${px})`} className="fx-nx-badge" aria-hidden>
                  {/* Round for a letter, a pill for the longer names of finer communities. */}
                  <rect x={-badgeWidth(view.clusters[c]) / 2} y={-10} width={badgeWidth(view.clusters[c])} height={20} rx={10} />
                  <text textAnchor="middle" dy="0.36em">
                    {view.clusters[c]}
                  </text>
                </g>
              ))}
            <g className="fx-nx-names" aria-hidden>
              {names.map(({ pos, text, left }) => (
                <text
                  key={pos}
                  x={view.x[pos] + (left ? -1 : 1) * (view.r[pos] * dot + 3.5 * px)}
                  y={view.y[pos] + 3.6 * px}
                  textAnchor={left ? 'end' : undefined}
                  data-on={pos === selected || pos === other || pos === pointed || undefined}
                >
                  {text}
                </text>
              ))}
            </g>
          </g>
        </svg>
      )}
      {tip && (
        <div
          className="fx-graph-tip fx-nx-tip"
          data-below={tipBelow || undefined}
          style={{
            left: Math.min(Math.max(tipX, 130), Math.max(130, size.w - 130)),
            top: tipBelow ? tipY + tipR : tipY - tipR,
          }}
          aria-hidden
        >
          <span className="fx-graph-tip-name">{tip.title}</span>
          {tip.lines.map((line) => (
            <span key={line} className="fx-graph-tip-rel">
              {line}
            </span>
          ))}
          {tip.hint && <span className="fx-graph-tip-hint">{tip.hint}</span>}
        </div>
      )}
    </div>
  );
});

export default NetworkCanvas;
