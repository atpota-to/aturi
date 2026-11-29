'use client';

import { kindsPhrase, ringLayout, strokeFor } from '@/lib/relationship';
import type { Profile } from '@/utils/atproto/graphData';
import { Face, GraphDefs, fmt, markProps, truncate, useWidth } from '../graph/shared';
import type { PairView } from './useRelationships';

export type RelSelection = { kind: 'pair'; a: string; b: string } | { kind: 'account'; did: string };

const quiet = () => {};

/**
 * The count a line is drawn at full width for, at the least. Scaled to the
 * busiest arrow alone, a single mention between two quiet accounts would be
 * as wide as a hundred likes.
 */
const WIDE_AT = 12;

/**
 * The accounts compared, as faces, and what passes between each pair as
 * arrows: one each way, as wide as the acts that way in 30 days (on a
 * square-root scale, against the busiest arrow drawn). A solid arrow means
 * the account it leaves follows the one it points at; dashed, it doesn't.
 * A follow with nothing done is a thin line; neither, and there is nothing.
 * The heads are drawn rather than SVG markers, so they grow with the line
 * instead of disappearing under a wide one.
 *
 * The picked pair's arrows take the Exchange view's colours, with its first
 * account as the subject: orange leaving it, blue coming back. A click on a
 * face opens that account; on an arrow, that pair.
 */
export default function RelationshipMap({
  dids,
  profiles,
  pairs,
  viewer,
  selected,
  onSelect,
}: {
  dids: readonly string[];
  profiles: Map<string, Profile>;
  pairs: PairView[];
  viewer: string | null;
  selected: RelSelection | null;
  onSelect: (s: RelSelection) => void;
}) {
  const [ref, measured] = useWidth<HTMLDivElement>();
  const n = dids.length;
  const W = Math.max(300, measured || 640);
  const H = n <= 2 ? 200 : Math.round(Math.min(400, Math.max(290, W * 0.42)));
  const r = n <= 3 ? 28 : 24;
  const at = ringLayout(n, W, H, n <= 2 ? Math.min(W * 0.22, 150) : r + 48);
  const pos = new Map(dids.map((d, i) => [d, at[i]]));
  const max = Math.max(WIDE_AT, ...pairs.flatMap((p) => [p.ab?.total ?? 0, p.ba?.total ?? 0]));
  const name = (did: string) => {
    const p = profiles.get(did);
    return p?.handle ? `@${p.handle}` : `${did.slice(0, 14)}…`;
  };
  const picked = selected?.kind === 'pair' ? selected : null;
  const isPicked = (p: PairView) => !!picked && picked.a === p.a && picked.b === p.b;
  const nothing = pairs.every((p) => !p.follows?.ab && !p.follows?.ba && !p.ab?.total && !p.ba?.total);
  const ready = pairs.every((p) => p.ab && p.ba && p.follows);

  const arrow = (pair: PairView, from: string, to: string, dir: 'out' | 'in') => {
    const flow = from === pair.a ? pair.ab : pair.ba;
    const follows = from === pair.a ? pair.follows?.ab : pair.follows?.ba;
    const acts = flow?.total ?? 0;
    if (!acts && !follows) return null;
    const p0 = pos.get(from)!;
    const p2 = pos.get(to)!;
    const dx = p2.x - p0.x;
    const dy = p2.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    // Each direction bends to its own side, so the two never overlap.
    const bend = Math.min(56, len * 0.16);
    const mx = (p0.x + p2.x) / 2 - uy * bend;
    const my = (p0.y + p2.y) / 2 + ux * bend;
    const width = acts ? strokeFor(acts, max) : 1.25;
    const sx = p0.x + ux * (r + 8);
    const sy = p0.y + uy * (r + 8);
    // The tip stops short of the face; the line stops short of the tip, so
    // a wide line's round end doesn't show past the head.
    const tx = p2.x - ux * (r + 7);
    const ty = p2.y - uy * (r + 7);
    const tl = Math.hypot(tx - mx, ty - my) || 1;
    const vx = (tx - mx) / tl;
    const vy = (ty - my) / tl;
    const head = Math.max(10, width * 2.4);
    const ex = tx - vx * head * 0.7;
    const ey = ty - vy * head * 0.7;
    const bx = tx - vx * head;
    const by = ty - vy * head;
    const hw = head * 0.55;
    const tip = `M${tx},${ty} L${bx - vy * hw},${by + vx * hw} L${bx + vy * hw},${by - vx * hw} z`;
    const d = `M${sx},${sy} Q${mx},${my} ${ex},${ey}`;
    const lx = 0.25 * sx + 0.5 * mx + 0.25 * ex;
    const ly = 0.25 * sy + 0.5 * my + 0.25 * ey;
    const on = isPicked(pair);
    const label = `${name(from)} to ${name(to)}: ${acts && flow ? kindsPhrase(flow.kinds) : 'nothing in 30 days'}${follows ? ', and follows them' : ', and doesn’t follow them'}`;
    const lw = Math.max(22, fmt(acts).length * 7 + 12);
    return (
      <g
        key={`${from} ${to}`}
        className="fx-graph-mark fx-rx-arrow"
        data-dir={on ? dir : undefined}
        data-dim={picked && !on ? '' : undefined}
        data-nofollow={follows ? undefined : ''}
        role="button"
        aria-label={label}
        aria-pressed={on}
        {...markProps(quiet, () => onSelect({ kind: 'pair', a: pair.a, b: pair.b }))}
      >
        <title>{label}</title>
        <path d={d} className="fx-rx-arrow-hit" />
        <path d={d} className="fx-rx-arrow-line" strokeWidth={width} />
        <path d={tip} className="fx-rx-arrow-head" />
        {acts > 0 && (
          <g className="fx-rx-arrow-count">
            <rect x={lx - lw / 2} y={ly - 10} width={lw} height={20} rx={10} />
            <text x={lx} y={ly + 4} textAnchor="middle">
              {fmt(acts)}
            </text>
          </g>
        )}
      </g>
    );
  };

  return (
    <div ref={ref} className="fx-rx-map">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="fx-graph-svg"
        role="group"
        aria-label="Map of the accounts compared, with arrows for what each did toward the others in the last 30 days"
      >
        <GraphDefs />
        {pairs.map((p) => (
          <g key={`${p.a} ${p.b}`}>
            {arrow(p, p.a, p.b, 'out')}
            {arrow(p, p.b, p.a, 'in')}
          </g>
        ))}
        {ready && nothing && n === 2 && (
          <text x={W / 2} y={H / 2 + 4} textAnchor="middle" className="fx-rx-map-none">
            No follows or activity either way
          </text>
        )}
        {dids.map((did) => {
          const p = pos.get(did)!;
          const prof = profiles.get(did);
          const display = prof?.displayName?.trim() || prof?.handle || did;
          const on = selected?.kind === 'account' && selected.did === did;
          const inPair = picked && (picked.a === did || picked.b === did);
          // Names go on the outside of the ring, above a face in its top
          // half, where the arrows below would run through them.
          const above = n > 2 && p.y < H / 2 - 1;
          const nameY = above ? p.y - r - 26 : p.y + r + 18;
          return (
            <g
              key={did}
              className="fx-graph-mark fx-rx-node"
              data-on={on || inPair || undefined}
              role="button"
              aria-pressed={on}
              aria-label={`${display}${did === viewer ? ' (you)' : ''}`}
              {...markProps(quiet, () => onSelect({ kind: 'account', did }))}
            >
              <circle cx={p.x} cy={p.y} r={r + 4} className="fx-rx-node-halo" />
              <Face x={p.x} y={p.y} r={r} avatar={prof?.avatar} name={display} />
              <text x={p.x} y={nameY} textAnchor="middle" className="fx-rx-node-name">
                {did === viewer ? 'You' : truncate(display, 22)}
              </text>
              <text x={p.x} y={nameY + 15} textAnchor="middle" className="fx-rx-node-handle">
                {truncate(name(did), 26)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
