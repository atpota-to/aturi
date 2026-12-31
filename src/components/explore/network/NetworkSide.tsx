'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, LocateFixed, X } from 'lucide-react';
import { ancestorOf, groupDensity, MIN_SPLIT, RUNS, type CommunityLevel } from '@/lib/networkCommunities';
import {
  areLinked,
  clusterMembers,
  facetCounts,
  facetShare,
  type GraphSample,
  type GraphView,
} from '@/lib/networkGraph';
import { profilesFor, type Profile } from '@/utils/atproto/graphData';
import { encodeRepo } from '@/utils/atproto/urls';
import { portraitOf } from '@/lib/networkPortraits';
import { Avatar, fmt } from '../graph/shared';
import { CommunityPortrait, usePortraits } from './NetworkPortrait';

/**
 * What the map is narrowed to from the key or a list: one value of a facet,
 * or one community on one level of them (0 the file's, then finer ones), so
 * a community picked before the map is split finer stays picked after.
 */
export type Spot = { kind: 'facet'; facet: number; value: number } | { kind: 'cluster'; cluster: number; level: number };

export const sameSpot = (a: Spot | null, b: Spot) =>
  !!a &&
  a.kind === b.kind &&
  (a.kind === 'cluster'
    ? a.cluster === (b as typeof a).cluster && a.level === (b as typeof a).level
    : a.facet === (b as typeof a).facet && a.value === (b as typeof a).value);

export type SideProps = {
  sample: GraphSample;
  view: GraphView;
  /** The facet the map is coloured by, or -1 for communities. */
  colorBy: number;
  valueColor: (facet: number, value: number) => string;
  /** A community's colour, on the level shown unless another is named. */
  clusterColor: (cluster: number, level?: number) => string;
  /** The file's communities and the finer ones under them, as far as the map is split (`level`); `view` has the finest of these. */
  levels: readonly CommunityLevel[];
  level: number;
  selected: number;
  other: number;
  shared: readonly number[];
  chain: readonly number[] | null;
  spot: Spot | null;
  onSpot: (spot: Spot | null) => void;
  /** Open an account's details. -1 closes them. */
  onOpen: (pos: number) => void;
  /** Compare the open account with another. -1 goes back to the account alone. */
  onCompare: (pos: number) => void;
  onPreview: (pos: number) => void;
  onLocate: (pos: number) => void;
};

/** How many rows a list shows before "Show all". */
export const SHORT = 8;
const LONG = 40;

export const pct = (n: number) => `${n.toFixed(1)}%`;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A community's name with the coarser ones it sits in: "A2b (in A2, in A)". */
export function communityName(levels: readonly CommunityLevel[], level: number, cluster: number): string {
  const names = levels.slice(0, level + 1).map((_, at) => levels[at].clusters[ancestorOf(levels, level, cluster, at)]);
  const outer = [...new Set(names.slice(0, -1).reverse())].filter((name) => name !== names[level]);
  return outer.length ? `${names[level]} (in ${outer.join(', in ')})` : names[level];
}

/** Two accounts' communities, for a pair: both in one, or in two, and when those are parts of one coarser community, which. */
export function pairCommunities(levels: readonly CommunityLevel[], level: number, view: GraphView, a: number, b: number): { k: string; v: string } {
  const ca = view.cluster[a];
  const cb = view.cluster[b];
  if (ca === cb) return { k: 'Community', v: `Both in ${view.clusters[ca]}` };
  let shared = -1;
  for (let at = level - 1; at >= 0 && shared < 0; at--) {
    const pa = ancestorOf(levels, level, ca, at);
    if (pa === ancestorOf(levels, level, cb, at)) shared = at;
  }
  const both = shared >= 0 ? `, both in ${levels[shared].clusters[ancestorOf(levels, level, ca, shared)]}` : '';
  return { k: 'Communities', v: `${view.clusters[ca]} and ${view.clusters[cb]}${both}` };
}

const known = new Map<string, Profile>();

/**
 * Names and avatars for the accounts whose details are open, from the
 * AppView. The file holds handles alone, as they were when it was
 * gathered; this is the one live read the explorer makes, and only for the
 * one or two accounts being looked at.
 */
export function useProfiles(dids: readonly string[]): Map<string, Profile> {
  const [, refresh] = useState(0);
  const key = dids.join(',');
  useEffect(() => {
    const missing = key.split(',').filter((did) => did && !known.has(did));
    if (!missing.length) return undefined;
    const controller = new AbortController();
    profilesFor(missing, { calls: 0, signal: controller.signal })
      .then((got) => {
        for (const [did, profile] of got) known.set(did, profile);
        if (!controller.signal.aborted && got.size) refresh((n) => n + 1);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [key]);
  return known;
}

/**
 * Beside the map: the graph as a whole until an account is picked, then
 * that account and its links, then, with a second account picked, what
 * joins the two. A drawing says where things sit; this says what they are,
 * in words and counts, and is how the map is read without a pointer: every
 * community, kind and account in it is a button here.
 */
export default function NetworkSide(props: SideProps) {
  const { selected, other } = props;
  if (selected >= 0 && other >= 0) return <PairPane {...props} />;
  if (selected >= 0) return <AccountPane {...props} />;
  return <Overview {...props} />;
}

export function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="fx-nx-section">
      <header>
        <h4>{title}</h4>
        {meta != null && <span>{meta}</span>}
      </header>
      {children}
    </section>
  );
}

/** A counted row with a bar, which narrows the map to its accounts when it is a button. */
export function CountRow({
  swatch,
  label,
  hint,
  count,
  of,
  fill,
  note,
  pressed,
  onClick,
}: {
  swatch?: string;
  label: string;
  hint?: string;
  count: number;
  /** What a full bar stands for. */
  of: number;
  /** The bar's length as a share of full, where it measures something other than `count` of `of`. */
  fill?: number;
  note?: string;
  pressed?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="fx-nx-row-top">
        {swatch && <span className="fx-graph-swatch" style={{ background: swatch }} aria-hidden />}
        <span className="fx-nx-row-label">
          {label}
          {hint && <small> {hint}</small>}
        </span>
        <span className="fx-nx-row-n">{fmt(count)}</span>
      </span>
      <span className="fx-nx-row-bar" aria-hidden>
        <span style={{ width: `${of ? Math.max(count ? 1.5 : 0, 100 * (fill ?? count / of)) : 0}%`, background: swatch }} />
      </span>
      {note && <span className="fx-nx-row-note">{note}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="fx-nx-row" aria-pressed={pressed} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="fx-nx-row">{body}</div>
  );
}

function AccountRow({
  handle,
  sub,
  onClick,
  onPreview,
}: {
  handle: string;
  sub: string;
  onClick: () => void;
  onPreview: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="fx-tx-person fx-nx-person"
      onClick={onClick}
      onMouseEnter={() => onPreview(true)}
      onMouseLeave={() => onPreview(false)}
      onFocus={() => onPreview(true)}
      onBlur={() => onPreview(false)}
    >
      <span className="fx-tx-person-face" aria-hidden>
        {handle.slice(0, 1).toUpperCase()}
      </span>
      <span className="fx-tx-person-names">
        <span className="fx-tx-person-name">{handle}</span>
        <span className="fx-tx-person-sub">{sub}</span>
      </span>
    </button>
  );
}

/** A list of accounts, cut short until asked for, with a field to find one in it once it is long. */
export function AccountList({
  rows,
  label,
  first = LONG,
  onPick,
  onPreview,
}: {
  rows: { pos: number; handle: string; sub: string }[];
  label: string;
  /** How many rows show before "Show all". */
  first?: number;
  onPick: (pos: number) => void;
  onPreview: (pos: number) => void;
}) {
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState('');
  const q = filter.trim().replace(/^@/, '').toLowerCase();
  const found = q ? rows.filter((r) => r.handle.toLowerCase().includes(q)) : rows;
  const shown = all || q ? found.slice(0, 400) : found.slice(0, first);
  return (
    <>
      {rows.length > SHORT && (
        <input
          type="search"
          className="fx-tx-pop-filter fx-nx-filter"
          value={filter}
          placeholder={`Find among ${label}`}
          aria-label={`Find among ${label}`}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <ul className="fx-nx-list">
        {shown.map((r) => (
          <li key={r.pos}>
            <AccountRow handle={r.handle} sub={r.sub} onClick={() => onPick(r.pos)} onPreview={(on) => onPreview(on ? r.pos : -1)} />
          </li>
        ))}
        {!shown.length && <li className="fx-tx-pop-note">Nobody by that name.</li>}
      </ul>
      {!all && !q && found.length > first && (
        <button type="button" className="fx-nx-more" onClick={() => setAll(true)}>
          Show all {fmt(found.length)}
        </button>
      )}
    </>
  );
}

function Overview({ sample, view, colorBy, valueColor, clusterColor, levels, level, spot, onSpot, onOpen, onPreview }: SideProps) {
  const members = useMemo(() => clusterMembers(view), [view]);
  // Coloured by community, the breakdown under each community is the first facet's.
  const facetAt = colorBy >= 0 ? colorBy : sample.facets.findIndex((f) => !f.list);
  const facet = sample.facets[facetAt];
  const counts = useMemo(() => (facet ? facetCounts(sample, view, facetAt) : []), [sample, view, facet, facetAt]);
  const toggle = (next: Spot) => onSpot(sameSpot(spot, next) ? null : next);
  const handleOf = (pos: number) => sample.nodes[view.ids[pos]].handle;
  const top = useMemo(() => view.ids.map((_, i) => i).sort((a, b) => view.degree[b] - view.degree[a] || a - b).slice(0, SHORT), [view]);
  const portraits = usePortraits(sample.id, spot?.kind === 'cluster');

  // Under the picked community's row: its portrait, found by exactly the accounts it holds.
  const portraitFor = (at: number, c: number): ReactNode => {
    if (portraits.status === 'loading') return <p className="fx-nx-hint fx-nx-portrait-wait">Loading its portrait…</p>;
    if (portraits.status === 'none') return null;
    const dids = view.ids.flatMap((id, pos) => (ancestorOf(levels, level, view.cluster[pos], at) === c ? [sample.nodes[id].did] : []));
    const portrait = portraitOf(portraits.file, view.id, dids);
    if (portrait) return <CommunityPortrait portrait={portrait} file={portraits.file} />;
    if (dids.length < portraits.file.min) {
      return <p className="fx-nx-hint fx-nx-portrait-wait">Too few accounts for a portrait: it takes {portraits.file.min}.</p>;
    }
    return null;
  };

  return (
    <aside className="fx-nx-pane" aria-label={`About ${sample.title}`}>
      <div className="fx-nx-about">
        <h3>{sample.title}</h3>
        <p className="fx-graph-detail-text">{sample.summary}</p>
        <p className="fx-nx-count">
          {fmt(view.ids.length)} accounts · {fmt(view.links)} pairs of {sample.link.many}
        </p>
      </div>

      <Section title="Communities" meta={level ? `each split ${level === 1 ? 'once' : 'twice'}` : 'found in the links'}>
        {level > 0 && (
          <p className="fx-nx-hint">
            Each community split again by the {sample.link.many} among its own accounts. Firm: how often two of its members were put together
            when the split was run {RUNS - 1} more times. 100% is the same group every time; near 50%, the runs disagreed about where it ends.
          </p>
        )}
        {level ? (
          <CommunityTree
            sample={sample}
            view={view}
            colorBy={colorBy}
            valueColor={valueColor}
            clusterColor={clusterColor}
            levels={levels}
            level={level}
            members={members}
            facetAt={facetAt}
            spot={spot}
            onToggle={toggle}
            detail={portraitFor}
          />
        ) : (
          <ul className="fx-nx-list">
            {members.map((list, c) => (
              <li key={c}>
                <CommunityRow
                  sample={sample}
                  label={view.clusters[c]}
                  list={list}
                  view={view}
                  color={colorBy < 0 ? clusterColor(c) : undefined}
                  valueColor={valueColor}
                  facetAt={facetAt}
                  pressed={sameSpot(spot, { kind: 'cluster', cluster: c, level: 0 })}
                  onClick={() => toggle({ kind: 'cluster', cluster: c, level: 0 })}
                />
                {sameSpot(spot, { kind: 'cluster', cluster: c, level: 0 }) && portraitFor(0, c)}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {sample.facets.map((f, at) => {
        if (f.list ? false : at !== facetAt) return null;
        const own = f.list ? facetCounts(sample, view, at) : counts;
        const rows = f.values
          .map((value, i) => ({ value, i, n: own[i] }))
          .filter((r) => r.n > 0 && !(f.list && r.value.muted));
        if (f.list) rows.sort((a, b) => b.n - a.n || a.i - b.i);
        const most = f.list ? Math.max(1, ...rows.map((r) => r.n)) : view.ids.length;
        return (
          <FacetSection key={f.key} title={f.label} count={rows.length} list={!!f.list}>
            {(all) =>
              (all ? rows : rows.slice(0, f.list ? SHORT : rows.length)).map((r) => (
                <li key={r.i}>
                  <CountRow
                    swatch={f.list ? undefined : valueColor(at, r.i)}
                    label={r.value.label}
                    hint={r.value.hint}
                    count={r.n}
                    of={most}
                    pressed={sameSpot(spot, { kind: 'facet', facet: at, value: r.i })}
                    onClick={() => toggle({ kind: 'facet', facet: at, value: r.i })}
                  />
                </li>
              ))
            }
          </FacetSection>
        );
      })}

      <Section title="Most linked" meta={`${sample.link.many} here`}>
        <ul className="fx-nx-list">
          {top.map((pos) => (
            <li key={pos}>
              <AccountRow
                handle={handleOf(pos)}
                sub={`${fmt(view.degree[pos])} ${sample.link.many} · community ${view.clusters[view.cluster[pos]]}`}
                onClick={() => onOpen(pos)}
                onPreview={(on) => onPreview(on ? pos : -1)}
              />
            </li>
          ))}
        </ul>
      </Section>
    </aside>
  );
}

/**
 * A community in the Communities list: its letter, its size, the share of
 * it the first facet sets apart, a bar of how its accounts divide by that
 * facet, and its most linked accounts. `compact` leaves out the bar and the
 * names, for a coarser community heading the finer ones inside it; `notes`
 * adds lines under the names.
 */
function CommunityRow({
  sample,
  view,
  label,
  list,
  color,
  valueColor,
  facetAt,
  pressed,
  compact = false,
  notes = [],
  onClick,
}: {
  sample: GraphSample;
  view: GraphView;
  label: string;
  /** Its accounts, most linked first. */
  list: readonly number[];
  color?: string;
  valueColor: (facet: number, value: number) => string;
  facetAt: number;
  pressed: boolean;
  compact?: boolean;
  notes?: string[];
  onClick: () => void;
}) {
  const facet = sample.facets[facetAt];
  const inside = facet ? facetCounts(sample, view, facetAt, list) : [];
  const share = facet?.share ? facetShare(facet, inside) : null;
  return (
    <button type="button" className="fx-nx-row fx-nx-community" data-compact={compact || undefined} aria-pressed={pressed} onClick={onClick}>
      <span className="fx-nx-row-top">
        <span className="fx-nx-letter" style={color ? { borderColor: color, color } : undefined} aria-hidden>
          {label}
        </span>
        <span className="fx-nx-row-label">
          Community {label}
          {share != null && (
            <small>
              {' '}
              {pct(share)} {facet.share}
            </small>
          )}
        </span>
        <span className="fx-nx-row-n">{fmt(list.length)}</span>
      </span>
      {facet && !compact && (
        <span className="fx-nx-stack" aria-hidden>
          {inside.map((n, value) => (n ? <span key={value} style={{ flexGrow: n, background: valueColor(facetAt, value) }} /> : null))}
        </span>
      )}
      {!compact && <span className="fx-nx-row-note">{list.slice(0, 3).map((pos) => sample.nodes[view.ids[pos]].handle).join(', ')}</span>}
      {notes.map((note) => (
        <span key={note} className="fx-nx-row-note">
          {note}
        </span>
      ))}
    </button>
  );
}

/**
 * The Communities list once the map is split finer: each of the file's
 * communities as a heading, the finer ones found inside it under it (and on
 * the second split, inside those), every one a button that narrows the map
 * to it. A community that did not divide is listed once, not as a heading
 * over itself.
 */
function CommunityTree({
  sample,
  view,
  colorBy,
  valueColor,
  clusterColor,
  levels,
  level,
  members,
  facetAt,
  spot,
  onToggle,
  detail,
}: Pick<SideProps, 'sample' | 'view' | 'colorBy' | 'valueColor' | 'clusterColor' | 'levels' | 'level' | 'spot'> & {
  /** Each community on the level shown, its accounts most linked first. */
  members: number[][];
  facetAt: number;
  onToggle: (spot: Spot) => void;
  /** What opens under the picked community's row (its portrait), by level and community. */
  detail: (level: number, cluster: number) => ReactNode;
}) {
  const { many } = sample.link;
  const density = useMemo(() => groupDensity(view.adj, view.cluster, view.clusters.length), [view]);
  // Each community on each level, as the communities on the level shown that it holds.
  const parts = useMemo(
    () => levels.map((stack, at) => stack.clusters.map((_, c) => view.clusters.flatMap((__, f) => (ancestorOf(levels, level, f, at) === c ? [f] : [])))),
    [levels, level, view],
  );
  const accountsOf = (at: number, c: number) => {
    const out = parts[at][c].flatMap((f) => members[f]);
    return out.sort((a, b) => view.degree[b] - view.degree[a] || a - b);
  };
  const children = (at: number, c: number) => levels[at + 1].clusters.flatMap((_, k) => (levels[at + 1].parent[k] === c ? [k] : []));

  const leafNotes = (c: number): string[] => {
    const tight = `${Math.round(100 * density[c])}% of its pairs are ${many}`;
    const firm = levels[level].firmness[c];
    if (!levels[level].whole[c]) return [`${firm == null ? '' : `${Math.round(100 * firm)}% firm · `}${tight}`];
    const size = members[c].length;
    return [`${size < MIN_SPLIT ? 'Too few accounts to split' : 'Did not divide'}${firm == null ? '' : ` · ${Math.round(100 * firm)}% firm`} · ${tight}`];
  };

  const node = (at: number, c: number): ReactNode => {
    if (at === level) {
      return (
        <li key={`${at}:${c}`}>
          <CommunityRow
            sample={sample}
            view={view}
            label={view.clusters[c]}
            list={members[c]}
            color={colorBy < 0 ? clusterColor(c) : undefined}
            valueColor={valueColor}
            facetAt={facetAt}
            pressed={sameSpot(spot, { kind: 'cluster', cluster: c, level })}
            notes={leafNotes(c)}
            onClick={() => onToggle({ kind: 'cluster', cluster: c, level })}
          />
          {sameSpot(spot, { kind: 'cluster', cluster: c, level }) && detail(level, c)}
        </li>
      );
    }
    const kids = children(at, c);
    if (kids.length === 1 && levels[at + 1].whole[kids[0]]) return node(at + 1, kids[0]);
    const label = levels[at].clusters[c];
    const firm = levels[at].firmness[c];
    return (
      <li key={`${at}:${c}`} className="fx-nx-branch">
        <CommunityRow
          sample={sample}
          view={view}
          label={label}
          list={accountsOf(at, c)}
          color={colorBy < 0 ? clusterColor(c, at) : undefined}
          valueColor={valueColor}
          facetAt={facetAt}
          pressed={sameSpot(spot, { kind: 'cluster', cluster: c, level: at })}
          compact
          notes={[`Splits into ${kids.length}${firm == null ? '' : ` · ${Math.round(100 * firm)}% firm`}`]}
          onClick={() => onToggle({ kind: 'cluster', cluster: c, level: at })}
        />
        {sameSpot(spot, { kind: 'cluster', cluster: c, level: at }) && detail(at, c)}
        <ul className="fx-nx-list fx-nx-parts">{kids.map((k) => node(at + 1, k))}</ul>
      </li>
    );
  };

  return <ul className="fx-nx-list">{levels[0].clusters.map((_, c) => node(0, c))}</ul>;
}

function FacetSection({
  title,
  count,
  list,
  children,
}: {
  title: string;
  count: number;
  list: boolean;
  children: (all: boolean) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  return (
    <Section title={title} meta={list ? fmt(count) : undefined}>
      <ul className="fx-nx-list">{children(all)}</ul>
      {list && count > SHORT && (
        <button type="button" className="fx-nx-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${fmt(count)}`}
        </button>
      )}
    </Section>
  );
}

/**
 * How a set of accounts (an account's links, or the accounts that block it)
 * spreads over the communities: a row for each, with how much of it the set
 * holds. `own` is the account's own community, counted without it. Split
 * finer (`fine`) the communities are many, so only the ones the set reaches
 * get a row, and the rest are named in one line.
 */
export function CommunitySpread({
  view,
  members,
  among,
  own,
  fine,
  colorBy,
  clusterColor,
}: {
  view: GraphView;
  members: readonly (readonly number[])[];
  among: ReadonlySet<number>;
  own: number;
  fine: boolean;
  colorBy: number;
  clusterColor: (cluster: number) => string;
}) {
  const rows = members.map((list, c) => ({
    c,
    n: list.reduce((sum, pos) => sum + (among.has(pos) ? 1 : 0), 0),
    size: list.length - (own === c ? 1 : 0),
  }));
  const shown = fine ? rows.filter((r) => r.n > 0) : rows;
  const none = fine ? rows.filter((r) => r.n === 0) : [];
  return (
    <>
      <ul className="fx-nx-list">
        {shown.map(({ c, n, size }) => (
          <li key={c}>
            <CountRow
              swatch={colorBy < 0 ? clusterColor(c) : undefined}
              label={`Community ${view.clusters[c]}`}
              count={n}
              of={size}
              note={size ? `${pct((100 * n) / size)} of its ${fmt(size)}${own === c ? ' others' : ''}` : undefined}
            />
          </li>
        ))}
      </ul>
      {none.length > 0 && <p className="fx-nx-hint">None in {none.map((r) => view.clusters[r.c]).join(', ')}.</p>}
    </>
  );
}

export function Who({ profile, handle }: { profile?: Profile; handle: string }) {
  const name = profile?.displayName?.trim() || handle;
  return (
    <div className="fx-graph-who">
      <Avatar src={profile?.avatar} name={name} />
      <div className="fx-graph-names">
        <span className="fx-graph-dn">{name}</span>
        <span className="fx-graph-hd">@{handle}</span>
      </div>
    </div>
  );
}

export function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

function AccountPane({ sample, view, clusterColor, colorBy, levels, level, selected, onOpen, onCompare, onPreview, onLocate }: SideProps) {
  const node = sample.nodes[view.ids[selected]];
  const profiles = useProfiles([node.did]);
  const members = useMemo(() => clusterMembers(view), [view]);
  const links = view.adj[selected];
  const mine = new Set(links);
  const { many, one } = sample.link;

  // How many accounts they share with each of their links: sorted into the
  // list, it shows which links sit inside the same crowd and which reach out.
  const rows = useMemo(() => {
    const own = new Set(view.adj[selected]);
    return view.adj[selected].map((pos) => {
      const inCommon = view.adj[pos].reduce((sum, o) => sum + (own.has(o) ? 1 : 0), 0);
      return {
        pos,
        handle: sample.nodes[view.ids[pos]].handle,
        sub: `Community ${view.clusters[view.cluster[pos]]} · ${fmt(inCommon)} in common`,
        inCommon,
      };
    });
  }, [sample, view, selected]);
  const [order, setOrder] = useState<'linked' | 'common'>('linked');
  const sorted = order === 'common' ? [...rows].sort((a, b) => b.inCommon - a.inCommon || a.pos - b.pos) : rows;

  return (
    <aside className="fx-graph-detail fx-nx-pane" aria-label="Account details" aria-live="polite">
      <button type="button" className="fx-graph-detail-close" onClick={() => onOpen(-1)} aria-label="Close details">
        <X size={16} aria-hidden />
      </button>
      <Who profile={profiles.get(node.did)} handle={node.handle} />
      <dl className="fx-graph-facts fx-nx-facts">
        <Fact k={cap(many)} v={`${fmt(links.length)} of ${fmt(view.ids.length - 1)}`} />
        <Fact k="Community" v={communityName(levels, level, view.cluster[selected])} />
        {sample.facets.map((f, at) => (f.list ? null : <Fact key={f.key} k={f.label} v={f.values[node.f[at]].label} />))}
        {node.facts?.map(([k, v]) => <Fact key={k} k={k} v={v} />)}
      </dl>
      <p className="fx-graph-links fx-nx-links">
        <button type="button" onClick={() => onLocate(selected)}>
          <LocateFixed size={13} aria-hidden /> Find on the map
        </button>
        {/* Dynamic routes: no prefetch (AGENTS.md, rule 7). */}
        <Link href={`/explore/${encodeRepo(node.did)}`} prefetch={false}>
          Their repo
        </Link>
        <Link href={`/explore/${encodeRepo(node.did)}?tab=graph`} prefetch={false}>
          Their graph, live
        </Link>
      </p>

      <Section title={`Where their ${many} are`}>
        <CommunitySpread view={view} members={members} among={mine} own={view.cluster[selected]} fine={level > 0} colorBy={colorBy} clusterColor={clusterColor} />
      </Section>

      <Section
        title={`${fmt(links.length)} ${links.length === 1 ? one : many}`}
        meta={
          links.length > 1 ? (
            <label className="fx-tx-select fx-nx-order">
              <span className="fx-tx-visually-hidden">Order by</span>
              <select value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
                <option value="linked">Most linked</option>
                <option value="common">Most in common</option>
              </select>
            </label>
          ) : undefined
        }
      >
        {links.length ? (
          <>
            <p className="fx-nx-hint">Pick one to see what joins the two.</p>
            <AccountList key={selected} rows={sorted} label={`their ${many}`} onPick={onCompare} onPreview={onPreview} />
          </>
        ) : (
          <p className="fx-graph-detail-text">None in this graph.</p>
        )}
      </Section>
    </aside>
  );
}

function PairPane({ sample, view, levels, level, selected, other, shared, chain, onOpen, onCompare, onPreview }: SideProps) {
  const a = sample.nodes[view.ids[selected]];
  const b = sample.nodes[view.ids[other]];
  const profiles = useProfiles([a.did, b.did]);
  const linked = areLinked(view, selected, other);
  const { many, sentence } = sample.link;
  const communities = pairCommunities(levels, level, view, selected, other);
  const share = (pos: number) => (view.degree[pos] ? pct((100 * shared.length) / view.degree[pos]) : '–');
  const rows = shared.map((pos) => ({
    pos,
    handle: sample.nodes[view.ids[pos]].handle,
    sub: `Community ${view.clusters[view.cluster[pos]]} · ${fmt(view.degree[pos])} ${many}`,
  }));
  const through = chain && chain.length > 2 ? chain.slice(1, -1).map((pos) => `@${sample.nodes[view.ids[pos]].handle}`) : [];

  return (
    <aside className="fx-graph-detail fx-nx-pane" aria-label="How two accounts are connected" aria-live="polite">
      <button type="button" className="fx-nx-back" onClick={() => onCompare(-1)}>
        <ArrowLeft size={14} aria-hidden /> @{a.handle}
      </button>
      <div className="fx-nx-pair">
        <Who profile={profiles.get(a.did)} handle={a.handle} />
        <Who profile={profiles.get(b.did)} handle={b.handle} />
      </div>
      <p className="fx-nx-verdict" data-linked={linked || undefined}>
        {linked ? <Check size={15} aria-hidden /> : <X size={15} aria-hidden />}
        {linked ? `They ${sentence}.` : `They don’t ${sentence}.`}
      </p>
      <dl className="fx-graph-facts fx-nx-facts">
        <Fact k={`${cap(many)} in common`} v={fmt(shared.length)} />
        <Fact k={`Of @${a.handle}’s ${fmt(view.degree[selected])}`} v={share(selected)} />
        <Fact k={`Of @${b.handle}’s ${fmt(view.degree[other])}`} v={share(other)} />
        <Fact k={communities.k} v={communities.v} />
      </dl>
      {!linked && !shared.length && (
        <p className="fx-graph-detail-text">
          {through.length
            ? `No ${many} in common. The shortest chain between them runs through ${through.join(', then ')}.`
            : 'Nothing in this graph joins them.'}
        </p>
      )}
      <p className="fx-graph-links fx-nx-links">
        <button type="button" onClick={() => onOpen(other)}>
          Open @{b.handle}
        </button>
        <Link href={`/tools/relationships?accounts=${encodeURIComponent(`${a.did},${b.did}`)}`}>Compare them live</Link>
      </p>
      {shared.length > 0 && (
        <Section title={`${fmt(shared.length)} in common`}>
          <p className="fx-nx-hint">Pick one to compare it with @{a.handle} instead.</p>
          <AccountList key={`${selected}:${other}`} rows={rows} label="the ones in common" onPick={onCompare} onPreview={onPreview} />
        </Section>
      )}
    </aside>
  );
}
