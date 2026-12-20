'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import NotFoundPanel from '@/components/NotFoundPanel';
import { encodeRepo, shortDid } from '@/utils/atproto/urls';
import { formatSpaceRef, isValidNsid, isValidRecordKey } from '@/utils/atproto/spaceUri';
import { resolveDidHandle, type IdentityBundle } from '@/utils/atproto/identity';
import { resolveSpaceAuthority, type SpaceAuthority } from '@/utils/atproto/spaceIdentity';
import {
  collectSpacePages,
  getSpace,
  listSpaceMembers,
  listSpaceWriters,
  SPACE_POLICY,
  SPACE_REPO_WRITE,
  spaceErrorCode,
  type SpacePolicy,
  type SpaceTransport,
} from '@/utils/atproto/spaceClient';
import AppearIn from '../AppearIn';
import Breadcrumb from '../Breadcrumb';
import SkeletonSwap from '../skeletons/SkeletonSwap';
import { SpaceSkeleton } from '../skeletons/pages';
import { SkeletonRowList } from '../skeletons/primitives';
import CopyButton from '../CopyButton';
import { CHROME_RESULTS_ID, useChromeBarField } from '../ChromeBarContext';
import { formatCount } from '../collectionListHelpers';
import SpaceAccessPanel, {
  SpaceReadErrorPanel,
  SpaceReauthorizeButton,
} from './SpaceAccessPanel';
import SpaceAuthorityCard from './SpaceAuthorityCard';
import SpaceTitleBar from './SpaceTitleBar';
import SpaceTypeCard from './SpaceTypeCard';
import YourSpaceRecordsSection from './YourSpaceRecordsSection';
import {
  CreateSpaceHereButton,
  DeleteSpaceButton,
  ManageSpaceButton,
} from './SpaceManageSection';
import {
  AddMemberButton,
  policyUsesMemberList,
  RemoveMemberButton,
} from './SpaceMemberAdmin';
import {
  useOwnPdsTransport,
  useResolvedIdentity,
  useSpaceAccess,
  useSpaceGrant,
  useSpaceManageOps,
  type SpaceAccessState,
} from './useSpaceAccess';

const MEMBERS_PER_PAGE = 100;

/**
 * L3 — `/explore/{authority}/space/{spaceType}/{skey}` — the space itself.
 *
 * Everything above the fold is Tier 0 and renders for anyone: the address, the
 * authority's DID document, the type declaration. Everything below it needs a
 * space credential (or, for a publicly readable space, an anonymous one), and
 * which of the two member-enumeration methods is even available depends on
 * who is asking — see MembersSection.
 */
export default function SpaceExplorer({
  repo,
  spaceType,
  skey,
}: {
  repo: string;
  spaceType: string;
  skey: string;
}) {
  const { identity, error } = useResolvedIdentity(repo);

  if (!isValidNsid(spaceType) || !isValidRecordKey(skey)) {
    return (
      <NotFoundPanel
        eyebrow="Not a space address"
        headline="That isn’t a space address."
        body={`A space is addressed as at:space/{did}/{type}/{key}, where the type is a lexicon NSID and the key is a record key. "${spaceType}/${skey}" isn’t one.`}
        initialQuery={spaceType}
      />
    );
  }
  if (error) {
    return (
      <NotFoundPanel
        eyebrow="Couldn’t resolve"
        headline="That handle didn’t resolve."
        body={`We couldn’t find an account for “${repo}”. Check the spelling, or try a DID or an at:// URI below.`}
        details={error}
        initialQuery={repo}
      />
    );
  }

  return (
    <SkeletonSwap loading={!identity} skeleton={<SpaceSkeleton />}>
      {identity && <SpaceView identity={identity} spaceType={spaceType} skey={skey} />}
    </SkeletonSwap>
  );
}

function SpaceView({
  identity,
  spaceType,
  skey,
}: {
  identity: IdentityBundle;
  spaceType: string;
  skey: string;
}) {
  const { did: signedInDid } = useAtprotoSession();
  // The canonical spelling, built through formatSpaceRef rather than
  // concatenated: a space credential's `sub` is compared against this string
  // byte for byte, so a stray slash or a re-encoded key is a hard failure.
  const space = useMemo(
    () => formatSpaceRef({ authority: identity.did, spaceType, skey }),
    [identity.did, spaceType, skey],
  );
  const access = useSpaceAccess(space);
  const ownTransport = useOwnPdsTransport();
  const isAuthority = Boolean(signedInDid && signedInDid === identity.did);

  // Administration is OAuth-only, owner-only, and gated on its own `manage`
  // axis — a grant that reads or writes everything in a space still authorizes
  // none of it. All three conditions are checked here, once, and the result is
  // what the sections below are handed; none of them re-derives it.
  const manageOps = useSpaceManageOps();
  const adminTransport = isAuthority ? ownTransport : null;
  const canCreate = adminTransport !== null && Boolean(manageOps?.has('create'));
  const canUpdate = adminTransport !== null && Boolean(manageOps?.has('update'));
  const canDelete = adminTransport !== null && Boolean(manageOps?.has('delete'));
  // Settled and empty, as opposed to not settled yet. A session that predates
  // this permission — or one whose owner unticked the row — reads its own space
  // perfectly well and can do nothing to it, with no visible reason why.
  //
  // Gated on the session carrying *some* space grant, which is the only signal
  // there is that the account's server understands `space:` at all. Without it
  // an account on a server that drops the whole scope would be offered a
  // re-authorization that cannot succeed: the picker doesn't show the space
  // rows for those servers, so the tick it asks for isn't there to make.
  const grant = useSpaceGrant();
  const manageGrantMissing =
    adminTransport !== null &&
    manageOps?.size === 0 &&
    (grant === 'read' || grant === 'read_self');

  const [authority, setAuthority] = useState<SpaceAuthority | null>(null);
  useEffect(() => {
    let cancelled = false;
    setAuthority(null);
    resolveSpaceAuthority(identity.did).then((resolved) => {
      if (!cancelled) setAuthority(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [identity.did]);

  const repoSeg = encodeRepo(identity.handle || identity.did);
  const spacePath = `/explore/${repoSeg}/space/${spaceType}/${encodeURIComponent(skey)}`;
  const spaceHost = authority?.spaceHost ?? null;

  // `getSpace` is OAuth-only and answers only the authority: a space's policy
  // is the authority's own state. Nobody else can read it here.
  const configTransport = isAuthority ? ownTransport : null;
  // Read once here rather than inside each section: the members list needs the
  // policy to know whether there is a member list to read, and two fetches of
  // the same policy would be two answers that can disagree.
  const configState = useSpacePolicy(space, configTransport);

  // Every access state that got as far as identifying the visitor carries
  // their DID; the rest (anonymous, no-grant, resolving, the terminal
  // failures) have no repo of their own to show and the section is skipped.
  const viewerDid = 'did' in access ? access.did : null;

  return (
    <div className="fx-explorer" data-page="space">
      <div className="fx-head">
        <AppearIn rise>
          <SpaceTitleBar
            crumbs={
              <Breadcrumb
                handle={identity.handle}
                did={identity.did}
                pds={identity.pds}
                spaceRoot
                spaceType={spaceType}
                skey={skey}
                titled
              />
            }
            title={skey}
            pill={
              <span className="fx-pill fx-sp-pill-accent">
                <Lock size={12} aria-hidden />
                Space
              </span>
            }
            address={space}
            actions={<CopyButton value={space} label="Space address" />}
            shareUrl={spacePath}
          />
        </AppearIn>
      </div>

      {/* Reference material, in the sidebar. Everything here describes the
          space rather than offering a way into it. */}
      <aside className="fx-side" aria-label="About this space">
        <AppearIn delay={0.08}>
          <SpaceAuthorityCard did={identity.did} handle={identity.handle} />
        </AppearIn>
        <AppearIn delay={0.12}>
          <SpaceTypeCard nsid={spaceType} />
        </AppearIn>
        <AppearIn delay={0.16}>
          <ConfigSection
            space={space}
            spaceType={spaceType}
            skey={skey}
            repoSeg={repoSeg}
            state={configState}
            hasTransport={configTransport !== null}
            adminTransport={adminTransport}
            canCreate={canCreate}
            canUpdate={canUpdate}
            canDelete={canDelete}
            manageGrantMissing={manageGrantMissing}
          />
        </AppearIn>
      </aside>

      {/* What you can click into comes first — the same order the public
          explorer uses, where a repo page opens on its collections and the
          descriptive material sits beside it. */}
      <div className="fx-main">
        {viewerDid && (
          <AppearIn delay={0.04}>
            <YourSpaceRecordsSection
              space={space}
              spacePath={spacePath}
              myDid={viewerDid}
            />
          </AppearIn>
        )}

        <MembersSection
          space={space}
          spaceHost={spaceHost}
          access={access}
          isAuthority={isAuthority}
          ownTransport={ownTransport}
          spacePath={spacePath}
          adminTransport={canUpdate ? adminTransport : null}
          policy={configState.policy}
          policySettled={!configState.loading && (configState.policy !== null || configState.error != null)}
          configVersion={configState.version}
        />

        {access.status === 'ready' && access.anonymous && (
          <AppearIn delay={0.12}>
            <p className="fx-sp-note">
              This space is publicly readable, so you’re seeing it without signing in.
            </p>
          </AppearIn>
        )}
        {access.status !== 'ready' && access.status !== 'self-only' && (
          <AppearIn delay={0.12}>
            <SpaceAccessPanel state={access} what="this space" />
          </AppearIn>
        )}
        {/* The "open your own records" link this block used to carry is now the
            section above, which shows the collections instead of pointing at
            them. What's left is the part that still needs saying: the rest of
            the space is out of reach. */}
        {access.status === 'self-only' && (
          <AppearIn delay={0.12}>
            <SpaceAccessPanel state={access} what="other members’ records" />
          </AppearIn>
        )}
      </div>
    </div>
  );
}

type SpaceConfigState = {
  policy: SpacePolicy | null;
  error: unknown;
  loading: boolean;
  reload: () => void;
  /**
   * Bumped by `reload` and by nothing else. The members list keys its own fetch
   * off this rather than off the policy object, whose identity also changes on
   * the first load — which would cost every visitor a second member fetch to
   * catch a case only the authority can reach.
   */
  version: number;
};

/**
 * The space's policy, or the reason there isn't one.
 *
 * Lifted out of the section that renders it because the members list needs the
 * policy too: only a memberspace has a member list, and a members section that
 * fetched its own copy could be describing a different policy after an update
 * lands.
 *
 * `reload` is what an administrative write calls when it succeeds. The methods
 * answer with no body, so re-reading is the only way to learn what the policy
 * became — and re-reading rather than patching local state means the screen
 * shows what the host stored, not what we asked it to store.
 */
function useSpacePolicy(space: string, transport: SpaceTransport | null): SpaceConfigState {
  const [policy, setPolicy] = useState<SpacePolicy | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setPolicy(null);
    setError(null);
    if (!transport) return undefined;
    setLoading(true);
    getSpace(transport, { space })
      .then((result) => {
        if (!cancelled) setPolicy(result.policy);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [transport, space, nonce]);

  return { policy, error, loading, reload, version: nonce };
}

/**
 * The space's policy, for its authority, and the controls for changing it.
 *
 * `getSpace` fails in two quite different ways that this section keeps apart:
 *
 *   - `SpaceNotFound` means nobody has created a space at this address. In the
 *     beta a space must exist before anything is written to it, so for the
 *     would-be authority this is a thing to offer, not an error to report.
 *   - Anything else is a host problem this page can't fix, and is said once.
 */
function ConfigSection({
  space,
  spaceType,
  skey,
  repoSeg,
  state,
  hasTransport,
  adminTransport,
  canCreate,
  canUpdate,
  canDelete,
  manageGrantMissing,
}: {
  space: string;
  spaceType: string;
  skey: string;
  repoSeg: string;
  state: SpaceConfigState;
  /** Whether anything could be read at all; distinct from "nothing came back". */
  hasTransport: boolean;
  /** OAuth transport when the visitor is the authority, else null. */
  adminTransport: SpaceTransport | null;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  /** The visitor owns this space but their grant carries no `manage` op. */
  manageGrantMissing: boolean;
}) {
  const { policy, error, loading, reload } = state;
  const unconfigured = spaceErrorCode(error) === 'SpaceNotFound';

  // Only the authority can read a policy, so for everyone else the section is
  // skipped entirely rather than shown empty.
  if (!hasTransport) return null;

  return (
    <section className="fx-card fx-sp-section">
      <div className="fx-sp-head">
        <h2 className="fx-sp-h2">Space policy</h2>
        {policy && adminTransport && (canUpdate || canDelete) && (
          <span className="fx-sp-head-end">
            {canUpdate && (
              <ManageSpaceButton
                space={space}
                transport={adminTransport}
                policy={policy}
                onUpdated={reload}
              />
            )}
            {canDelete && (
              <DeleteSpaceButton
                space={space}
                transport={adminTransport}
                returnPath={`/explore/${repoSeg}?tab=spaces`}
              />
            )}
          </span>
        )}
      </div>
      <div className="fx-sp-body">
        {loading && <p className="fx-sp-msg">Reading the space policy…</p>}
        {!loading && error != null && !unconfigured && (
          <p className="fx-sp-note">
            Your server didn’t return this space’s policy
            {spaceErrorCode(error) ? ` (${spaceErrorCode(error)})` : ''}.
          </p>
        )}
        {!loading && unconfigured && (
          <>
            <p className="fx-sp-note">
              There is no space at this address yet.
            </p>
            {canCreate && adminTransport && (
              <span className="fx-sp-self-start">
                <CreateSpaceHereButton
                  spaceType={spaceType}
                  skey={skey}
                  transport={adminTransport}
                  onCreated={reload}
                />
              </span>
            )}
          </>
        )}
        {!loading && manageGrantMissing && (
          <>
            <p className="fx-sp-note">
              This is your space, but this session was authorized without the
              space-management permission, so its policy and its member list
              are read-only here. Authorize again to change them.
            </p>
            <SpaceReauthorizeButton
              preselect={['spacesManage']}
              label="Authorize space management"
            />
          </>
        )}
        {policy && (
          <dl className="fx-sp-fields">
            <div>
              <dt>Who has access</dt>
              <dd className="fx-sp-prose">{describePolicy(policy)}</dd>
            </div>
            {policy.$type === SPACE_POLICY.member && (
              <div>
                <dt>Application access</dt>
                <dd className="fx-sp-prose">{describeAllowedApps(policy.allowedApps)}</dd>
              </div>
            )}
          </dl>
        )}
      </div>
    </section>
  );
}

/**
 * An unrecognised `$type` is an implementation this build doesn't know, and the
 * safe reading of an unknown rule is "unknown" — never the permissive one.
 */
function describePolicy(policy: SpacePolicy): string {
  switch (policy.$type) {
    case SPACE_POLICY.personal:
      return 'Personal: only you can read or write it.';
    case SPACE_POLICY.member: {
      const read = policy.publicRead ? 'anyone can read' : 'members can read';
      const write = policy.publicWrite
        ? 'any account can write'
        : 'members with write access can write';
      return `Member list: ${read}, and ${write}.`;
    }
    case SPACE_POLICY.managed:
      return policy.managingApp
        ? `Managed by an application (${policy.managingApp}), which decides who has access.`
        : 'Managed by an application, which decides who has access.';
    default:
      return `Unknown policy${policy.$type ? ` (${policy.$type})` : ''}. This build doesn’t recognise it and makes no assumption about what it allows.`;
  }
}

function describeAllowedApps(allowed: string[] | undefined): string {
  if (!allowed || allowed.length === 0) {
    return 'Any application a member authorizes may read the space.';
  }
  return `Only ${allowed.length} named application${allowed.length === 1 ? '' : 's'} may read the space.`;
}

type MemberRowData = { did: string; rev?: string; access?: string };

/**
 * Who is in the space, by whichever of the two methods the visitor can reach.
 *
 * They are not interchangeable and neither is a general-purpose member list:
 *
 *   - `listMembers` is the authority's own membership state. It takes OAuth,
 *     requires the caller to *be* the authority, and exists only for a
 *     memberspace (any other policy answers `PolicyMismatch`).
 *   - `listWriters` is the space host's writer set, reachable only with a
 *     credential. It enumerates accounts that have written, so a member who has
 *     never posted is missing from it.
 *
 * So the authority of a memberspace sees membership and everyone else sees
 * writers, and the section says which of the two it is showing.
 */
function MembersSection({
  space,
  spaceHost,
  access,
  isAuthority,
  ownTransport,
  spacePath,
  adminTransport,
  policy,
  policySettled,
  configVersion,
}: {
  space: string;
  spaceHost: string | null;
  access: SpaceAccessState;
  isAuthority: boolean;
  ownTransport: SpaceTransport | null;
  spacePath: string;
  /**
   * OAuth transport when the visitor may edit the member list, else null.
   * Membership is a space-level `update`, so this is null for an authority
   * whose grant covers reading and writing records but not administration.
   */
  adminTransport: SpaceTransport | null;
  /** The space's policy, when the visitor is its authority. */
  policy: SpacePolicy | null;
  /** Whether the policy read has finished (either way). */
  policySettled: boolean;
  /**
   * Bumped when the policy is re-read. Creating a space or changing its policy
   * changes what `listMembers` answers, and this is what makes the list ask
   * again instead of holding the stale answer.
   */
  configVersion: number;
}) {
  const [rows, setRows] = useState<MemberRowData[]>([]);
  const [complete, setComplete] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [filter, setFilter] = useState('');
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const authorityCanList = isAuthority && ownTransport !== null;
  // The authority's own list exists only for a memberspace. Until the policy
  // has been read, neither list is fetched, so the section doesn't flash the
  // writer set before swapping to the member list.
  const policyPending = authorityCanList && !policySettled;
  const useAuthorityList = authorityCanList && policy?.$type === SPACE_POLICY.member;
  const credentialTransportForSpace = access.status === 'ready' ? access.transport : null;
  const authorityDid = access.status === 'ready' ? access.authority.did : null;
  // Only against the authority's own list. The writer set is derived from what
  // has been written and is not a list anything can be added to or removed
  // from, so offering the controls beside it would be offering a lie.
  const canEditMembers = useAuthorityList && adminTransport !== null;

  useEffect(() => {
    let cancelled = false;
    setRows([]);
    setComplete(false);
    setError(null);
    if (!spaceHost || policyPending) return undefined;
    const transport = useAuthorityList ? ownTransport : credentialTransportForSpace;
    if (!transport) return undefined;

    setLoading(true);
    collectSpacePages<MemberRowData>(
      async (cursor) => {
        if (useAuthorityList) {
          const page = await listSpaceMembers(transport, {
            space,
            limit: MEMBERS_PER_PAGE,
            cursor,
          });
          return {
            cursor: page.cursor,
            items: page.members.map((m) => ({
              did: m.did,
              access: m.read && m.write ? 'read, write' : m.write ? 'write' : 'read',
            })),
          };
        }
        if (!authorityDid) return { cursor: undefined, items: [] };
        const page = await listSpaceWriters(transport, spaceHost, {
          space,
          authority: authorityDid,
          limit: MEMBERS_PER_PAGE,
          cursor,
        });
        // Removed writers stay listed for a while so syncers can drop their
        // copy. They are no longer in the space, so they aren't shown.
        return {
          cursor: page.cursor,
          items: page.repos.flatMap((entry) =>
            entry.$type === SPACE_REPO_WRITE ? [{ did: entry.repo, rev: entry.repoRev }] : [],
          ),
        };
      },
      { limit: MEMBERS_PER_PAGE },
    )
      .then((result) => {
        if (cancelled) return;
        setRows(result.items);
        setComplete(result.complete);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    space,
    spaceHost,
    policyPending,
    useAuthorityList,
    ownTransport,
    credentialTransportForSpace,
    authorityDid,
    nonce,
    configVersion,
  ]);

  const query = filter.trim().toLowerCase();
  const visible = useMemo(
    () => (query ? rows.filter((row) => row.did.toLowerCase().includes(query)) : rows),
    [rows, query],
  );

  useChromeBarField({
    placeholder: 'Filter members…',
    label: 'Filter the members of this space',
    value: filter,
    onChange: setFilter,
    resultsId: CHROME_RESULTS_ID,
    status: rows.length === 0 ? null : `${formatCount(visible.length)}/${formatCount(rows.length)}`,
  });

  const active =
    Boolean(spaceHost) && !policyPending && (useAuthorityList || credentialTransportForSpace !== null);

  return (
    <AppearIn delay={0.08} id={CHROME_RESULTS_ID}>
      <section className="fx-card fx-sp-section">
        <div className="fx-sp-head">
          <h2 className="fx-sp-h2">
            {useAuthorityList ? 'Members' : 'Repositories in this space'}
          </h2>
          {rows.length > 0 && (
            <span className="fx-sp-head-count">{formatCount(rows.length)}</span>
          )}
          {canEditMembers && adminTransport && (
            <span className="fx-sp-head-end">
              <AddMemberButton space={space} transport={adminTransport} onAdded={reload} />
            </span>
          )}
        </div>
        <div className="fx-sp-body">
          <p className="fx-sp-note">
            {useAuthorityList
              ? 'Only the authority can read this list.'
              : 'Accounts that have written here. Members who never wrote don’t appear.'}
          </p>
          {authorityCanList && policySettled && policy && !policyUsesMemberList(policy) && (
            <p className="fx-sp-note">
              This space’s policy has no member list, so this shows who has written.
            </p>
          )}
          {active && error != null && <SpaceReadErrorPanel err={error} what="this space" />}
          {active && error == null && loading && rows.length === 0 && (
            <SkeletonRowList rows={4} trailingWidth="5rem" />
          )}
        </div>

        {!active && !error && (
          <p className="fx-sp-msg">
            {policyPending
              ? 'Reading the space policy…'
              : access.status === 'acquiring' || access.status === 'resolving'
              ? 'Waiting on a space credential…'
              : access.status === 'locked'
                ? 'Unlock this space to read who is in it.'
                : 'Not readable without whole-space access.'}
          </p>
        )}

        {active && error == null && (
          <>
            {!loading && rows.length === 0 && (
              <p className="fx-sp-msg">
                {useAuthorityList
                  ? 'No members yet.'
                  : 'Nobody has written to this space yet.'}
              </p>
            )}
            {rows.length > 0 && visible.length === 0 && (
              <p className="fx-sp-msg">
                No members match <code>{filter.trim()}</code>.
              </p>
            )}
            {visible.length > 0 && (
              <ul className="fx-sp-list">
                {visible.map((row) => (
                  <MemberRow
                    key={row.did}
                    row={row}
                    spacePath={spacePath}
                    space={space}
                    adminTransport={canEditMembers ? adminTransport : null}
                    onRemoved={reload}
                  />
                ))}
              </ul>
            )}
            {!complete && rows.length > 0 && (
              <p className="fx-sp-note fx-sp-foot">
                Showing the first {formatCount(rows.length)}.
              </p>
            )}
          </>
        )}
      </section>
    </AppearIn>
  );
}

/**
 * The remove control is a sibling of the row's link rather than a child of it:
 * a button inside an anchor is invalid, and nesting one would make every
 * removal a race between the click handler and the navigation.
 */
function MemberRow({
  row,
  spacePath,
  space,
  adminTransport,
  onRemoved,
}: {
  row: MemberRowData;
  spacePath: string;
  space: string;
  adminTransport: SpaceTransport | null;
  onRemoved: () => void;
}) {
  const [handle, setHandle] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHandle(null);
    resolveDidHandle(row.did).then((resolved) => {
      if (!cancelled) setHandle(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [row.did]);

  return (
    <li>
      <Link href={`${spacePath}/${encodeRepo(row.did)}`} prefetch={false} className="fx-sp-row">
        <span className="fx-sp-row-main">{handle ? `@${handle}` : shortDid(row.did)}</span>
        {handle && <span className="fx-sp-row-sub">{shortDid(row.did)}</span>}
        {row.rev && <span className="fx-sp-row-end">rev {row.rev}</span>}
        {row.access && <span className="fx-sp-row-end">{row.access}</span>}
      </Link>
      {adminTransport && (
        <span className="fx-sp-row-aside">
          <RemoveMemberButton
            space={space}
            did={row.did}
            handle={handle}
            transport={adminTransport}
            onRemoved={onRemoved}
          />
        </span>
      )}
    </li>
  );
}
