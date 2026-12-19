'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, LocateFixed, X } from 'lucide-react';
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
import { Avatar, fmt } from '../graph/shared';

/** What the map is narrowed to from the key or a list: one value of a facet, or one community. */
export type Spot = { kind: 'facet'; facet: number; value: number } | { kind: 'cluster'; cluster: number };

export const sameSpot = (a: Spot | null, b: Spot) =>
  !!a && a.kind === b.kind && (a.kind === 'cluster' ? a.cluster === (b as typeof a).cluster : a.facet === (b as typeof a).facet && a.value === (b as typeof a).value);

export type SideProps = {
  sample: GraphSample;
  view: GraphView;
  /** The facet the map is coloured by, or -1 for communities. */
  colorBy: number;
  valueColor: (facet: number, value: number) => string;
  clusterColor: (cluster: number) => string;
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

function Overview({ sample, view, colorBy, valueColor, clusterColor, spot, onSpot, onOpen, onPreview }: SideProps) {
  const members = useMemo(() => clusterMembers(view), [view]);
  // Coloured by community, the breakdown under each community is the first facet's.
  const facetAt = colorBy >= 0 ? colorBy : sample.facets.findIndex((f) => !f.list);
  const facet = sample.facets[facetAt];
  const counts = useMemo(() => (facet ? facetCounts(sample, view, facetAt) : []), [sample, view, facet, facetAt]);
  const toggle = (next: Spot) => onSpot(sameSpot(spot, next) ? null : next);
  const handleOf = (pos: number) => sample.nodes[view.ids[pos]].handle;
  const top = useMemo(() => view.ids.map((_, i) => i).sort((a, b) => view.degree[b] - view.degree[a] || a - b).slice(0, SHORT), [view]);

  return (
    <aside className="fx-nx-pane" aria-label={`About ${sample.title}`}>
      <div className="fx-nx-about">
        <h3>{sample.title}</h3>
        <p className="fx-graph-detail-text">{sample.summary}</p>
        <p className="fx-nx-count">
          {fmt(view.ids.length)} accounts · {fmt(view.links)} pairs of {sample.link.many}
        </p>
      </div>

      <Section title="Communities" meta="found in the links">
        <ul className="fx-nx-list">
          {members.map((list, c) => {
            const inside = facet ? facetCounts(sample, view, facetAt, list) : [];
            const share = facet?.share ? facetShare(facet, inside) : null;
            return (
              <li key={c}>
                <button
                  type="button"
                  className="fx-nx-row fx-nx-community"
                  aria-pressed={sameSpot(spot, { kind: 'cluster', cluster: c })}
                  onClick={() => toggle({ kind: 'cluster', cluster: c })}
                >
                  <span className="fx-nx-row-top">
                    <span className="fx-nx-letter" style={colorBy < 0 ? { borderColor: clusterColor(c), color: clusterColor(c) } : undefined} aria-hidden>
                      {view.clusters[c]}
                    </span>
                    <span className="fx-nx-row-label">
                      Community {view.clusters[c]}
                      {share != null && (
                        <small>
                          {' '}
                          {pct(share)} {facet.share}
                        </small>
                      )}
                    </span>
                    <span className="fx-nx-row-n">{fmt(list.length)}</span>
                  </span>
                  {facet && (
                    <span className="fx-nx-stack" aria-hidden>
                      {inside.map((n, value) => (n ? <span key={value} style={{ flexGrow: n, background: valueColor(facetAt, value) }} /> : null))}
                    </span>
                  )}
                  <span className="fx-nx-row-note">{list.slice(0, 3).map(handleOf).join(', ')}</span>
                </button>
              </li>
            );
          })}
        </ul>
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

function AccountPane({ sample, view, clusterColor, colorBy, selected, onOpen, onCompare, onPreview, onLocate }: SideProps) {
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
        <Fact k="Community" v={view.clusters[view.cluster[selected]]} />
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
        <ul className="fx-nx-list">
          {members.map((list, c) => {
            const n = list.reduce((sum, pos) => sum + (mine.has(pos) ? 1 : 0), 0);
            const size = list.length - (view.cluster[selected] === c ? 1 : 0);
            return (
              <li key={c}>
                <CountRow
                  swatch={colorBy < 0 ? clusterColor(c) : undefined}
                  label={`Community ${view.clusters[c]}`}
                  count={n}
                  of={size}
                  note={size ? `${pct((100 * n) / size)} of its ${fmt(size)}${view.cluster[selected] === c ? ' others' : ''}` : undefined}
                />
              </li>
            );
          })}
        </ul>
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

function PairPane({ sample, view, selected, other, shared, chain, onOpen, onCompare, onPreview }: SideProps) {
  const a = sample.nodes[view.ids[selected]];
  const b = sample.nodes[view.ids[other]];
  const profiles = useProfiles([a.did, b.did]);
  const linked = areLinked(view, selected, other);
  const { many, sentence } = sample.link;
  const ca = view.clusters[view.cluster[selected]];
  const cb = view.clusters[view.cluster[other]];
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
        <Fact k={ca === cb ? 'Community' : 'Communities'} v={ca === cb ? `Both in ${ca}` : `${ca} and ${cb}`} />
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
