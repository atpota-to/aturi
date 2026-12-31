'use client';

import { useRef, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { IdentityBundle } from '@/utils/atproto/identity';
import RepoStatusNotice from './RepoStatusNotice';
import { DEFAULT_REPO_SECTIONS, sectionHidden } from '@/utils/exploreSections';
import { setSectionHidden } from '@/utils/preferences';
import Link from 'next/link';
import {
  BadgeCheck,
  CalendarDays,
  ChartColumn,
  ChevronLeft,
  Eye,
  EyeOff,
  Fingerprint,
  FolderTree,
  Images,
  Layers,
  Link2,
  Orbit,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { usePreferences } from '@/components/PreferencesProvider';
import AppearIn from './AppearIn';
import Breadcrumb from './Breadcrumb';
import CopyButton from './CopyButton';
import { HandleCheckMark } from './HandleCheck';
import AccountChecks, { CheckNavBadge } from './AccountChecks';
import dynamic from 'next/dynamic';
import { ToolSkeleton } from '@/components/tools/ToolFrame';
import ProfileHeader from './ProfileHeader';
import RelationshipStrip from './RelationshipStrip';
import { STACKED_QUERY, useMediaQuery } from './useIsNarrow';
import { useRepoIdentity } from './useRepoIdentity';
import CollectionsTab from './tabs/CollectionsTab';
import SpacesTab from './tabs/SpacesTab';
import IdentityTab from './tabs/IdentityTab';
import AuditTab from './tabs/AuditTab';
import PeekableBacklinks from './tabs/PeekableBacklinks';
import GraphTab from './graph/GraphTab';
import ExchangeCard from './graph/ExchangeCard';
import NotFoundPanel from '@/components/NotFoundPanel';
import SkeletonSwap from './skeletons/SkeletonSwap';
import { useFadeOnChange } from '@/components/useFadeOnChange';
import SegmentThumb from '@/components/SegmentThumb';
import TabStrip from '@/components/TabStrip';
import { RepoSkeleton } from './skeletons/pages';
import { useCollectionsDisplay } from './useCollectionsDisplay';
import ScrollHint from './ScrollHint';

/**
 * The page's views, as `?tab=` names them. Each keeps the name it had when
 * it was a tab of its own, though some now share one: a shared link, the
 * account card's rows (AccountChecks) and the iOS app's deep links
 * (DeepLinkRouting.swift) still open the view they always did. The iOS app
 * opens a repo page on Collections for a name it doesn't know (`checks`,
 * `handle`, `relays`, `pds`).
 */
export type RepoViewId =
  | 'collections'
  | 'blobs'
  | 'spaces'
  | 'glance'
  | 'checks'
  | 'labels'
  | 'visibility'
  | 'handle'
  | 'relays'
  | 'pds'
  | 'identity'
  | 'audit'
  | 'backlinks'
  | 'graph'
  | 'lists'
  | 'activity';

export interface RepoTab {
  id: string;
  label: string;
  icon: LucideIcon;
  /** The views it holds; the first is the one it opens on. */
  views: readonly RepoViewId[];
}

/**
 * The folder tabs. Ten ran past the card on anything short of a wide
 * desktop, so some views share a folder. Checks opens on an overview of
 * every check on the account (ChecksOverview), each row opening that
 * check's own view, with the way back at the top of it (ChecksBack).
 * Identity holds the DID document beside the PLC log of how it came to be,
 * switched at the top of its sheet (ViewSwitch). What still doesn't fit
 * waits behind More (TabStrip).
 */
const TABS: readonly RepoTab[] = [
  { id: 'collections', label: 'Collections', icon: FolderTree, views: ['collections'] },
  { id: 'blobs', label: 'Blobs', icon: Images, views: ['blobs'] },
  { id: 'spaces', label: 'Spaces', icon: Layers, views: ['spaces'] },
  { id: 'glance', label: 'Stats', icon: ChartColumn, views: ['glance'] },
  {
    id: 'checks',
    label: 'Checks',
    icon: ShieldCheck,
    views: ['checks', 'labels', 'visibility', 'handle', 'relays', 'pds'],
  },
  { id: 'identity', label: 'Identity', icon: Fingerprint, views: ['identity', 'audit'] },
  { id: 'backlinks', label: 'Backlinks', icon: Link2, views: ['backlinks'] },
  { id: 'graph', label: 'Graph', icon: Orbit, views: ['graph'] },
];

/**
 * Two tools that read the whole account, opened from the sidebar's Tools
 * list as tabs of this page. They join the strip only while one is open, so
 * the strip keeps to the repository's own views.
 */
const TOOL_TABS: readonly RepoTab[] = [
  { id: 'lists', label: 'Lists and verifications', icon: BadgeCheck, views: ['lists'] },
  { id: 'activity', label: 'Activity calendar', icon: CalendarDays, views: ['activity'] },
];

/** The page's tabs, as the account's sidebar (AccountFrame) lists them. */
export const REPO_TABS = TABS;
export const REPO_TOOL_TABS = TOOL_TABS;

/** A switched tab's views by the names its switch gives them. */
const VIEW_LABELS: Partial<Record<RepoViewId, string>> = {
  identity: 'Document',
  audit: 'Log',
};

/**
 * The tab a `?tab=` value opens, and the view within it; anything else is
 * the Collections tab. `tabs` is the strip the visitor sees (useRepoTabs),
 * so a hidden Stats tab is not reached by its address either.
 */
export function repoTabFor(
  param: string | null,
  tabs: readonly RepoTab[] = TABS,
): { tab: RepoTab; view: RepoViewId } {
  const tab = [...tabs, ...TOOL_TABS].find((t) => t.views.includes(param as RepoViewId));
  return tab ? { tab, view: param as RepoViewId } : { tab: tabs[0], view: 'collections' };
}

/** The checks' badges, on the Checks tab in the strip, the menu and the sidebar. */
export function RepoTabBadge({ tab, did }: { tab: RepoTab; did: string }) {
  return tab.id === 'checks' ? <CheckNavBadge did={did} check="both" /> : null;
}

// Loaded when their tab opens; the card's rows need only the runs.
const toolLoading = () => <ToolSkeleton rows={4} />;
const LabelChecker = dynamic(() => import('@/components/tools/LabelChecker'), { loading: toolLoading });
const ShadowbanChecker = dynamic(() => import('@/components/tools/ShadowbanChecker'), { loading: toolLoading });
const HandleDebugger = dynamic(() => import('@/components/tools/HandleDebugger'), { loading: toolLoading });
const RelayCheck = dynamic(() => import('@/components/tools/RelayCheck'), { loading: toolLoading });
const PdsVersionCheck = dynamic(() => import('@/components/tools/PdsVersionCheck'), { loading: toolLoading });
const ChecksOverview = dynamic(() => import('./ChecksOverview'), { loading: toolLoading });
const Memberships = dynamic(() => import('@/components/tools/Memberships'), { loading: toolLoading });
const ActivityCalendar = dynamic(() => import('@/components/tools/ActivityCalendar'), { loading: toolLoading });
// The Stats and Blobs tabs carry the export reader with them.
const RepoStatsTab = dynamic(() => import('./stats/RepoStatsTab'), { loading: toolLoading });
const BlobsTab = dynamic(() => import('./tabs/BlobsTab'), { loading: toolLoading });

export default function RepoExplorer({ repo }: { repo: string }) {
  const { identity, error } = useRepoIdentity(repo);
  const files = useCollectionsDisplay() === 'files';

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
    <SkeletonSwap loading={!identity} skeleton={<RepoSkeleton files={files} />}>
      {identity && <RepoView identity={identity} />}
    </SkeletonSwap>
  );
}

/**
 * The repo page proper. Split from the resolver above so the skeleton and the
 * loaded page are two states of one <SkeletonSwap> rather than two returns
 * that cut between each other.
 *
 * The breadcrumb, the glance stats and the tabbed repository card. The
 * account itself (its card, how the visitor relates to it, its tools) is in
 * the sidebar the frame draws beside every page of the repository
 * (AccountFrame), so it stays put as the visitor moves through it. Stacked,
 * the sidebar goes under the page, so the card comes here instead, under
 * the breadcrumb, where the account leads the page as it always has.
 */
function RepoView({ identity }: { identity: IdentityBundle }) {
  const { prefs, update, loading } = usePreferences();
  const stacked = useMediaQuery(STACKED_QUERY);

  // Until prefs settle we use the defaults so first paint matches SSR and
  // avoids a hydration mismatch.
  const repoSections = loading ? DEFAULT_REPO_SECTIONS : prefs.repoSections;
  const profileHidden = sectionHidden(repoSections, 'profile');

  return (
    <div className="fx-explorer" data-page="repo">
      <div className="fx-head">
        {/* The collection and record pages carry a visible h1 title bar; here
            the account card is the title, so the page's h1 is for assistive
            tech only and the card keeps its h2. */}
        <h1 className="fn-sr-only">{identity.handle ? `@${identity.handle}` : identity.did}</h1>
        {/* Breadcrumb at the repo level shows pds → @handle — fixed at the
            top, not part of the configurable section list. */}
        <AppearIn rise>
          <Breadcrumb
            handle={identity.handle}
            did={identity.did}
            pds={identity.pds}
            flush
            // No share chip here: the account card's copy button carries the
            // profile's universal link.
          />
        </AppearIn>
        {/* Above everything else, and only when there's something to say:
            with the host refusing reads, half the page below comes back empty
            and the visitor deserves the reason before the blanks. */}
        {identity.repoStatus && (
          <AppearIn rise delay={0.02}>
            <RepoStatusNotice identity={identity} />
          </AppearIn>
        )}
      </div>

      <div className="fx-main">
        {stacked && (
          <AppearIn delay={0.04}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {!sectionHidden(repoSections, 'relationship') && <RelationshipStrip target={identity} />}
              <AccountCard
                identity={identity}
                profileHidden={profileHidden}
                identityHidden={sectionHidden(repoSections, 'identity')}
              />
              <ProfileViewSwitch
                minimal={profileHidden}
                onToggle={() => update((p) => setSectionHidden(p, 'repo', 'profile', !profileHidden))}
              />
            </div>
          </AppearIn>
        )}
        {/* Tabbed collections / spaces / stats / identity / log / backlinks /
            graph — core content. The collections lead the page: the glance
            stats that used to sit above them are the Stats tab, and the
            permissioned data that used to sit below them is the Spaces tab. */}
        <AppearIn delay={0.16}>
          <TabbedView identity={identity} />
        </AppearIn>
      </div>
    </div>
  );
}

/**
 * The account card: the AppView profile (unless the visitor hid the rich
 * preview), its relationships once read (ExchangeCard), the repo's identity
 * rows, then its label and visibility checks. Shared by the repo page and
 * the account's sidebar (RailAccount).
 */
export function AccountCard({
  identity,
  profileHidden,
  identityHidden = false,
}: {
  identity: IdentityBundle;
  profileHidden: boolean;
  identityHidden?: boolean;
}) {
  return (
    <ProfileHeader
      identity={identity}
      showProfile={!profileHidden}
      // Universal link for the profile — anyone can paste this anywhere and
      // the WaypointPicker on aturi.to handles client selection.
      shareUrl={`/profile/${identity.handle || identity.did}`}
    >
      <ExchangeCard identity={identity} />
      {!identityHidden && <IdentityRow identity={identity} />}
      <AccountChecks identity={identity} />
    </ProfileHeader>
  );
}

/**
 * Subtle inline "Hide / Show profile" control beneath the account card, the
 * repo page's sibling of the record page's rich-preview switch. What it
 * hides is the Bluesky profile (avatar, name, bio, counts); the card keeps
 * the handle as its head and the identity rows under it. Persists the
 * choice via the preferences store (the `profile` repo section) so it
 * carries across pages and devices.
 */
export function ProfileViewSwitch({
  minimal,
  onToggle,
}: {
  minimal: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" onClick={onToggle} className="fx-textlink">
      {minimal ? <Eye size={13} aria-hidden /> : <EyeOff size={13} aria-hidden />}
      {minimal ? 'Show profile' : 'Hide profile'}
    </button>
  );
}

function IdentityRow({ identity }: { identity: IdentityBundle }) {
  const host = pdsHostname(identity.pds);
  return (
    <dl className="fx-dl">
      <dt>DID</dt>
      <dd>
        <code className="fx-mono fx-trunc" title={identity.did}>
          {identity.did}
        </code>
        <CopyButton value={identity.did} label="Copy did" compact variant="subtle" iconOnly />
      </dd>
      <dt>Handle</dt>
      <dd>
        {identity.handle ? (
          <>
            <code className="fx-mono fx-trunc" title={`@${identity.handle}`}>
              @{identity.handle}
            </code>
            <HandleCheckMark did={identity.did} handle={identity.handle} />
            <CopyButton
              value={identity.handle}
              label="Copy handle"
              compact
              variant="subtle"
              iconOnly
            />
          </>
        ) : (
          <span className="explore-muted">unknown</span>
        )}
      </dd>
      <dt>PDS</dt>
      <dd>
        <span className="fx-mono fx-trunc">
          <Link
            href={`/explore/pds/${encodeURIComponent(host)}`}
            prefetch={false}
            title={identity.pds}
          >
            {host}
          </Link>
        </span>
        <CopyButton value={identity.pds} label="Copy pds" compact variant="subtle" iconOnly />
      </dd>
    </dl>
  );
}

/**
 * The tabs a visitor sees: Stats goes when they hide it in Settings (the
 * `repoGlance` section, "Stats tab" there).
 */
export function useRepoTabs(): readonly RepoTab[] {
  const { prefs, loading } = usePreferences();
  const glanceHidden = sectionHidden(loading ? DEFAULT_REPO_SECTIONS : prefs.repoSections, 'repoGlance');
  return glanceHidden ? TABS.filter((t) => t.id !== 'glance') : TABS;
}

function TabbedView({ identity }: { identity: IdentityBundle }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabs = useRepoTabs();
  const { tab, view } = repoTabFor(searchParams.get('tab'), tabs);
  const openTool = TOOL_TABS.includes(tab) ? tab : null;
  const strip = openTool ? [...tabs, openTool] : tabs;
  // The open folder's sheet fades its new contents in as the tab rises, or
  // as its switch moves to the other view it holds.
  const panelRef = useRef<HTMLDivElement>(null);
  useFadeOnChange(panelRef, view);

  function viewHref(id: RepoViewId): string {
    const next = new URLSearchParams(searchParams.toString());
    // A linking record open beside the Backlinks list belongs to that tab.
    next.delete('peek');
    if (id === 'collections') next.delete('tab');
    else next.set('tab', id);
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }

  function openView(id: RepoViewId) {
    router.replace(viewHref(id), { scroll: false });
  }

  // The top of a view's sheet: the way back to the Checks overview from one
  // check, or the switch between a shared tab's views.
  const viewSwitch =
    tab.id === 'checks' ? (
      view !== 'checks' && <ChecksBack href={viewHref('checks')} />
    ) : (
      tab.views.length > 1 && <ViewSwitch tab={tab} view={view} onChange={openView} />
    );

  return (
    <section aria-label="Repository" className="fx-repo">
      <TabStrip
        tabs={strip}
        open={tab.id}
        onOpen={(t) => openView(t.views[0])}
        badge={(t) => <RepoTabBadge tab={t} did={identity.did} />}
        label="Repository views"
        idBase="repo"
        panelId="repo-tabpanel"
      >
        {(menu) => (
          <>
            <div
              ref={panelRef}
              role="tabpanel"
              id="repo-tabpanel"
              aria-labelledby={`repo-tab-${tab.id}`}
              className="fx-tabpanel"
            >
              <RepoViewPanel view={view} identity={identity} viewSwitch={viewSwitch} hrefFor={viewHref} />
              <ScrollHint page className="fx-scroll-more" />
            </div>
            {menu}
          </>
        )}
      </TabStrip>
    </section>
  );
}

/**
 * One view's contents, in its tab's sheet. `viewSwitch` is what goes at its
 * top (TabbedView): an embedded tool has a bar of its own there (ToolShell's
 * `heading`), where it starts the row before the link to the tool page;
 * anything else gets a row of its own above it.
 */
function RepoViewPanel({
  view,
  identity,
  viewSwitch,
  hrefFor,
}: {
  view: RepoViewId;
  identity: IdentityBundle;
  viewSwitch?: ReactNode;
  hrefFor: (view: RepoViewId) => string;
}) {
  const own = viewSwitch ? <div className="fx-view-switch-row">{viewSwitch}</div> : null;
  const heading = viewSwitch || undefined;
  switch (view) {
    case 'collections':
      return <CollectionsTab identity={identity} />;
    case 'blobs':
      return <BlobsTab identity={identity} />;
    case 'spaces':
      return <SpacesTab identity={identity} />;
    case 'glance':
      return <RepoStatsTab identity={identity} />;
    case 'checks':
      return <ChecksOverview identity={identity} hrefFor={hrefFor} />;
    case 'labels':
      return (
        <div className="fx-tabpanel-tool">
          <LabelChecker subject={identity.did} heading={heading} />
        </div>
      );
    case 'visibility':
      return (
        <div className="fx-tabpanel-tool">
          <ShadowbanChecker subject={identity.did} heading={heading} />
        </div>
      );
    case 'handle':
      return (
        <div className="fx-tabpanel-tool">
          <HandleDebugger subject={identity.handle ?? ''} heading={heading} />
        </div>
      );
    case 'relays':
      return (
        <div className="fx-tabpanel-tool">
          <RelayCheck subject={identity.pds ? pdsHostname(identity.pds) : ''} heading={heading} />
        </div>
      );
    case 'pds':
      return (
        <div className="fx-tabpanel-tool">
          <PdsVersionCheck subject={identity.pds ? pdsHostname(identity.pds) : ''} heading={heading} />
        </div>
      );
    case 'identity':
      return (
        <>
          {own}
          <IdentityTab identity={identity} />
        </>
      );
    case 'audit':
      return (
        <>
          {own}
          <AuditTab identity={identity} />
        </>
      );
    case 'backlinks':
      return <PeekableBacklinks target={identity.did} own={identity} />;
    case 'graph':
      return <GraphTab key={identity.did} identity={identity} />;
    case 'lists':
      return (
        <div className="fx-tabpanel-tool">
          <Memberships subject={identity.did} />
        </div>
      );
    case 'activity':
      return (
        <div className="fx-tabpanel-tool">
          <ActivityCalendar subject={identity.did} />
        </div>
      );
  }
}

/**
 * The way back from one check's view to the Checks tab's overview, at the
 * start of the embedded tool's bar, across from its link to the tool page.
 */
function ChecksBack({ href }: { href: string }) {
  return (
    <Link href={href} replace scroll={false} prefetch={false} className="fx-btn fx-btn-sm">
      <ChevronLeft size={13} aria-hidden />
      All checks
    </Link>
  );
}

/**
 * The switch at the top of a shared tab's sheet, between the views it
 * holds: the site's segmented control (tabs.css says when to use which).
 */
function ViewSwitch({
  tab,
  view,
  onChange,
}: {
  tab: RepoTab;
  view: RepoViewId;
  onChange: (id: RepoViewId) => void;
}) {
  return (
    <div role="group" aria-label={`${tab.label} views`} className="fn-segmented fx-view-switch">
      <SegmentThumb active={view} />
      {tab.views.map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === view}
          onClick={() => id !== view && onChange(id)}
          className="fn-segmented-option"
        >
          {VIEW_LABELS[id] ?? id}
        </button>
      ))}
    </div>
  );
}
