'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, Ban, Check, LocateFixed, X } from 'lucide-react';
import {
  areLinked,
  blockedPairs,
  blockMonth,
  blocksBetween,
  blockWay,
  blockYears,
  clusterMembers,
  type BlockWay,
  type GraphBlocks,
} from '@/lib/networkGraph';
import { encodeRepo } from '@/utils/atproto/urls';
import { fmt } from '../graph/shared';
import {
  AccountList,
  cap,
  communityName,
  CommunitySpread,
  CountRow,
  Fact,
  pairCommunities,
  Section,
  SHORT,
  useProfiles,
  Who,
  type SideProps,
} from './NetworkSide';

type BlocksSideProps = SideProps & {
  blocks: GraphBlocks;
  /** Open two accounts as a pair. */
  onPair: (a: number, b: number) => void;
};

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** "Sep 2026" from YYYY-MM. */
const month = (ym: string) =>
  ym ? new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
const pairs = (n: number) => `${fmt(n)} ${n === 1 ? 'pair' : 'pairs'}`;
/** How many pairs of communities "Between communities" lists before "Show all": every pair of the file's, in the sample. */
const BETWEEN = 12;

/** A line as the map draws it for one way a block runs, beside the list it stands for. */
function Way({ way }: { way: BlockWay }) {
  return (
    <svg className="fx-nx-way" data-block={way} width="22" height="8" aria-hidden>
      <line x1="1" y1="4" x2="21" y2="4" />
    </svg>
  );
}

/**
 * Beside the map while it shows blocks: what NetworkSide is for links, for
 * who blocks whom. The whole of it until an account is picked (who is
 * blocked most, who blocks most, which communities block which, when), then
 * the account's own blocks each way, then for a pair, which of the two
 * blocks the other and the accounts that still link them.
 *
 * `view` is the links' view throughout, so "in common" and "mutuals" keep
 * meaning what they mean on the other layer; the blocks come in beside it.
 */
export default function NetworkBlocksSide(props: BlocksSideProps) {
  const { selected, other } = props;
  if (selected >= 0 && other >= 0) return <PairPane {...props} />;
  if (selected >= 0) return <AccountPane {...props} />;
  return <Overview {...props} />;
}

function Overview({ sample, view, blocks, colorBy, clusterColor, onOpen, onPair, onPreview }: BlocksSideProps) {
  const { many } = sample.link;
  const handleOf = (pos: number) => sample.nodes[view.ids[pos]].handle;
  const ranked = useMemo(() => {
    const all = view.ids.map((_, pos) => pos);
    const by = (lists: number[][]) => all.filter((pos) => lists[pos].length).sort((a, b) => lists[b].length - lists[a].length || a - b);
    return { blocked: by(blocks.in), blocking: by(blocks.out) };
  }, [view, blocks]);
  const between = useMemo(() => blocksBetween(view, blocks), [view, blocks]);
  // Split finer, every pair of communities is a row: hundreds of them. The fullest come first.
  const [allBetween, setAllBetween] = useState(false);
  const betweenShown = allBetween ? between : between.slice(0, BETWEEN);
  const years = useMemo(() => blockYears(sample, view, blocks), [sample, view, blocks]);
  const close = useMemo(() => blockedPairs(view, blocks), [view, blocks]);
  const still = close.reduce((sum, pair) => sum + (pair.linked ? 1 : 0), 0);
  const rate = (row: (typeof between)[number]) => (1000 * row.count) / row.possible;
  const topRate = Math.max(1e-9, ...between.map(rate));
  const topYear = Math.max(1, ...years.map((y) => y.count));
  const row = (pos: number, first: 'in' | 'out') => ({
    pos,
    handle: handleOf(pos),
    sub:
      first === 'in'
        ? `Blocked by ${fmt(blocks.in[pos].length)} · blocks ${fmt(blocks.out[pos].length)}`
        : `Blocks ${fmt(blocks.out[pos].length)} · blocked by ${fmt(blocks.in[pos].length)}`,
  });

  return (
    <aside className="fx-nx-pane" aria-label={`Blocks in ${sample.title}`}>
      <div className="fx-nx-about">
        <h3>Blocks in {sample.title}</h3>
        <p className="fx-graph-detail-text">
          Every block one of these accounts has on another{sample.blocks ? `, read on ${day(sample.blocks.gathered)}` : ''}. Each account sits where
          its {many} put it; the lines are now blocks, and a dot is as wide as the number of accounts here that block it.
        </p>
        <p className="fx-nx-count">
          {fmt(blocks.count)} blocks · {pairs(blocks.pairs)} · {fmt(blocks.mutual)} both ways
        </p>
      </div>
      <dl className="fx-graph-facts fx-nx-facts">
        <Fact k="Blocked by someone here" v={`${fmt(ranked.blocked.length)} of ${fmt(view.ids.length)}`} />
        <Fact k="Block someone here" v={`${fmt(ranked.blocking.length)} of ${fmt(view.ids.length)}`} />
        <Fact k={`Blocked, and still ${many}`} v={pairs(still)} />
        {blocks.listed > 0 && <Fact k="Through a block list" v={`${fmt(blocks.listed)} more`} />}
      </dl>

      <Section title="Most blocked" meta="by accounts here">
        <AccountList rows={ranked.blocked.map((pos) => row(pos, 'in'))} label="the blocked" first={SHORT} onPick={onOpen} onPreview={onPreview} />
      </Section>

      <Section title="Block the most" meta="accounts here">
        <AccountList rows={ranked.blocking.map((pos) => row(pos, 'out'))} label="the ones who block" first={SHORT} onPick={onOpen} onPreview={onPreview} />
      </Section>

      {view.clusters.length > 1 && (
        <Section title="Between communities" meta="fullest first">
          <ul className="fx-nx-list">
            {betweenShown.map((r) => (
              <li key={`${r.from}:${r.to}`}>
                <CountRow
                  swatch={colorBy < 0 ? clusterColor(r.from) : undefined}
                  label={r.from === r.to ? `Inside ${view.clusters[r.from]}` : `${view.clusters[r.from]} blocks ${view.clusters[r.to]}`}
                  count={r.count}
                  of={1}
                  fill={rate(r) / topRate}
                  note={`${rate(r).toFixed(1)} per 1,000 possible`}
                />
              </li>
            ))}
          </ul>
          {between.length > BETWEEN && (
            <button type="button" className="fx-nx-more" onClick={() => setAllBetween((v) => !v)}>
              {allBetween ? 'Show fewer' : `Show all ${fmt(between.length)}`}
            </button>
          )}
        </Section>
      )}

      {years.length > 0 && (
        <Section title="When they were made" meta="by year">
          <ul className="fx-nx-list">
            {years.map((y) => (
              <li key={y.year}>
                <CountRow label={y.year} count={y.count} of={topYear} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {close.length > 0 && (
        <Section title="Blocks inside a crowd" meta={`most ${many} in common`}>
          <ul className="fx-nx-list">
            {close.slice(0, SHORT).map((pair) => (
              <li key={`${pair.from}:${pair.to}`}>
                <button
                  type="button"
                  className="fx-tx-person fx-nx-person"
                  onClick={() => onPair(pair.from, pair.to)}
                  onMouseEnter={() => onPreview(pair.to)}
                  onMouseLeave={() => onPreview(-1)}
                  onFocus={() => onPreview(pair.to)}
                  onBlur={() => onPreview(-1)}
                >
                  <span className="fx-tx-person-face" aria-hidden>
                    <Ban size={13} />
                  </span>
                  <span className="fx-tx-person-names">
                    <span className="fx-tx-person-name">
                      {handleOf(pair.from)} {pair.both ? 'and' : 'blocks'} {handleOf(pair.to)}
                    </span>
                    <span className="fx-tx-person-sub">
                      {pair.both ? 'Block each other · ' : ''}
                      {fmt(pair.common)} {many} in common
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </aside>
  );
}

function AccountPane({ sample, view, blocks, colorBy, clusterColor, levels, level, selected, onOpen, onCompare, onPreview, onLocate }: BlocksSideProps) {
  const node = sample.nodes[view.ids[selected]];
  const profiles = useProfiles([node.did]);
  const members = useMemo(() => clusterMembers(view), [view]);
  const { many } = sample.link;
  const blockedBy = blocks.in[selected];
  const blocking = blocks.out[selected];
  const listed = useMemo(() => [...new Set([...blocks.listOut[selected], ...blocks.listIn[selected]])], [blocks, selected]);
  const theirs = new Set(blockedBy);

  // The accounts on each side, the ones with the most links in common with
  // this one first: a block from next door says more than one from across the map.
  const rows = useMemo(() => {
    const own = new Set(view.adj[selected]);
    const common = (pos: number) => view.adj[pos].reduce((sum, o) => sum + (own.has(o) ? 1 : 0), 0);
    const make = (list: readonly number[], sub: (pos: number, n: number) => string) =>
      list
        .map((pos) => ({ pos, n: common(pos) }))
        .sort((a, b) => b.n - a.n || a.pos - b.pos)
        .map(({ pos, n }) => ({ pos, handle: sample.nodes[view.ids[pos]].handle, sub: sub(pos, n) }));
    const inCommon = (n: number) => `${fmt(n)} ${many} in common`;
    const dated = (from: number, to: number) => {
      const made = month(blockMonth(sample, view, from, to));
      return made ? ` · ${made}` : '';
    };
    return {
      in: make(blocks.in[selected], (pos, n) => `${inCommon(n)}${dated(pos, selected)}${blocks.out[selected].includes(pos) ? ' · blocked back' : ''}`),
      out: make(blocks.out[selected], (pos, n) => `${inCommon(n)}${dated(selected, pos)}${blocks.in[selected].includes(pos) ? ' · blocks back' : ''}`),
      listed: make(
        listed,
        (pos, n) => `${blocks.listOut[selected].includes(pos) ? 'On a list this account blocks' : 'Blocks a list this account is on'} · ${inCommon(n)}`,
      ),
    };
  }, [sample, view, blocks, selected, listed, many]);

  const section = (title: string, way: BlockWay, list: typeof rows.in, label: string): ReactNode =>
    list.length > 0 && (
      <Section title={title} meta={<Way way={way} />}>
        <AccountList key={`${selected}:${way}`} rows={list} label={label} first={SHORT} onPick={onCompare} onPreview={onPreview} />
      </Section>
    );

  return (
    <aside className="fx-graph-detail fx-nx-pane" aria-label="Account details" aria-live="polite">
      <button type="button" className="fx-graph-detail-close" onClick={() => onOpen(-1)} aria-label="Close details">
        <X size={16} aria-hidden />
      </button>
      <Who profile={profiles.get(node.did)} handle={node.handle} />
      <dl className="fx-graph-facts fx-nx-facts">
        <Fact k="Blocked by" v={`${fmt(blockedBy.length)} of ${fmt(view.ids.length - 1)} here`} />
        <Fact k="Blocks" v={`${fmt(blocking.length)} here`} />
        <Fact k={cap(many)} v={fmt(view.degree[selected])} />
        <Fact k="Community" v={communityName(levels, level, view.cluster[selected])} />
        {listed.length > 0 && <Fact k="Through a block list" v={`${fmt(listed.length)} more`} />}
      </dl>
      <p className="fx-graph-links fx-nx-links">
        <button type="button" onClick={() => onLocate(selected)}>
          <LocateFixed size={13} aria-hidden /> Find on the map
        </button>
        {/* A dynamic route: no prefetch (AGENTS.md, rule 7). */}
        <Link href={`/explore/${encodeRepo(node.did)}`} prefetch={false}>
          Their repo
        </Link>
      </p>

      {blockedBy.length > 0 && view.clusters.length > 1 && (
        <Section title="Where the accounts that block them are">
          <CommunitySpread view={view} members={members} among={theirs} own={view.cluster[selected]} fine={level > 0} colorBy={colorBy} clusterColor={clusterColor} />
        </Section>
      )}

      {!blockedBy.length && !blocking.length && !listed.length && <p className="fx-graph-detail-text">No blocks with anyone in this graph.</p>}
      {(blockedBy.length > 0 || blocking.length > 0) && <p className="fx-nx-hint">Pick one to see what the two still have in common.</p>}
      {section(`Blocked by ${fmt(blockedBy.length)}`, 'in', rows.in, 'the accounts that block them')}
      {section(`Blocks ${fmt(blocking.length)}`, 'out', rows.out, 'the accounts they block')}
      {section(`${fmt(listed.length)} through a block list`, 'list', rows.listed, 'these')}
    </aside>
  );
}

function PairPane({ sample, view, blocks, levels, level, selected, other, shared, onOpen, onCompare, onPreview }: BlocksSideProps) {
  const a = sample.nodes[view.ids[selected]];
  const b = sample.nodes[view.ids[other]];
  const profiles = useProfiles([a.did, b.did]);
  const { many, sentence } = sample.link;
  const way = blockWay(blocks, selected, other);
  const linked = areLinked(view, selected, other);
  const communities = pairCommunities(levels, level, view, selected, other);
  const made = (from: number, to: number) => month(blockMonth(sample, view, from, to)) || 'Not dated';
  const verdict =
    way === 'both'
      ? 'They block each other.'
      : way === 'out'
        ? `@${a.handle} blocks @${b.handle}.`
        : way === 'in'
          ? `@${b.handle} blocks @${a.handle}.`
          : way === 'list'
            ? blocks.listOut[selected].includes(other)
              ? `@${a.handle} blocks a list @${b.handle} is on.`
              : `@${b.handle} blocks a list @${a.handle} is on.`
            : 'Neither blocks the other.';
  const rows = shared.map((pos) => ({
    pos,
    handle: sample.nodes[view.ids[pos]].handle,
    sub: `Community ${view.clusters[view.cluster[pos]]} · ${fmt(view.degree[pos])} ${many}`,
  }));

  return (
    <aside className="fx-graph-detail fx-nx-pane" aria-label="The block between two accounts" aria-live="polite">
      <button type="button" className="fx-nx-back" onClick={() => onCompare(-1)}>
        <ArrowLeft size={14} aria-hidden /> @{a.handle}
      </button>
      <div className="fx-nx-pair">
        <Who profile={profiles.get(a.did)} handle={a.handle} />
        <Who profile={profiles.get(b.did)} handle={b.handle} />
      </div>
      <p className="fx-nx-verdict" data-block={way ?? undefined}>
        {way ? <Ban size={15} aria-hidden /> : <Check size={15} aria-hidden />}
        {verdict}
      </p>
      <dl className="fx-graph-facts fx-nx-facts">
        {(way === 'out' || way === 'both') && <Fact k={`@${a.handle}’s block`} v={made(selected, other)} />}
        {(way === 'in' || way === 'both') && <Fact k={`@${b.handle}’s block`} v={made(other, selected)} />}
        <Fact k={`${cap(many)} in common`} v={fmt(shared.length)} />
        <Fact k={communities.k} v={communities.v} />
      </dl>
      {way && linked && (
        <p className="fx-graph-detail-text">
          The graph still has them as {many}: a block hides a follow without removing its record, so they {sentence} on paper.
        </p>
      )}
      <p className="fx-graph-links fx-nx-links">
        <button type="button" onClick={() => onOpen(other)}>
          Open @{b.handle}
        </button>
        <Link href={`/tools/relationships?accounts=${encodeURIComponent(`${a.did},${b.did}`)}`}>Compare them live</Link>
      </p>
      {shared.length > 0 && (
        <Section title={`${fmt(shared.length)} ${many} in common`}>
          <p className="fx-nx-hint">The accounts both are linked to. Pick one to compare it with @{a.handle} instead.</p>
          <AccountList key={`${selected}:${other}`} rows={rows} label="the ones in common" onPick={onCompare} onPreview={onPreview} />
        </Section>
      )}
    </aside>
  );
}
