'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CloudOff,
  Compass,
  CornerUpRight,
  Info,
  Keyboard,
  LayoutPanelTop,
  Megaphone,
  SlidersHorizontal,
  User,
  type LucideIcon,
} from 'lucide-react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import { useFadeOnChange } from '@/components/useFadeOnChange';
import TabStrip from '@/components/TabStrip';
import AccountTab from './tabs/AccountTab';
import GeneralTab from './tabs/GeneralTab';
import KeyboardTab from './tabs/KeyboardTab';
import SectionsTab from './tabs/SectionsTab';
import WaypointsTab from './tabs/WaypointsTab';
import RedirectsTab from './tabs/RedirectsTab';
import ClientsTab from './tabs/ClientsTab';
import AboutTab from './tabs/AboutTab';

type TabId =
  | 'account'
  | 'general'
  | 'keyboard'
  | 'sections'
  | 'waypoints'
  | 'redirects'
  | 'clients'
  | 'about';

const TABS: { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'account', label: 'Account', icon: User },
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'keyboard', label: 'Keyboard', icon: Keyboard },
  { id: 'sections', label: 'Sections', icon: LayoutPanelTop },
  { id: 'waypoints', label: 'Waypoints', icon: Compass },
  { id: 'redirects', label: 'Redirects', icon: CornerUpRight },
  { id: 'clients', label: 'Clients', icon: Megaphone },
  { id: 'about', label: 'About', icon: Info },
];

const HASH_TO_TAB: Record<string, TabId> = {
  account: 'account',
  general: 'general',
  keyboard: 'keyboard',
  sections: 'sections',
  waypoints: 'waypoints',
  redirects: 'redirects',
  clients: 'clients',
  // Custom waypoints were a tab of their own; now the Waypoints tab's last
  // card, which the link scrolls to (HASH_TO_CARD).
  custom: 'waypoints',
  about: 'about',
};

/** Links to a card within a tab: the card's element id. */
const HASH_TO_CARD: Record<string, string> = {
  custom: 'custom-waypoints',
};

/**
 * Where the tabs move to the bottom of the screen, onto the phone toolbar.
 * Paired with the `max-width: 639px` block in account.css.
 */
const BOTTOM_TABS_QUERY = '(max-width: 639px)';

function currentHash(): string {
  if (typeof window === 'undefined') return '';
  return window.location.hash.replace(/^#/, '').toLowerCase();
}

function tabFromHash(): TabId | null {
  return HASH_TO_TAB[currentHash()] ?? null;
}

/**
 * Tabbed settings shell mirroring the extension's options UI.
 * Hash-based deep-linking lets us link straight to a tab (e.g.
 * /account#waypoints) from elsewhere in the app. Anonymous users land
 * on the General tab by default; the Account tab still works for them
 * but presents the sign-in flow rather than identity info.
 */
export default function SettingsShell() {
  const { did } = useAtprotoSession();
  const [tab, setTab] = useState<TabId>(
    () => tabFromHash() ?? (did ? 'account' : 'general'),
  );
  // A link to a card (#custom) scrolls to it once its tab is drawn.
  const [card, setCard] = useState<{ id: string } | null>(() => {
    const id = HASH_TO_CARD[currentHash()];
    return id ? { id } : null;
  });

  useEffect(() => {
    function onHashChange() {
      const next = tabFromHash();
      if (next) setTab(next);
      const id = HASH_TO_CARD[currentHash()];
      if (id) setCard({ id });
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!card) return;
    document.getElementById(card.id)?.scrollIntoView({ block: 'start' });
  }, [card, tab]);

  function pick(id: TabId) {
    setTab(id);
    setCard(null);
    if (typeof window !== 'undefined') {
      // Update hash without scrolling — `replaceState` keeps the URL clean
      // and skips adding a history entry per tab click.
      const url = new URL(window.location.href);
      url.hash = id;
      window.history.replaceState(null, '', url.toString());
      // On a phone the tabs sit at the bottom of the screen and can be used
      // from anywhere down a long tab. Open the new one at its start, as a
      // tab bar does, rather than partway down its content.
      if (window.matchMedia(BOTTOM_TABS_QUERY).matches) window.scrollTo(0, 0);
    }
  }

  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  const panelRef = useRef<HTMLDivElement>(null);
  useFadeOnChange(panelRef, tab);

  return (
    <div className="settings-shell">
      <header className="settings-header">
        {/* The site's folder tabs (tabs.css): on phones a row hanging from
            the page onto the bottom toolbar, on tablets a row on a baseline,
            and from 821px a column of side tabs against the content's spine
            (account.css). In a row, the tabs that don't fit wait behind More
            (TabStrip), whose menu is placed against this header: under More
            on a tablet, above it on a phone's bottom bar. */}
        <TabStrip
          tabs={TABS}
          open={tab}
          onOpen={(t) => pick(t.id)}
          label="Settings sections"
          idBase="settings"
          panelId="settings-panel"
          className="settings-nav"
        >
          {(menu) => menu}
        </TabStrip>
      </header>

      {/* The tab panel, not a second <main>: the layout already provides
          the page's main landmark, and this one sat nested inside it. */}
      <div
        ref={panelRef}
        id="settings-panel"
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        className="settings-content"
      >
        <div className="settings-page-head">
          <h1 className="settings-page-title">{current.label}</h1>
        </div>
        {/* Not on the Account tab: there the sign-in card is the page, and
            the note's link would only re-select the tab it is on. Not on
            Clients either: nothing there is saved in the browser, so the
            note would be wrong, and the tab asks for sign-in itself. */}
        {!did && tab !== 'account' && tab !== 'clients' && (
          <LocalModeBanner onSignIn={() => pick('account')} />
        )}
        {tab === 'account' && <AccountTab />}
        {tab === 'general' && <GeneralTab />}
        {tab === 'keyboard' && <KeyboardTab />}
        {tab === 'sections' && <SectionsTab />}
        {tab === 'waypoints' && <WaypointsTab />}
        {tab === 'redirects' && <RedirectsTab />}
        {tab === 'clients' && <ClientsTab onSignIn={() => pick('account')} />}
        {tab === 'about' && <AboutTab />}
      </div>
    </div>
  );
}

/**
 * Inline banner at the top of the settings shell for anonymous users.
 * Makes it clear that changes are saved locally only, and points at the
 * Account tab as the place to upgrade to PDS sync.
 */
function LocalModeBanner({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="settings-local-banner">
      <CloudOff size={15} aria-hidden className="settings-local-banner-icon" />
      <span className="settings-local-banner-text">
        Settings are saved in this browser only.{' '}
        <button type="button" onClick={onSignIn} className="settings-local-banner-link">
          Sign in
        </button>{' '}
        to sync them.
      </span>
    </div>
  );
}
