'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import { encodeRepo, shortDid, spaceExplorePath } from '@/utils/atproto/urls';
import { parseSpaceAtUri } from '@/utils/atproto/spaceUri';
import { collectSpacePages, listSpaces } from '@/utils/atproto/spaceClient';
import { resolveDidHandle } from '@/utils/atproto/identity';
import AppearIn from '../AppearIn';
import { SkeletonRowList } from '../skeletons/primitives';
import { CHROME_RESULTS_ID, useChromeBarField } from '../ChromeBarContext';
import { formatCount } from '../collectionListHelpers';
import SpaceAccessPanel from './SpaceAccessPanel';
import { useOwnPdsTransport, useSpaceGrant } from './useSpaceAccess';

/** `listSpaces`' page size. Walked to the end, so this is a round-trip count. */
const SPACES_PER_PAGE = 100;

/*
 * L1, `/explore/{authority}/space`, was an account's own spaces on a page of
 * their own. They are its repo page's Spaces tab now (tabs/SpacesTab.tsx),
 * and that address redirects there. What stays here is the listing L2 still
 * draws for one space type, and the rows it draws with.
 */

/**
 * Why a signed-in visitor looking at somebody else's spaces sees no list, with
 * the way to their own.
 */
function NotSelfNote({ signedInDid }: { signedInDid: string | null | undefined }) {
  return (
    <div className="fx-sp-body">
      <p className="fx-sp-note">
        Only the account itself can list this, even with a whole-space
        credential.
        {signedInDid && (
          <>
            {' '}
            <Link href={`/explore/${encodeRepo(signedInDid)}?tab=spaces`} prefetch={false}>
              See your own spaces
            </Link>
            .
          </>
        )}
      </p>
    </div>
  );
}

/**
 * The "spaces this account has written to" listing, shared by L1 and by the
 * type-filtered view at L2.
 *
 * The label is deliberate and the method's name is not: `listSpaces` returns
 * the spaces the account has *written to*, which is what its own PDS happens
 * to know. A member who has been invited but never posted does not appear, so
 * calling this "spaces you belong to" would be a lie in a predictable case.
 */
export function SpaceWrittenList({
  authorityDid,
  accountLabel,
  type,
}: {
  authorityDid: string;
  /** Handle or DID to prefill a sign-in form with. */
  accountLabel: string;
  /** Space type NSID to narrow to. Omit for every space. */
  type?: string;
}) {
  const { did: signedInDid } = useAtprotoSession();
  const grant = useSpaceGrant();
  const transport = useOwnPdsTransport();

  const [uris, setUris] = useState<string[]>([]);
  const [complete, setComplete] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  // `listSpaces` only ever answers about the caller's own account (its
  // `spaceDid` filter narrows by authority, not by whose PDS is asked), so
  // there is nothing to fetch unless the visitor *is* the account in the
  // address. Any space grant carries it: `read_self` is enough.
  const isSelf = Boolean(signedInDid && signedInDid === authorityDid);
  const canList = isSelf && transport !== null && (grant === 'read' || grant === 'read_self');

  useEffect(() => {
    let cancelled = false;
    setUris([]);
    setComplete(false);
    setError(null);
    if (!canList || !transport) return undefined;

    setLoading(true);
    collectSpacePages(
      async (cursor) => {
        const page = await listSpaces(transport, {
          spaceType: type,
          limit: SPACES_PER_PAGE,
          cursor,
        });
        return { cursor: page.cursor, items: page.spaces.map((view) => view.space) };
      },
      { limit: SPACES_PER_PAGE },
    )
      .then((result) => {
        if (cancelled) return;
        setUris(result.items);
        setComplete(result.complete);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canList, transport, type]);

  const query = filter.trim().toLowerCase();
  const visible = useMemo(
    () => (query ? uris.filter((uri) => uri.toLowerCase().includes(query)) : uris),
    [uris, query],
  );

  useChromeBarField({
    placeholder: 'Filter spaces…',
    label: 'Filter the spaces in this list',
    value: filter,
    onChange: setFilter,
    resultsId: CHROME_RESULTS_ID,
    status: uris.length === 0 ? null : `${formatCount(visible.length)}/${formatCount(uris.length)}`,
  });

  return (
    <AppearIn delay={0.1} id={CHROME_RESULTS_ID}>
      <section className="fx-card fx-sp-section">
        <div className="fx-sp-head">
          <h2 className="fx-sp-h2">Spaces this account has written to</h2>
          {uris.length > 0 && (
            <span className="fx-sp-head-count">{formatCount(uris.length)}</span>
          )}
        </div>

        {grant === 'anonymous' && (
          <SpaceAccessPanel
            state={{ status: 'anonymous' }}
            what="the spaces this account writes to"
            defaultAccount={accountLabel}
          />
        )}
        {grant !== 'anonymous' && !isSelf && grant !== 'unknown' && (
          <NotSelfNote signedInDid={signedInDid} />
        )}

        {isSelf && grant === 'unknown' && <p className="fx-sp-msg">Checking your access…</p>}
        {isSelf && grant === 'none' && <SpaceAccessPanel state={{ status: 'no-grant' }} />}

        {canList && (
          <>
            {error && <p className="fx-sp-err">{error}</p>}
            {!error && loading && uris.length === 0 && (
              <div className="fx-sp-body">
                <SkeletonRowList rows={4} trailingWidth="5rem" />
              </div>
            )}
            {!error && !loading && uris.length === 0 && (
              <p className="fx-sp-msg">
                {type
                  ? 'No spaces of this type have been written to from this account.'
                  : 'This account hasn’t written to any spaces yet.'}
              </p>
            )}
            {uris.length > 0 && visible.length === 0 && (
              <p className="fx-sp-msg">
                No spaces match <code>{filter.trim()}</code>.
              </p>
            )}
            {visible.length > 0 && <SpaceRows uris={visible} selfDid={signedInDid} />}
            {!complete && uris.length > 0 && (
              <p className="fx-sp-note fx-sp-foot">
                Showing the first {formatCount(uris.length)} spaces.
              </p>
            )}
          </>
        )}
      </section>
    </AppearIn>
  );
}

/**
 * Authority handles for a list of space URIs, resolved once per distinct DID.
 *
 * Keyed off a joined string rather than a parsed array so the effect has one
 * primitive dependency: callers hand us a fresh array on most renders, and a
 * memo over that array would be re-created just as often.
 */
function useAuthorityHandles(uris: string[]): Map<string, string> {
  const [handles, setHandles] = useState<Map<string, string>>(new Map());
  const uriKey = uris.join('\n');

  useEffect(() => {
    const dids = new Set<string>();
    for (const uri of uriKey ? uriKey.split('\n') : []) {
      const parts = parseSpaceAtUri(uri);
      if (parts) dids.add(parts.authority);
    }
    if (dids.size === 0) return undefined;

    let cancelled = false;
    Promise.all(
      [...dids].map(async (did) => [did, await resolveDidHandle(did)] as const),
    ).then((pairs) => {
      if (cancelled) return;
      const next = new Map<string, string>();
      for (const [did, handle] of pairs) if (handle) next.set(did, handle);
      setHandles(next);
    });

    return () => {
      cancelled = true;
    };
  }, [uriKey]);

  return handles;
}

/**
 * A `spaceView` is a URI and nothing else — no name, no member count, no
 * timestamp — so every column here is parsed back out of the address itself.
 * A URI this app cannot parse still gets a row, as text: it is a real space
 * that simply has no page here, and hiding it would be worse than showing it.
 *
 * The authority is a column and not a detail. `listSpaces` returns every space
 * the account writes to, which spans spaces anchored on other people's DIDs —
 * so type and key alone collide constantly (everyone's bulletin board is
 * `my.bulletin.board/self`), and rows for genuinely different spaces would
 * otherwise be indistinguishable.
 */
export function SpaceRows({ uris, selfDid }: { uris: string[]; selfDid?: string | null }) {
  const handles = useAuthorityHandles(uris);
  return (
    <ul className="fx-sp-list">
      {uris.map((uri) => {
        const parts = parseSpaceAtUri(uri);
        return (
          <li key={uri}>
            {parts ? (
              <Link href={spaceExplorePath(parts)} prefetch={false} className="fx-sp-row">
                <code className="fx-sp-row-main">{parts.spaceType}</code>
                <span className="fx-sp-row-sub">{parts.skey}</span>
                <span className="fx-sp-row-end">
                  {/* Falls back to the DID until the handle resolves, and stays
                      on the DID if it never does — an authority with no
                      bidirectionally valid handle is still a real authority. */}
                  <span className="fx-sp-row-mono">
                    {handles.get(parts.authority)
                      ? `@${handles.get(parts.authority)}`
                      : shortDid(parts.authority)}
                  </span>
                  {selfDid === parts.authority && <span className="fx-row-you">yours</span>}
                </span>
              </Link>
            ) : (
              <div className="fx-sp-row" data-muted>
                <code>{uri}</code>
                <span className="fx-sp-row-end">unrecognised address</span>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
