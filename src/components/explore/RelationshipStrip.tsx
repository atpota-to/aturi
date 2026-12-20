'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Heart, Layers, Maximize2, Server, UserCheck, UserPlus, Users } from 'lucide-react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import { flowOf, kindsPhrase, windowStartAt, type Flow } from '@/lib/relationship';
import {
  getProfileWithViewer,
  knownFollowersOf,
  type AppViewProfileWithViewer,
} from '@/utils/atproto/appview';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { readActivity, type ActivityRead } from '@/utils/atproto/relationshipData';
import { encodeRepo } from '@/utils/atproto/urls';
import { resolveIdentifier, type IdentityBundle } from '@/utils/atproto/identity';
import { dayLabel } from './graph/ExchangeView';
import { openRelationships } from './relationship/open';
import { useMyCollections, useRepoCollections } from './useRepoCollections';

type Props = {
  /** The repo the visitor is currently viewing. */
  target: IdentityBundle;
};

/**
 * "You + @them" relationship strip shown above the profile header on
 * /explore/<repo> when a signed-in visitor is viewing somebody else's
 * repo. Surfaces these signals:
 *
 *   - Same PDS host (free — both PDS endpoints are already on hand).
 *   - Bidirectional follow status from the AppView's `viewer` block.
 *   - How many of their followers you follow, from `knownFollowers.count`
 *     (Bluesky's "followed by N you follow"; not mutual follows).
 *   - Lexicons in common.
 *   - What each of you did toward the other in the last 30 days: likes,
 *     reposts, replies, quotes and mentions.
 *
 * Viewer state and known-followers are AppView-authenticated fields, so we
 * route through the session agent (the unauth public.api endpoint silently
 * omits them).
 *
 * The 30 days come from each account's own repository rather than from
 * Constellation: what you did toward them is in your likes, reposts and
 * posts, and what they did toward you in theirs (lib/relationship.ts). Your
 * read is kept for ten minutes and shared by every profile you look at, so
 * a new profile costs only theirs, at most 18 pages from their PDS. It is
 * the high-level menu; "Explore" opens the full-screen explorer on the two
 * of you, where more accounts can be added.
 */
export default function RelationshipStrip({ target }: Props) {
  const { agent, did: myDid, pds: sessionPds } = useAtprotoSession();
  const [profile, setProfile] = useState<AppViewProfileWithViewer | null>(null);
  const [myPds, setMyPds] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [recent, setRecent] = useState<{ mine: ActivityRead | null; theirs: ActivityRead | null } | null>(null);

  const targetDid = target.did;
  const targetPds = target.pds;
  const showStrip = Boolean(myDid) && Boolean(agent) && myDid !== targetDid;
  const targetCollections = useRepoCollections(targetDid, targetPds);
  const myCollections = useMyCollections(targetDid);
  const inCommonCount = useMemo(() => {
    if (!targetCollections || !myCollections) return 0;
    let n = 0;
    for (const c of myCollections) if (targetCollections.has(c)) n++;
    return n;
  }, [targetCollections, myCollections]);

  useEffect(() => {
    if (!showStrip || !agent || !myDid) {
      setProfile(null);
      setMyPds(null);
      setLoaded(false);
      return undefined;
    }
    let cancelled = false;
    setLoaded(false);
    // Fan-out: authed profile (viewer + knownFollowers) AND my own
    // identity (to compare PDS hosts). Both are cached so a second
    // visit to the same repo is instant.
    Promise.all([
      getProfileWithViewer(agent, targetDid),
      resolveIdentifier(myDid).then((id) => id.pds).catch(() => null),
    ]).then(([p, pds]) => {
      if (cancelled) return;
      setProfile(p);
      setMyPds(pds);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [showStrip, agent, targetDid, myDid]);

  // The last 30 days, both ways, read from each repository.
  useEffect(() => {
    setRecent(null);
    if (!showStrip || !myDid) return undefined;
    let cancelled = false;
    Promise.all([
      readActivity({ did: myDid, pds: sessionPds }),
      readActivity({ did: targetDid, pds: targetPds }),
    ]).then(([mine, theirs]) => {
      if (!cancelled) setRecent({ mine, theirs });
    });
    return () => {
      cancelled = true;
    };
  }, [showStrip, myDid, sessionPds, targetDid, targetPds]);

  if (!showStrip || !myDid) return null;
  const explore = (
    <button
      type="button"
      className="fx-btn fx-btn-sm fx-rel-open"
      onClick={() => openRelationships([myDid, targetDid])}
      title="Explore how you two are connected, full screen, and compare more accounts"
    >
      <Maximize2 size={13} aria-hidden />
      Explore
    </button>
  );
  const head = (
    <div className="fx-rel-head">
      <div style={titleStyle}>You + {targetLabel(target)}</div>
      {explore}
    </div>
  );
  if (!loaded) {
    return (
      <section style={shellStyle}>
        {head}
        <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
          Loading relationship…
        </div>
      </section>
    );
  }

  const samePds =
    myPds && targetPds && pdsHostname(myPds) === pdsHostname(targetPds);
  const followsYou = Boolean(profile?.viewer?.followedBy);
  const youFollow = Boolean(profile?.viewer?.following);
  // `viewer.following` is an AT URI like
  // `at://<myDid>/app.bsky.graph.follow/<tid-rkey>`. TIDs encode the
  // creation microsecond in their first 53 bits — decode to surface
  // "You followed them on Mar 14, 2024" without a second network call.
  const youFollowedOn = dateFromFollowUri(profile?.viewer?.following);
  const theyFollowedOn = dateFromFollowUri(profile?.viewer?.followedBy);
  // Their followers whom you follow: Bluesky's "followed by N you follow",
  // which is not the same as mutual follows.
  const known = knownFollowersOf(profile);
  const knownCount = known?.count ?? 0;
  const mutualLink = `/explore/${encodeRepo(target.handle || target.did)}?tab=identity`;
  const collectionsLink = `/explore/${encodeRepo(target.handle || target.did)}?tab=collections`;

  return (
    <section style={shellStyle}>
      {head}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '0.5rem',
          alignItems: 'center',
        }}
      >
        {samePds && (
          <Chip icon={<Server size={11} aria-hidden />} tone="neutral">
            Same PDS · {pdsHostname(targetPds)}
          </Chip>
        )}
        {followsYou && youFollow ? (
          <Chip icon={<UserCheck size={11} aria-hidden />} tone="accent">
            Mutual follow
            {youFollowedOn && (
              <span style={{ opacity: 0.75, marginLeft: '0.25rem' }}>
                · since {formatShortDate(youFollowedOn)}
              </span>
            )}
          </Chip>
        ) : (
          <>
            {youFollow && (
              <Chip icon={<UserPlus size={11} aria-hidden />} tone="neutral">
                You follow them
                {youFollowedOn && (
                  <span style={{ opacity: 0.75, marginLeft: '0.25rem' }}>
                    · {formatShortDate(youFollowedOn)}
                  </span>
                )}
              </Chip>
            )}
            {followsYou && (
              <Chip icon={<Heart size={11} aria-hidden />} tone="neutral">
                They follow you
                {theyFollowedOn && (
                  <span style={{ opacity: 0.75, marginLeft: '0.25rem' }}>
                    · {formatShortDate(theyFollowedOn)}
                  </span>
                )}
              </Chip>
            )}
          </>
        )}
        {knownCount > 0 && (
          <Link
            href={mutualLink}
            prefetch={false}
            style={{ textDecoration: 'none' }}
            title={`${knownCount.toLocaleString()} of the accounts you follow also follow ${targetLabel(target)}`}
          >
            <Chip icon={<Users size={11} aria-hidden />} tone="neutral">
              Followed by {knownCount.toLocaleString()} you follow
            </Chip>
          </Link>
        )}
        {inCommonCount > 0 && (
          <Link
            href={collectionsLink}
            prefetch={false}
            style={{ textDecoration: 'none' }}
          >
            <Chip icon={<Layers size={11} aria-hidden />} tone="neutral">
              {inCommonCount.toLocaleString()}{' '}
              {inCommonCount === 1 ? 'lexicon' : 'lexicons'} in common
            </Chip>
          </Link>
        )}
        {/* Known followers can be left out of the AppView's answer, so
            their absence doesn't count as none. */}
        {!samePds && !followsYou && !youFollow && known && knownCount === 0 && inCommonCount === 0 && (
          <span
            style={{
              fontSize: '0.75rem',
              color: 'var(--text-tertiary)',
              fontStyle: 'italic',
            }}
          >
            Neither of you follows the other.
          </span>
        )}
      </div>
      <Recent recent={recent} myDid={myDid} targetDid={targetDid} />
    </section>
  );
}

/**
 * The last 30 days in one line each way: how many likes, reposts, replies,
 * quotes and mentions, and when the latest was.
 */
function Recent({
  recent,
  myDid,
  targetDid,
}: {
  recent: { mine: ActivityRead | null; theirs: ActivityRead | null } | null;
  myDid: string;
  targetDid: string;
}) {
  // When the strip first rendered, for the window's start; a read already
  // a few minutes old is still within it.
  const [t0] = useState(() => windowStartAt(Date.now()));
  if (!recent) {
    return (
      <p className="fx-rel-recent fx-rel-muted" role="status">
        Reading the last 30 days…
      </p>
    );
  }
  const out = recent.mine ? flowOf(recent.mine.acts, myDid, targetDid, { t0 }) : null;
  const back = recent.theirs ? flowOf(recent.theirs.acts, targetDid, myDid, { t0 }) : null;
  const says = (f: Flow | null) => {
    if (!f) return <span className="fx-rel-muted">couldn’t be read</span>;
    if (!f.total) return <span className="fx-rel-muted">nothing</span>;
    return kindsPhrase(f.kinds);
  };
  const last = Math.max(out?.last ?? 0, back?.last ?? 0);
  return (
    <p className="fx-rel-recent">
      <span className="fx-rel-recent-label">Last 30 days</span>
      <span>
        <span className="fx-graph-swatch" data-dir="in" aria-hidden />
        They → you: {says(back)}
      </span>
      <span>
        <span className="fx-graph-swatch" data-dir="out" aria-hidden />
        You → them: {says(out)}
      </span>
      {last > 0 && <span className="fx-rel-muted">latest {dayLabel(last)}</span>}
    </p>
  );
}

function Chip({
  icon,
  tone,
  children,
}: {
  icon: React.ReactNode;
  tone: 'accent' | 'neutral';
  children: React.ReactNode;
}) {
  const accent = tone === 'accent';
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.35rem',
        height: '24px',
        padding: '0 9px',
        borderRadius: 'var(--radius-pill)',
        background: accent ? 'var(--accent-soft)' : 'var(--surface-subtle)',
        border: `1px solid ${accent ? 'var(--accent-soft-border)' : 'var(--border-medium)'}`,
        color: accent ? 'var(--accent-soft-fg)' : 'var(--text-secondary)',
        fontFamily: 'var(--font-sans)',
        fontSize: '12.5px',
        fontWeight: accent ? 600 : 500,
        lineHeight: 1,
        whiteSpace: 'nowrap',
      }}
    >
      {icon}
      {children}
    </span>
  );
}

function targetLabel(target: IdentityBundle): string {
  if (target.handle) return `@${target.handle}`;
  return target.did.length > 24 ? `${target.did.slice(0, 24)}…` : target.did;
}

/**
 * Extract the creation date of a follow record from its AT URI by
 * decoding the TID rkey. TIDs are 13-char base32-sortable strings whose
 * upper 53 bits encode microseconds since the UNIX epoch — accurate
 * enough that we can avoid a second getRecord round-trip for createdAt.
 */
function dateFromFollowUri(uri: string | undefined): Date | null {
  if (!uri) return null;
  const parts = uri.split('/');
  const rkey = parts[parts.length - 1];
  if (!rkey || rkey.length !== 13) return null;
  return tidToDate(rkey);
}

const TID_ALPHABET = '234567abcdefghijklmnopqrstuvwxyz';

function tidToDate(tid: string): Date | null {
  // Decode directly into milliseconds: shift the bottom 10 clock-id bits
  // off first by skipping them, then accumulate as a plain Number. The
  // resulting epoch-ms value fits well inside JS's safe-integer range
  // (current time is ~1.7e12, MAX_SAFE_INTEGER is ~9e15), so no need
  // for BigInt — which would push the TS lib target up to ES2020.
  let micros = 0;
  for (const ch of tid) {
    const i = TID_ALPHABET.indexOf(ch);
    if (i < 0) return null;
    micros = micros * 32 + i;
  }
  // Strip the bottom 10 bits (clock identifier) by dividing — equivalent
  // to `>> 10n` on a BigInt, but stays inside Number precision because
  // we never observe the bottom bits as a separate value.
  const ms = Math.floor(micros / 1024 / 1000);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms);
}

function formatShortDate(d: Date): string {
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const shellStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  padding: '14px 16px',
  background: 'var(--bg-secondary)',
  border: '1px solid var(--border-medium)',
  borderRadius: 'var(--radius-card)',
};

const titleStyle: React.CSSProperties = {
  fontFamily: 'var(--font-sans)',
  fontSize: '13px',
  fontWeight: 700,
  color: 'var(--text-primary)',
};
