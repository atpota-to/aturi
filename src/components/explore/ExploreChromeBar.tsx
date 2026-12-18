'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  Check,
  ChevronUp,
  FilePenLine,
  Link2,
  ListTree,
  Pause,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { getReduceMotionSnapshot } from '@/lib/a11y';
import SiteMenuButton, { useSiteMenuOpen } from '@/components/SiteMenuButton';
import SiteNavButtons from '@/components/SiteNavButtons';
import { useCondenseOnScroll } from '@/components/useCondenseOnScroll';
import {
  useChromeBar,
  type ChromeBarAction,
  type ChromeBarPanel,
  type ChromeBarTransport,
} from './ChromeBarContext';
import { useEditBar, type EditBarSnapshot } from './EditBarContext';
import { FieldForm, JumpField, isJumpQuery, readClipboard, useJump } from './ChromeField';
import { usePhoneSearchOwner } from './PhoneSearchSheet';
import { useIsNarrow, useMediaQuery } from './useIsNarrow';
import { CHROME_OCCLUSION_PX, NAV_OCCLUSION_PX } from './useOffscreen';
import DeleteProgressBar from './DeleteProgressBar';

/**
 * Routes under /explore that are entry points rather than explorer views:
 * the section landings, whose whole job is one big search box and some
 * recommendations. There's nothing on them to filter, nothing to copy a
 * deep link to, and their own search is the first thing you see — a second
 * one floating over the bottom of the page is noise. Everything below these
 * (a repo, a collection, a record, a lexicon, a namespace, a PDS) is
 * somewhere you've navigated *to*, and gets the bar.
 */
const LANDING_PATHS = new Set(['/explore', '/explore/lexicons', '/explore/spaces']);

/** True on the landing routes above. Tolerates a trailing slash. */
function isLandingPath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return LANDING_PATHS.has(normalized);
}

/**
 * Space routes, `/explore/{authority}/space[/...]`, which opt out for a
 * different reason than the landings: their addresses are the private part.
 * The bar's copy-link button and its jump search both put the current path in
 * reach of a stray click or a screenshot, and a space address names who is in
 * which space. Every level here already carries its own share affordance where
 * one makes sense.
 *
 * `space` is matched as a whole segment, the same discriminator the address
 * grammar uses: a public collection NSID always carries dots, so a repo with a
 * `space.example.thing` collection is not this.
 */
function isSpacePath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'explore' && parts[2] === 'space';
}

/**
 * How many bars are currently mounted. Normally one, but <PageTransition>'s
 * AnimatePresence keeps the outgoing route alive through the crossfade, so
 * during a navigation there are two — and React runs the departing one's
 * cleanup *after* the arriving one's effect. Counting them is what keeps
 * that cleanup from stripping the footer's height reservation off a page
 * that still has a bar, which would drop the footer under it until the next
 * reload.
 */
let mountedBars = 0;

/**
 * Thin bar pinned to the bottom of the viewport on every explorer route, so
 * the two things you always want are one reach away instead of a scroll away:
 *
 *   - Left: the find action for wherever you are. Routes publish it through
 *     <ChromeBarProvider> — "Filter lexicons…" on a repo, "Search records…"
 *     in a collection, "Search repos…" on a PDS — and it stays in lockstep
 *     with the in-page control when there is one. Routes with nothing to
 *     filter (a single record, a lexicon page) fall back to the global jump
 *     search, which resolves a handle / DID / at:// URI / URL the same way
 *     the header's search does.
 *   - Middle: whatever the page can do to itself — the "Edit" affordance, and
 *     on a collection the whole bulk-selection toolbar (select, deselect,
 *     delete, and the confirm / in-flight steps that follow). These appear
 *     only while the in-page originals are off screen, so the same button is
 *     never on screen twice.
 *   - Right: copy the link to the page you're on. Not on a phone, where Back
 *     and Home take its room and the browser's share sheet does its job.
 *
 * A phone can't fit a toolbar and a search field on one line, so there the
 * selection controls expand upward out of the bar as a panel — the mirror of
 * the nav's menu expanding downward out of the header.
 *
 * On a phone the header's bar steps aside entirely and this is the only
 * toolbar on the screen, so it also carries Back, Home and the site menu
 * button at its right end (the same toolbar <Header> draws on every other
 * page). Scrolling down
 * a page slims it to just the field; scrolling back up brings the rest back
 * (useCondenseOnScroll).
 *
 * The bar reserves its own height as bottom padding on the site footer
 * (`.fn-footer`, under `body.has-explore-chrome` in globals.css), so it
 * never covers the end of a list or the footer's own links. The panel is deliberately left out of that
 * measurement: like the nav's, it floats over the page rather than pushing
 * it around.
 *
 * A page that plays a live stream (the stream monitor) can publish a
 * transport and a panel. On a phone the bar then becomes that page's
 * toolbar: Pause and Stop where Back and Home were, the page's filter, a
 * button for its filter sheet, and the menu, which takes Back and Home in
 * (Header.tsx, `.fn-menu-back`). `phoneOnly` is for such a page, whose own
 * toolbar holds all of it above phone width: there the bar isn't drawn.
 */
export default function ExploreChromeBar({ phoneOnly = false }: { phoneOnly?: boolean } = {}) {
  const { field, action, transport: publishedTransport, panel: publishedPanel } = useChromeBar();
  const { bar } = useEditBar();
  const narrow = useIsNarrow();
  const pathname = usePathname();
  const [panelOpen, setPanelOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);

  // The layout wraps every /explore route, so the landing pages opt out from
  // here rather than by not rendering the bar.
  const hidden = isLandingPath(pathname) || isSpacePath(pathname);

  // Reserve the bar's real height at the bottom of the document — measured,
  // not assumed, since the row wraps to two lines on narrow screens. The CSS
  // fallback covers first paint (and any browser without ResizeObserver).
  // Keyed on `hidden` so the reservation follows the bar on and off the
  // landing routes.
  useEffect(() => {
    const node = barRef.current;
    if (!node) return undefined;
    const root = document.documentElement;
    mountedBars += 1;
    document.body.classList.add('has-explore-chrome');
    const apply = () => {
      // The slim scrolling state is a lull, not a new size: reserving it
      // would shrink the page under a reader mid-scroll, and the bar is
      // always full again by the time they reach the end of the page.
      if (node.dataset.condensed !== undefined) return;
      root.style.setProperty('--explore-chrome-h', `${node.offsetHeight}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => {
      observer.disconnect();
      mountedBars -= 1;
      // Hand the space back only when the last bar goes.
      if (mountedBars === 0) {
        document.body.classList.remove('has-explore-chrome');
        root.style.removeProperty('--explore-chrome-h');
      }
    };
  }, [hidden]);

  // Where the selection controls live: inline on a roomy viewport, in the
  // expanding panel on a phone.
  const inPanel = narrow && !!bar;

  // Nothing left to show (selection mode ended, or the viewport grew and the
  // controls went back inline) — don't leave an empty panel hanging open.
  useEffect(() => {
    if (!inPanel) setPanelOpen(false);
  }, [inPanel]);

  // A confirm prompt or a running delete must never sit behind a closed
  // toggle, so the panel opens itself for them.
  const midStep = !!bar && (bar.confirming || bar.deleting);
  useEffect(() => {
    if (inPanel && midStep) setPanelOpen(true);
  }, [inPanel, midStep]);

  // Click-outside and Escape dismiss the panel, matching the nav's menu.
  // Mid-step it stays put: Cancel and Stop are the ways out of those, and
  // losing the prompt to a stray tap would be worse than a sticky panel.
  useEffect(() => {
    if (!panelOpen || midStep) return undefined;
    const onPointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setPanelOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanelOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [panelOpen, midStep]);

  // On a roomy viewport a confirm prompt or an in-flight delete owns the
  // whole row: it's a moment that needs the words, and searching mid-delete
  // isn't a thing anyone does.
  const takeover = !narrow && midStep;

  // A route field the page also shows in place is the bar's only on a phone,
  // where the in-page copy steps aside (explorer.css, `max-width: 640px`).
  // Wider, the bar keeps its jump search so the filter isn't shown twice.
  const phone = useMediaQuery('(max-width: 640px)');
  const routeField = field && (!field.inPage || phone) ? field : null;
  // Phone only, like an in-page field: wider, the page draws its own.
  const transport = phone ? publishedTransport : null;
  const panel = phone ? publishedPanel : null;

  // With nothing of the route's own to carry, the bar is a jump search and a
  // copy-link button. Wide enough for the header's own "go to" field, that is
  // a second copy of it floating over the page (the header covers the
  // search; the page carries its own share control), so CSS drops it at that
  // width (explorer.css, `[data-redundant]`). Done in CSS rather than here
  // because the media query has no answer during SSR, and gating on it in JS
  // would paint the bar on every desktop load and then pull it away.
  const redundant = !takeover && !routeField && !bar && !action;

  // Slims while the reader scrolls down a page on a phone, unless the bar is
  // in use: a field being typed in, the search sheet, the site menu or the
  // selection panel open, or selection mode on at all, since its controls are
  // what the bar is holding in reach.
  const toolbarPhone = useMediaQuery('(max-width: 639px)');
  const menuOpen = useSiteMenuOpen();
  const searching = usePhoneSearchOwner() !== null;
  const [focused, setFocused] = useState(false);
  // A page with a transport scrolls inside itself, not the window, and its
  // controls are the reason the bar is there.
  const condensed = useCondenseOnScroll(
    toolbarPhone && !hidden && !menuOpen && !searching && !focused && !bar && !panelOpen && !transport,
  );

  // On a two-column explorer page, centre the card on the content column
  // rather than the viewport, so it doesn't run over the sidebar or the
  // record's aside. Measured, since the columns are grid tracks whose
  // position depends on the page; re-measured whenever the page's DOM or
  // the viewport changes (the column mounts after the data loads).
  useEffect(() => {
    const node = barRef.current;
    if (!node || hidden) return undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // The page's own column where it has one (a repo's, a record's main
      // column beside its aside), else the column beside the sidebar.
      const column =
        document.querySelector<HTMLElement>('.fx-main, .fn-rec-main') ??
        document.querySelector<HTMLElement>('.fx-frame-main');
      const rect = column?.getBoundingClientRect();
      // Only when the column is narrower than the page, i.e. there's a
      // sidebar beside it; a stacked layout keeps the default centring.
      if (!rect || rect.width === 0 || rect.width > window.innerWidth * 0.8) {
        delete node.dataset.column;
        node.style.removeProperty('--explore-chrome-cx');
        node.style.removeProperty('--explore-chrome-cw');
        return;
      }
      node.dataset.column = '';
      node.style.setProperty('--explore-chrome-cx', `${rect.left + rect.width / 2}px`);
      node.style.setProperty('--explore-chrome-cw', `${rect.width}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      mutations.disconnect();
      window.removeEventListener('resize', schedule);
      delete node.dataset.column;
      node.style.removeProperty('--explore-chrome-cx');
      node.style.removeProperty('--explore-chrome-cw');
    };
  }, [hidden, pathname]);

  // Below every hook above, which all have to run either way.
  if (hidden) return null;

  return (
    // Structured to mirror the compact header: a container-narrow shell, a
    // relative anchor for the panel, and the card itself — so the two ends of
    // the screen are the same object, one stuck to the top and one to the
    // bottom.
    <div
      ref={barRef}
      className="explore-chrome-bar"
      data-redundant={redundant || undefined}
      data-condensed={condensed || undefined}
      data-phone-only={phoneOnly || undefined}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div className="container-narrow explore-chrome-shell">
        <div className="explore-chrome-anchor">
          {inPanel && bar && <ChromePanel open={panelOpen} bar={bar} />}
          <div className="explore-chrome-card">
            <div className="explore-chrome-inner">
              {takeover && bar ? (
                <DeleteSteps bar={bar} />
              ) : (
                <>
                  {transport && <TransportButtons transport={transport} />}
                  {routeField ? <RouteField key="route" /> : <JumpField key="jump" />}
                  {panel && <PagePanelButton panel={panel} />}
                  {bar && !inPanel && <SelectionControls bar={bar} />}
                  {inPanel && bar && (
                    <PanelToggle
                      open={panelOpen}
                      bar={bar}
                      onClick={() => setPanelOpen((v) => !v)}
                    />
                  )}
                  {action && <ActionButton action={action} />}
                  {!transport && <CopyLinkButton />}
                  {/* Phone only (chrome.css); wider, the header has its own.
                      A transport takes Back and Home's place, and they
                      move into the menu. */}
                  {!transport && <SiteNavButtons />}
                  <SiteMenuButton />
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Pause (or Play) and Stop, joined into one control at the start of the bar,
 * where Back and Home sit on other pages. The first button is the one a
 * thumb wants most and shows what it will do: Pause while live, Play while
 * paused or stopped. Stop shows as pressed while stopped, and pressing it
 * again plays.
 */
function TransportButtons({ transport }: { transport: ChromeBarTransport }) {
  const { state, connecting } = transport;
  const live = state === 'live';
  const label = live ? 'Pause' : state === 'paused' ? 'Resume' : 'Play';
  const stopped = state === 'stopped';
  return (
    <div className="explore-chrome-transport" role="group" aria-label="Stream">
      <button
        type="button"
        onClick={live ? transport.onPause : transport.onPlay}
        aria-label={label}
        title={label}
        className="explore-chrome-button explore-chrome-play"
        data-state={state}
        data-connecting={connecting || undefined}
      >
        {live ? (
          <Pause size={16} fill="currentColor" aria-hidden />
        ) : (
          <Play size={16} fill="currentColor" aria-hidden />
        )}
      </button>
      <button
        type="button"
        onClick={stopped ? transport.onPlay : transport.onStop}
        aria-pressed={stopped}
        aria-label="Stop"
        title={stopped ? 'Stopped: press to play' : 'Stop'}
        className="explore-chrome-button explore-chrome-stop"
      >
        <Square size={13} fill="currentColor" aria-hidden />
      </button>
    </div>
  );
}

/**
 * The button for the page's own panel (the stream monitor's filters), with
 * a count of what's set in it, so a narrowed view reads as narrowed while
 * the panel is shut.
 */
function PagePanelButton({ panel }: { panel: ChromeBarPanel }) {
  const name = panel.count > 0 ? `${panel.label}, ${panel.count} set` : panel.label;
  return (
    <button
      type="button"
      onClick={panel.onToggle}
      aria-expanded={panel.open}
      aria-controls={panel.controls}
      aria-label={name}
      title={panel.label}
      className="explore-chrome-button explore-chrome-page-panel"
      data-open={panel.open || undefined}
    >
      {panel.icon === 'tree' ? (
        <ListTree size={17} aria-hidden />
      ) : (
        <SlidersHorizontal size={17} aria-hidden />
      )}
      {panel.count > 0 && (
        <span className="explore-chrome-badge" aria-hidden>
          {panel.count}
        </span>
      )}
    </button>
  );
}

/**
 * The phone-width entry point to the selection controls. Carries the count on
 * its face so leaving the panel closed doesn't mean losing track of what's
 * selected.
 */
function PanelToggle({
  open,
  bar,
  onClick,
}: {
  open: boolean;
  bar: EditBarSnapshot;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={`${open ? 'Hide' : 'Show'} selection controls, ${bar.selectedCount} selected`}
      title="Selection controls"
      className="explore-chrome-button explore-chrome-toggle"
      data-open={open || undefined}
    >
      <ChevronUp size={13} aria-hidden />
      <span aria-hidden>{bar.selectedCount}</span>
    </button>
  );
}

/**
 * The selection controls, expanding up out of the bar the way the nav's menu
 * expands down out of the header. One row where it can be: the safe controls
 * share the width, and delete is deliberately the smallest target of the four
 * and set apart from them — it's the one control here a thumb should have to
 * mean. `inert` while closed so the collapsed rows stay out of the tab order
 * and the a11y tree.
 */
function ChromePanel({ open, bar }: { open: boolean; bar: EditBarSnapshot }) {
  const selectAllDisabled = bar.totalCount === 0 || bar.allSelected;
  const nothingSelected = bar.selectedCount === 0;
  const plural = bar.selectedCount === 1 ? '' : 's';

  return (
    <div className="explore-chrome-panel" data-open={open || undefined} inert={!open}>
      {bar.deleting && bar.progress ? (
        <>
          <span className="explore-chrome-prompt">
            {bar.waitingSec != null
              ? `Rate limited, resuming in ${bar.waitingSec}s`
              : 'Deleting…'}
          </span>
          <div className="explore-chrome-panel-split">
            <DeleteProgressBar done={bar.progress.done} total={bar.progress.total} compact />
            <button
              type="button"
              onClick={bar.onStop}
              className="explore-chrome-panel-row explore-chrome-panel-row-fit"
            >
              Stop
            </button>
          </div>
        </>
      ) : bar.confirming ? (
        <>
          <span className="explore-chrome-prompt">
            Delete {bar.selectedCount} record{plural}? This can&rsquo;t be undone.
          </span>
          <div className="explore-chrome-panel-split">
            {/* Backing out takes the width; going through with it hugs its
                own label. Same principle as the delete chip below. */}
            <button
              type="button"
              onClick={bar.onCancelDelete}
              className="explore-chrome-panel-row"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={bar.onConfirmDelete}
              className="explore-chrome-panel-row explore-chrome-panel-row-fit explore-chrome-danger-solid"
            >
              Confirm delete
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="explore-chrome-panel-split">
            {/* Short labels so three fit across; the counts they'd otherwise
                carry are on the toggle and the delete row. */}
            <button
              type="button"
              onClick={bar.onSelectAll}
              disabled={selectAllDisabled}
              title={`Select all ${bar.totalCount} shown`}
              aria-label={`Select all ${bar.totalCount} shown`}
              className="explore-chrome-panel-row"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={bar.onDeselectAll}
              disabled={nothingSelected}
              title="Clear the selection"
              aria-label="Deselect all"
              className="explore-chrome-panel-row"
            >
              Deselect
            </button>
            <button
              type="button"
              onClick={bar.onDone}
              title="Leave selection mode"
              className="explore-chrome-panel-row"
            >
              <X size={13} aria-hidden />
              Done
            </button>
            {/* The smallest thing in the panel, held off from the rest. Its
                words live in the accessible name — the icon and the colour
                carry it on screen, and the confirm step spells it out before
                anything happens. */}
            <button
              type="button"
              onClick={bar.onRequestDelete}
              disabled={nothingSelected}
              title={
                nothingSelected
                  ? 'Delete selected records'
                  : `Delete ${bar.selectedCount} selected record${plural}`
              }
              aria-label={
                nothingSelected
                  ? 'Delete selected records'
                  : `Delete ${bar.selectedCount} selected record${plural}`
              }
              className="explore-chrome-panel-row explore-chrome-panel-row-tight explore-chrome-danger"
            >
              <Trash2 size={13} aria-hidden />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Distance from the nav to leave above the list once it's been scrolled to,
 * so its first row doesn't sit flush against the nav's lower edge.
 */
const REVEAL_GAP_PX = 12;

/**
 * A scroll that's already running has a moment before the page catches up
 * with it. Ignore reveals inside that window rather than restarting the
 * animation on every keystroke.
 */
const REVEAL_COOLDOWN_MS = 500;

/**
 * How long a reveal keeps its grip on the page. One scrollTo is not enough:
 * the keystroke that triggered it also re-renders the list, and a repo page
 * is often still streaming in its profile card and its stats — anything that
 * changes height above the list moves the place we were aiming for, and the
 * browser re-anchoring to the shift can throw the page back where it
 * started. So the reveal keeps checking until the page comes to rest on
 * target, and gives up after this long rather than hanging on to a page that
 * won't settle.
 */
const REVEAL_SETTLE_MS = 1200;

/** Off-by-this-much from the target is close enough to stop correcting. */
const REVEAL_TOLERANCE_PX = 4;

/**
 * How far you're allowed to have read into the list — a few rows — before the
 * next keystroke counts as typing blind and pulls you back to the top of it.
 * Without this the reveal fights you: it lands the list's first row just
 * under the nav, so scrolling a single row further and typing again would
 * snap you straight back.
 */
const REVEAL_SLACK_PX = 160;

/**
 * Where the sticky nav ends, measured rather than assumed: the condensed
 * breadcrumb hangs a row below it once it drops in, and a list scrolled to
 * the constant alone would have its first line clipped. The strip overlays
 * the page outside the header's box, so it is measured on its own. Falls
 * back to the constant on a route without that nav.
 */
function navBottom(): number {
  const bottoms = ['.compact-header', '.fn-sticky-crumbs-wrap'].map((selector) => {
    const node = document.querySelector(selector);
    return node ? node.getBoundingClientRect().bottom : 0;
  });
  return Math.max(NAV_OCCLUSION_PX, Math.round(Math.max(...bottoms)));
}

/**
 * Scrolls `el` to just under the nav and holds it there while the page
 * settles, returning a function that lets go early.
 *
 * The holding is the point. Between the scroll starting and the page coming
 * to rest, the list re-renders under the new filter and any still-loading
 * block above it can arrive — so the target moves, and a single scroll lands
 * short or, when the browser re-anchors to the shift, snaps back where it
 * came from. Each frame the page is at rest, we re-measure and correct;
 * once it's at rest on target, we're done. A wheel, a touch, or a click is
 * the visitor taking the page back, and ends it immediately.
 */
function holdInView(el: HTMLElement): () => void {
  const behavior = getReduceMotionSnapshot() ? 'auto' : 'smooth';
  const deadline = Date.now() + REVEAL_SETTLE_MS;
  let frame = 0;
  let lastY = NaN;
  let atRest = 0;

  const release = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('wheel', release);
    window.removeEventListener('touchstart', release);
    window.removeEventListener('pointerdown', release);
  };

  const correct = () => {
    const off = el.getBoundingClientRect().top - navBottom() - REVEAL_GAP_PX;
    if (Math.abs(off) <= REVEAL_TOLERANCE_PX) return true;
    window.scrollTo({ top: Math.max(0, window.scrollY + off), behavior });
    return false;
  };

  const step = () => {
    // Only judge the position while the page is still: mid-animation it is
    // meant to be off target, and correcting then would restart the scroll
    // every frame and never arrive.
    const y = window.scrollY;
    atRest = y === lastY ? atRest + 1 : 0;
    lastY = y;
    if (atRest >= 2) {
      if (correct()) return release();
      atRest = 0;
    }
    if (Date.now() > deadline) return release();
    frame = requestAnimationFrame(step);
  };

  window.addEventListener('wheel', release, { passive: true });
  window.addEventListener('touchstart', release, { passive: true });
  window.addEventListener('pointerdown', release);
  correct();
  frame = requestAnimationFrame(step);
  return release;
}

/**
 * Brings the list a bar field narrows into view. Typing in a bar pinned to
 * the bottom of the screen otherwise means filtering results you can't see:
 * you'd be somewhere down a long collection, or at the foot of a repo's
 * lexicons, watching nothing change.
 *
 * Only moves when the start of the list is outside the band between the nav
 * and the bar — the same band <useOffscreen> calls "on screen", opened up at
 * the top by the slack above. So the first keystroke pulls the list under the
 * nav (up or down, whichever way you've drifted) and the rest of the query
 * leaves the page where you put it.
 */
function useRevealResults(resultsId: string | undefined) {
  const lastRevealRef = useRef(0);
  const releaseRef = useRef<(() => void) | null>(null);

  // A reveal outlives the keystroke that started it, so a bar that goes away
  // mid-flight — a route change, a tab switch — takes its listeners with it.
  useEffect(() => () => releaseRef.current?.(), []);

  return useCallback(() => {
    if (!resultsId) return;
    const el = document.getElementById(resultsId);
    if (!el) return;

    const now = Date.now();
    if (now - lastRevealRef.current < REVEAL_COOLDOWN_MS) return;

    const { top } = el.getBoundingClientRect();
    const floor = navBottom();
    const ceiling = window.innerHeight - CHROME_OCCLUSION_PX;
    if (top >= floor - REVEAL_SLACK_PX && top <= ceiling) return;

    lastRevealRef.current = now;
    releaseRef.current?.();
    releaseRef.current = holdInView(el);
  }, [resultsId]);
}

/**
 * The route's own filter/search, driven straight from the published snapshot
 * so typing here and typing in the in-page control are the same edit. It
 * stands in for the jump search, so a link or at:// URI still goes on Enter
 * or Paste and go (isJumpQuery) rather than only narrowing the list to
 * nothing.
 */
function RouteField() {
  const { field } = useChromeBar();
  const inputRef = useRef<HTMLInputElement>(null);
  const revealResults = useRevealResults(field?.resultsId);
  const jump = useJump();
  if (!field) return null;

  // The filter belongs to the page, which a jump to where you already are
  // (or a query string away) leaves mounted, so it's emptied on the way out
  // rather than left narrowing the next page by this link.
  const go = (text: string) => jump(text, () => field.onChange(''));

  return (
    <FieldForm
      inputRef={inputRef}
      label={field.label}
      placeholder={field.placeholder}
      value={field.value}
      status={field.status}
      onChange={(next) => {
        field.onChange(next);
        revealResults();
      }}
      onSubmit={() => {
        if (isJumpQuery(field.value)) void go(field.value.trim());
        else field.onSubmit?.();
      }}
      onClear={() => {
        field.onChange('');
        inputRef.current?.focus();
      }}
      // As in the jump search, a pasted link goes where it points. Anything
      // else is something to filter by, and stays in the field to do that.
      // A link stays there too if it named nowhere, to be seen and edited.
      onPasteAndGo={async () => {
        const text = await readClipboard();
        if (!text) return;
        field.onChange(text);
        if (isJumpQuery(text)) await go(text);
        else revealResults();
      }}
    />
  );
}

/**
 * A page-level affordance the route asked us to keep in reach — the "Edit"
 * button on a collection or a record, published while its in-page twin is
 * scrolled away.
 */
function ActionButton({ action }: { action: ChromeBarAction }) {
  return (
    <button
      type="button"
      onClick={action.onClick}
      title={action.title || action.label}
      aria-label={action.title || action.label}
      className="explore-chrome-button"
    >
      <FilePenLine size={13} aria-hidden />
      <span className="explore-chrome-button-label">{action.label}</span>
    </button>
  );
}

/**
 * The bulk-selection toolbar, condensed: what's selected, how to select more
 * or less of it, and the way out. Drives the same handlers as the in-page
 * bar — this is a second set of buttons on one piece of state, not a second
 * selection.
 */
function SelectionControls({ bar }: { bar: EditBarSnapshot }) {
  const selectAllDisabled = bar.totalCount === 0 || bar.allSelected;
  const nothingSelected = bar.selectedCount === 0;
  const countLabel = `${bar.selectedCount} selected`;

  return (
    <>
      <button
        type="button"
        onClick={bar.onSelectAll}
        disabled={selectAllDisabled}
        title={bar.totalCount ? `Select all ${bar.totalCount} shown` : 'Select all shown'}
        className="explore-chrome-button"
      >
        Select
      </button>
      <button
        type="button"
        onClick={bar.onDeselectAll}
        disabled={nothingSelected}
        title="Clear the selection"
        className="explore-chrome-button"
      >
        Deselect
      </button>
      {/* The count is the one thing here that isn't recoverable from the
          buttons, so it survives longest before the narrow-screen rules
          start hiding labels. */}
      <span className="explore-chrome-count" aria-live="polite" aria-atomic>
        {countLabel}
      </span>
      <button
        type="button"
        onClick={bar.onRequestDelete}
        disabled={nothingSelected}
        title={
          bar.selectedCount
            ? `Delete ${bar.selectedCount} selected record${bar.selectedCount === 1 ? '' : 's'}`
            : 'Delete selected records'
        }
        aria-label={
          bar.selectedCount
            ? `Delete ${bar.selectedCount} selected record${bar.selectedCount === 1 ? '' : 's'}`
            : 'Delete selected records'
        }
        className="explore-chrome-button explore-chrome-danger"
      >
        <Trash2 size={13} aria-hidden />
      </button>
      <button
        type="button"
        onClick={bar.onDone}
        title="Leave selection mode"
        className="explore-chrome-button"
      >
        <X size={13} aria-hidden />
        <span className="explore-chrome-button-label">Done</span>
      </button>
    </>
  );
}

/**
 * The two steps that follow a delete request — confirm, then the run itself
 * with its progress and a way to stop. Both take the full row.
 */
function DeleteSteps({ bar }: { bar: EditBarSnapshot }) {
  if (bar.deleting && bar.progress) {
    return (
      <>
        <span className="explore-chrome-prompt">
          {bar.waitingSec != null
            ? `Rate limited, resuming in ${bar.waitingSec}s`
            : 'Deleting…'}
        </span>
        <DeleteProgressBar done={bar.progress.done} total={bar.progress.total} compact />
        <button type="button" onClick={bar.onStop} className="explore-chrome-button">
          Stop
        </button>
      </>
    );
  }

  return (
    <>
      <span className="explore-chrome-prompt">
        Delete {bar.selectedCount} record{bar.selectedCount === 1 ? '' : 's'}? This
        can&rsquo;t be undone.
      </span>
      <button
        type="button"
        onClick={bar.onConfirmDelete}
        className="explore-chrome-button explore-chrome-danger-solid"
      >
        Confirm delete
      </button>
      <button type="button" onClick={bar.onCancelDelete} className="explore-chrome-button">
        Cancel
      </button>
    </>
  );
}

/** Copies the URL of the page you're looking at, query string and all. */
function CopyLinkButton() {
  const pathname = usePathname();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  // Drop a stale "Copied" the moment you navigate somewhere else, so the
  // confirmation never reads as applying to the new page.
  useEffect(() => {
    setCopied(false);
  }, [pathname]);

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const onClick = useCallback(async () => {
    const href = window.location.href;
    try {
      await navigator.clipboard.writeText(href);
    } catch {
      // Restricted clipboard contexts (older Safari, insecure origins) still
      // support the legacy selection-based copy.
      const ta = document.createElement('textarea');
      ta.value = href;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
  }, []);

  return (
    <button
      type="button"
      onClick={onClick}
      title={copied ? 'Copied!' : 'Copy link to this page'}
      aria-label={copied ? 'Page link copied' : 'Copy link to this page'}
      className="explore-chrome-button explore-chrome-copy"
      data-copied={copied || undefined}
    >
      {copied ? <Check size={13} aria-hidden /> : <Link2 size={13} aria-hidden />}
      <span className="explore-chrome-button-label">{copied ? 'Copied' : 'Copy link'}</span>
    </button>
  );
}
