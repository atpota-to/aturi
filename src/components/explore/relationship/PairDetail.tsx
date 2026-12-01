'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AtSign, Heart, MessageSquare, Plus, Quote, Repeat2, X } from 'lucide-react';
import {
  ACT_COLLECTIONS,
  actsBetween,
  degreeOf,
  kindsPhrase,
  leanOf,
  type Act,
  type ActCollection,
  type Flow,
} from '@/lib/relationship';
import { DAY_MS, type EngagementKind } from '@/lib/socialGraph';
import { encodeRepo } from '@/utils/atproto/urls';
import { CAPS, readPosts, type FollowAccount, type PostGlance } from '@/utils/atproto/relationshipData';
import { Avatar, fmt, nameOf, postPath, truncate } from '../graph/shared';
import { Days, dayLabel } from '../graph/ExchangeView';
import type { PairView, RelationshipData } from './useRelationships';

/** Acts listed before "Show more", and how many more each press shows. */
const ACTS_PAGE = 15;
/** Accounts both follow, shown before the rest are counted. */
const SHARED_SHOWN = 36;

const fullDate = (ms: number) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

const COLLECTION_NOUN: Record<ActCollection, string> = {
  'app.bsky.feed.like': 'likes',
  'app.bsky.feed.repost': 'reposts',
  'app.bsky.feed.post': 'posts',
};

export function useNames(data: RelationshipData) {
  return useMemo(() => {
    const at = (did: string) => {
      const p = data.profiles.get(did);
      return p?.handle ? `@${p.handle}` : `${did.slice(0, 16)}…`;
    };
    // "You" reads better than your own handle wherever a sentence names you.
    const who = (did: string) => (did === data.viewer ? 'You' : at(did));
    const whose = (did: string) => (did === data.viewer ? 'your' : `${at(did)}’s`);
    return { at, who, whose };
  }, [data.profiles, data.viewer]);
}

const explorePath = (p: { handle?: string; did: string }) => `/explore/${encodeRepo(p.handle || p.did)}`;

/**
 * Notes on what a pair's counts couldn't cover: a read that failed, and a
 * busy account whose likes (say) ran past the cap before reaching back the
 * whole 30 days, so the earlier days are short.
 */
function coverageNotes(data: RelationshipData, dids: readonly string[], whose: (d: string) => string): string[] {
  const notes: string[] = [];
  for (const did of dids) {
    const a = data.activity.get(did);
    const owner = whose(did).replace(/^y/, 'Y');
    if (a === 'failed') {
      notes.push(`${owner} records couldn’t be read from ${did === data.viewer ? 'your' : 'their'} PDS, so what ${did === data.viewer ? 'you' : 'they'} did is missing.`);
      continue;
    }
    if (!a) continue;
    const short = ACT_COLLECTIONS.filter((c) => a.reach[c] != null && a.reach[c]! - data.t0 > DAY_MS);
    const failed = ACT_COLLECTIONS.filter((c) => a.reach[c] == null);
    for (const c of short) {
      notes.push(
        `Only ${whose(did)} newest ${fmt(CAPS[c])} ${COLLECTION_NOUN[c]} were read, back to ${dayLabel(a.reach[c]!)}, so days before that may be missing some.`,
      );
    }
    if (failed.length) notes.push(`${owner} ${failed.map((c) => COLLECTION_NOUN[c]).join(' and ')} couldn’t be read.`);
  }
  return notes;
}

/* ------------------------------------------------------------------ */
/* A pair                                                               */
/* ------------------------------------------------------------------ */

/**
 * A pair at a glance, for the side column: who follows whom and since
 * when, how many steps apart, and the 30 days each way, by kind and by day.
 * What can be browsed one by one (the acts, the accounts both follow) is in
 * PairLists, under the map.
 */
export function PairSummary({ data, pair }: { data: RelationshipData; pair: PairView }) {
  const { a, b } = pair;
  const { at, who, whose } = useNames(data);
  const pa = data.profiles.get(a);
  const pb = data.profiles.get(b);
  const degree = degreeOf({ follows: pair.follows, shared: pair.shared?.length ?? 0, bridges: pair.bridges?.count ?? 0 });
  const ready = pair.ab && pair.ba;
  const notes = coverageNotes(data, [a, b], whose);
  const obj = (did: string) => (did === data.viewer ? 'you' : at(did));

  return (
    <div className="fx-rx-detail">
      <header className="fx-rx-pair-head">
        <span className="fx-rx-pair-faces" aria-hidden>
          <Avatar src={pa?.avatar} name={nameOf(pa ?? { did: a })} />
          <Avatar src={pb?.avatar} name={nameOf(pb ?? { did: b })} />
        </span>
        <h3>
          {who(a)} <span aria-label="and">+</span> {at(b)}
        </h3>
      </header>

      <Section title="Follows">
        {!pair.follows && !data.links ? (
          <p className="fx-rx-muted" role="status">
            Checking follows…
          </p>
        ) : (
          <ul className="fx-rx-follows">
            <FollowRow from={who(a)} to={obj(b)} edge={pair.follows?.ab ?? null} you={a === data.viewer} />
            <FollowRow from={who(b)} to={obj(a)} edge={pair.follows?.ba ?? null} you={b === data.viewer} />
          </ul>
        )}
        <DegreeLine degree={degree} pair={pair} ready={!!data.links && pair.shared !== null} />
      </Section>

      <Section title="Last 30 days">
        {pair.failed.length === 2 ? (
          <p className="fx-rx-muted">Couldn’t read either account’s records.</p>
        ) : !ready ? (
          <p className="fx-rx-muted" role="status">
            Reading likes, reposts and posts…
          </p>
        ) : (
          <Activity data={data} pair={pair} ab={pair.ab!} ba={pair.ba!} />
        )}
        {notes.map((n) => (
          <p key={n} className="fx-rx-note">
            {n}
          </p>
        ))}
      </Section>
    </div>
  );
}

/** A pair's acts one by one, and the accounts both follow, under the map. */
export function PairLists({
  data,
  pair,
  canAdd,
  onAdd,
}: {
  data: RelationshipData;
  pair: PairView;
  canAdd: boolean;
  onAdd: (did: string) => void;
}) {
  const ready = pair.ab && pair.ba;
  return (
    <div className="fx-rx-lists">
      {ready && (pair.ab!.total > 0 || pair.ba!.total > 0) && <ActList data={data} pair={pair} />}
      <SharedFollows pair={pair} data={data} canAdd={canAdd} onAdd={onAdd} />
    </div>
  );
}

function Section({ title, children, meta }: { title: string; children: ReactNode; meta?: ReactNode }) {
  return (
    <section className="fx-rx-section">
      <h4 className="fx-graph-rank-h">
        {title}
        {meta && <span className="fx-rx-section-meta">{meta}</span>}
      </h4>
      {children}
    </section>
  );
}

function FollowRow({ from, to, edge, you }: { from: string; to: string; edge: { at: number | null } | null; you: boolean }) {
  return (
    <li data-on={edge ? '' : undefined}>
      <span className="fx-rx-follow-mark" aria-hidden>
        {edge ? '→' : '–'}
      </span>
      {edge ? (
        <span>
          {from} {you ? 'follow' : 'follows'} {to}
          {edge.at && <span className="fx-rx-muted"> since {fullDate(edge.at)}</span>}
        </span>
      ) : (
        <span>
          {from} {you ? 'don’t' : 'doesn’t'} follow {to}
        </span>
      )}
    </li>
  );
}

function DegreeLine({ degree, pair, ready }: { degree: 1 | 2 | null; pair: PairView; ready: boolean }) {
  if (degree === 1) {
    const both = pair.follows?.ab && pair.follows?.ba;
    return <p className="fx-rx-degree">{both ? 'Mutuals: one step apart, both ways.' : 'One step apart.'}</p>;
  }
  if (!ready) return null;
  if (degree === 2) return <p className="fx-rx-degree">Two steps apart, through the accounts below.</p>;
  return (
    <p className="fx-rx-degree">
      No link found within two steps.{' '}
      <span className="fx-rx-muted">
        Only whom each follows was read, not their followers, so an account following both of them wouldn’t show here.
      </span>
    </p>
  );
}

function Activity({ data, pair, ab, ba }: { data: RelationshipData; pair: PairView; ab: Flow; ba: Flow }) {
  const { a, b } = pair;
  const { at, who } = useNames(data);
  const lean = leanOf(ab, ba);
  const last = Math.max(ab.last ?? 0, ba.last ?? 0);
  const toA = a === data.viewer ? 'you' : at(a);
  const toB = b === data.viewer ? 'you' : at(b);
  return (
    <>
      <dl className="fx-rx-flows">
        <FlowFigure dir="out" label={`${who(a)} → ${toB}`} flow={ab} />
        <FlowFigure dir="in" label={`${who(b)} → ${toA}`} flow={ba} />
      </dl>
      <p className="fx-rx-lean">
        {lean === 'none'
          ? 'Nothing either way: no likes, reposts, replies, quotes or mentions.'
          : lean === 'both'
            ? `Both ways. Most recent: ${dayLabel(last)}.`
            : `Only ${lean === 'ab' ? `${who(a)} → ${toB}` : `${who(b)} → ${toA}`}. Most recent: ${dayLabel(last)}.`}
      </p>
      {lean !== 'none' && (
        <Days
          days={{ in: ba.daily, out: ab.daily }}
          start={data.t0}
          readFrom={data.t0}
          labels={{
            title: 'Per day',
            in: `${who(b)} → ${toA}`,
            out: `${who(a)} → ${toB}`,
            describe: `What passed between ${at(a)} and ${at(b)} each day for 30 days, ${at(b)}’s above the line and ${at(a)}’s below.`,
          }}
        />
      )}
    </>
  );
}

function FlowFigure({ dir, label, flow }: { dir: 'in' | 'out'; label: string; flow: Flow }) {
  return (
    <div className="fx-rx-flow">
      <dt>
        <span className="fx-graph-swatch" data-dir={dir} aria-hidden />
        {label}
      </dt>
      <dd>
        <span className="fx-rx-flow-n">{fmt(flow.total)}</span>
        <span className="fx-rx-flow-kinds">{kindsPhrase(flow.kinds) || 'nothing'}</span>
      </dd>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* What passed between them, one act at a time                          */
/* ------------------------------------------------------------------ */

const KIND_ICON: Record<EngagementKind, ReactNode> = {
  like: <Heart size={13} aria-hidden />,
  repost: <Repeat2 size={13} aria-hidden />,
  reply: <MessageSquare size={13} aria-hidden />,
  quote: <Quote size={13} aria-hidden />,
  mention: <AtSign size={13} aria-hidden />,
};

/** The post a row is about: what was liked or reposted, or the reply, quote or mention itself. */
const shownPost = (x: Act) => (x.kind === 'like' || x.kind === 'repost' ? x.subject : x.uri);

function ActList({ data, pair }: { data: RelationshipData; pair: PairView }) {
  const { who, at, whose } = useNames(data);
  const { activity, t0 } = data;
  const { a, b } = pair;
  const acts = useMemo(() => {
    const all: Act[] = [];
    for (const d of [a, b]) {
      const r = activity.get(d);
      if (r && r !== 'failed') all.push(...r.acts);
    }
    return actsBetween(all, a, b).filter((x) => x.at >= t0);
  }, [activity, t0, a, b]);
  const [shown, setShown] = useState(ACTS_PAGE);
  const [posts, setPosts] = useState<Map<string, PostGlance | null>>(() => new Map());
  const visible = acts.slice(0, shown);
  const wanted = visible.map(shownPost).filter((u): u is string => !!u && !posts.has(u));
  const wantedKey = wanted.join(' ');

  useEffect(() => {
    if (!wantedKey) return undefined;
    let live = true;
    readPosts(wantedKey.split(' ')).then((got) => {
      if (live) setPosts((m) => new Map([...m, ...got]));
    });
    return () => {
      live = false;
    };
  }, [wantedKey]);

  const verb: Record<EngagementKind, string> = {
    like: 'liked',
    repost: 'reposted',
    reply: 'replied to',
    quote: 'quoted',
    mention: 'mentioned',
  };
  const sentence = (x: Act) => {
    const to = x.to === data.viewer ? (x.kind === 'mention' ? 'you' : 'your') : x.kind === 'mention' ? at(x.to) : whose(x.to);
    return x.kind === 'mention' ? `${who(x.from)} mentioned ${to}` : `${who(x.from)} ${verb[x.kind]} ${to} post`;
  };

  return (
    <Section title="Between them" meta={`${fmt(acts.length)}, newest first`}>
      <ol className="fx-rx-acts">
        {visible.map((x) => {
          const u = shownPost(x);
          const glance = u ? posts.get(u) : undefined;
          const href = u ? postPath({ uri: u }) : null;
          const body = (
            <>
              <span className="fx-rx-act-kind" data-dir={x.from === pair.a ? 'out' : 'in'}>
                {KIND_ICON[x.kind]}
              </span>
              <span className="fx-rx-act-main">
                <span className="fx-rx-act-what">{sentence(x)}</span>
                {glance !== undefined && (
                  <span className="fx-rx-act-text">
                    {glance === null
                      ? 'This post is gone or hidden.'
                      : glance.text
                        ? truncate(glance.text, 140)
                        : glance.hasMedia
                          ? 'An image or video, no text.'
                          : 'No text.'}
                  </span>
                )}
              </span>
              <time className="fx-rx-act-at" dateTime={new Date(x.at).toISOString()}>
                {dayLabel(x.at)}
              </time>
            </>
          );
          return (
            <li key={`${x.uri} ${x.kind} ${x.to}`}>
              {href ? (
                <Link href={href} prefetch={false} className="fx-rx-act">
                  {body}
                </Link>
              ) : (
                <div className="fx-rx-act">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
      {acts.length > shown && (
        <button type="button" className="fx-btn fx-btn-sm fx-rx-more" onClick={() => setShown((n) => n + ACTS_PAGE)}>
          Show {fmt(Math.min(ACTS_PAGE, acts.length - shown))} more
        </button>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* Whom they both follow                                                */
/* ------------------------------------------------------------------ */

function SharedFollows({
  pair,
  data,
  canAdd,
  onAdd,
}: {
  pair: PairView;
  data: RelationshipData;
  canAdd: boolean;
  onAdd: (did: string) => void;
}) {
  const { at } = useNames(data);
  const failed = data.follows.get(pair.a) === 'failed' || data.follows.get(pair.b) === 'failed';
  const shared = pair.shared;
  const bridges = pair.bridges;
  const other = pair.a === data.viewer ? pair.b : pair.a;
  return (
    <>
      <Section
        title="Both follow"
        meta={shared ? `${fmt(shared.length)}${pair.sharedPartial ? '+' : ''}` : undefined}
      >
        {failed ? (
          <p className="fx-rx-muted">Couldn’t read whom one of them follows.</p>
        ) : !shared ? (
          <p className="fx-rx-muted" role="status">
            Reading follows…
          </p>
        ) : !shared.length ? (
          <p className="fx-rx-muted">No account that both follow{pair.sharedPartial ? ', among those read' : ''}.</p>
        ) : (
          <>
            <FaceList people={shared.slice(0, SHARED_SHOWN)} canAdd={canAdd} onAdd={onAdd} />
            {shared.length > SHARED_SHOWN && (
              <p className="fx-rx-muted">and {fmt(shared.length - SHARED_SHOWN)} more.</p>
            )}
          </>
        )}
        {pair.sharedPartial && (
          <p className="fx-rx-note">
            Counted from the newest 1,000 follows of each; one of them follows more than that.
          </p>
        )}
      </Section>
      {bridges && bridges.count > 0 && (
        <Section title="Followed by people you follow" meta={fmt(bridges.count)}>
          <p className="fx-rx-muted">
            Accounts you follow that follow {at(other)}, from Bluesky’s count{bridges.followers?.length ? ', with a few of them:' : '.'}
          </p>
          {!!bridges.followers?.length && <FaceList people={bridges.followers} canAdd={canAdd} onAdd={onAdd} />}
        </Section>
      )}
    </>
  );
}

function FaceList({
  people,
  canAdd,
  onAdd,
}: {
  people: FollowAccount[];
  canAdd: boolean;
  onAdd: (did: string) => void;
}) {
  return (
    <ul className="fx-rx-faces">
      {people.map((p) => (
        <li key={p.did}>
          <Link href={explorePath(p)} prefetch={false} className="fx-rx-face" title={nameOf(p)}>
            <Avatar src={p.avatar} name={nameOf(p)} />
            <span>{p.handle ? `@${p.handle}` : nameOf(p)}</span>
          </Link>
          {canAdd && (
            <button
              type="button"
              className="fx-rx-face-add"
              onClick={() => onAdd(p.did)}
              aria-label={`Add ${p.handle ? `@${p.handle}` : 'this account'} to the comparison`}
              title="Add to the comparison"
            >
              <Plus size={12} aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* One account                                                          */
/* ------------------------------------------------------------------ */

export function AccountDetail({
  data,
  did,
  canRemove,
  onRemove,
}: {
  data: RelationshipData;
  did: string;
  canRemove: boolean;
  onRemove: () => void;
}) {
  const { at, whose } = useNames(data);
  const p = data.profiles.get(did);
  const act = data.activity.get(did);
  const follows = data.follows.get(did);
  const notes = coverageNotes(data, [did], whose);
  return (
    <div className="fx-rx-detail">
      <header className="fx-rx-pair-head">
        <Avatar src={p?.avatar} name={nameOf(p ?? { did })} />
        <h3>
          {nameOf(p ?? { did })}
          <span className="fx-rx-muted"> {at(did)}</span>
        </h3>
      </header>
      <dl className="fx-graph-facts">
        <div>
          <dt>Follows</dt>
          <dd>{p?.followsCount != null ? fmt(p.followsCount) : '…'}</dd>
        </div>
        <div>
          <dt>Followers</dt>
          <dd>{p?.followersCount != null ? fmt(p.followersCount) : '…'}</dd>
        </div>
        <div>
          <dt>Records read</dt>
          <dd>{act && act !== 'failed' ? fmt(act.records) : act === 'failed' ? '–' : '…'}</dd>
        </div>
      </dl>
      <p className="fx-rx-muted">
        {act && act !== 'failed'
          ? `${fmt(act.records)} likes, reposts and posts from the last 30 days, read from their PDS in ${fmt(act.requests)} ${act.requests === 1 ? 'request' : 'requests'}.`
          : act === 'failed'
            ? 'Their records couldn’t be read.'
            : 'Reading their likes, reposts and posts…'}
        {follows && follows !== 'failed' && ` ${fmt(follows.list.length)}${follows.capped ? ' (the newest)' : ''} follows read.`}
      </p>
      {notes.map((n) => (
        <p key={n} className="fx-rx-note">
          {n}
        </p>
      ))}
      <p className="fx-graph-links">
        <Link href={explorePath({ did, handle: p?.handle })} prefetch={false}>
          Their repo
        </Link>
        <Link href={`${explorePath({ did, handle: p?.handle })}?tab=graph`} prefetch={false}>
          Their graph
        </Link>
        {canRemove && (
          <button type="button" className="fx-rx-link-btn" onClick={onRemove}>
            <X size={12} aria-hidden /> Remove from comparison
          </button>
        )}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Every pair, for three accounts or more                               */
/* ------------------------------------------------------------------ */

export function PairTable({
  data,
  pairs,
  selected,
  onSelect,
}: {
  data: RelationshipData;
  pairs: PairView[];
  selected: { a: string; b: string } | null;
  onSelect: (a: string, b: string) => void;
}) {
  const { who, at } = useNames(data);
  const rows = [...pairs].sort(
    (x, y) =>
      (y.ab?.total ?? 0) + (y.ba?.total ?? 0) - ((x.ab?.total ?? 0) + (x.ba?.total ?? 0)) ||
      (y.shared?.length ?? 0) - (x.shared?.length ?? 0),
  );
  const follow = (p: PairView) =>
    p.follows?.ab && p.follows?.ba ? '⇄' : p.follows?.ab ? '→' : p.follows?.ba ? '←' : p.follows ? '·' : '…';
  const n = (f: Flow | null) => (f ? fmt(f.total) : '…');
  return (
    <div className="fx-rx-table-wrap">
      <table className="fx-rx-table">
        <caption className="fn-sr-only">Every pair compared, the most active first</caption>
        <thead>
          <tr>
            <th scope="col">Pair</th>
            <th scope="col" title="Follows: ⇄ both ways, → first follows second, ← second follows first">
              Follows
            </th>
            <th scope="col" title="Accounts both follow">
              Both follow
            </th>
            <th scope="col">First → second</th>
            <th scope="col">Second → first</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const on = selected?.a === p.a && selected?.b === p.b;
            return (
              <tr key={`${p.a} ${p.b}`} data-on={on || undefined}>
                <th scope="row">
                  <button type="button" className="fx-rx-pair-btn" aria-pressed={on} onClick={() => onSelect(p.a, p.b)}>
                    {who(p.a)} <span aria-hidden>+</span> {at(p.b)}
                  </button>
                </th>
                <td className="fx-rx-num">{follow(p)}</td>
                <td className="fx-rx-num">
                  {p.shared ? `${fmt(p.shared.length)}${p.sharedPartial ? '+' : ''}` : '…'}
                </td>
                <td className="fx-rx-num">{n(p.ab)}</td>
                <td className="fx-rx-num">{n(p.ba)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
