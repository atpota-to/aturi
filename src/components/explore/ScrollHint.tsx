'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A chevron at the foot of an explorer pane while more of it is out of view
 * below, standing on a fade into the pane's surface. Clicked, it scrolls on
 * by most of a screen; it fades out once the end is in view.
 *
 * It began as the sidebar's (`.fx-rail`). Beside the page the sidebar
 * scrolls on its own, inside a card whose rounded foot reads as the end of
 * it, so a collections tree or a list of tools cut off at that edge looked
 * like all there was. The same is true of the other panes the explorer
 * draws as cards:
 *
 *   - the record open beside a collection's list (`.fx-wb-insp-body`),
 *     which scrolls on its own like the sidebar does;
 *   - the cards that run on with the page (a collection's records, the repo
 *     page's tabs), whose foot is below the window with nothing to say so
 *     but a scrollbar at the window's edge. `page` watches those: more is
 *     below while the card's foot is.
 *
 * The panes hide their scrollbars (explorer.css): the fade and the chevron
 * say there is more, in the site's own drawing rather than the browser's.
 *
 * It goes in as the pane's last child and takes the pane as its parent, so
 * a pane adds it with no wiring. Where a pane has no scroll of its own
 * (stacked under the page, or flowing beside a short one: useRailFlow)
 * explorer.css keeps it out of the layout. `className` picks the drawing:
 * the sidebar's (`fx-rail-more`, tuned to the rail's gaps), or the general
 * zero-height strip every other pane uses (`fx-scroll-more`).
 *
 * Pointer only: links and focusable rows already scroll themselves into
 * view as the keyboard reaches them, and the page scrolls by its own keys,
 * so the button stays out of the tab order and the accessibility tree.
 */
export default function ScrollHint({
  page = false,
  className = 'fx-rail-more',
}: {
  /** Watch the window scrolling past the parent, not the parent's own scroll. */
  page?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const pane = ref.current?.parentElement;
    if (!pane) return undefined;

    let pending = 0;
    const measure = () => {
      pending = 0;
      // A few pixels of slack: at some zoom levels fractional heights leave
      // the last pixel or so out of reach, which would keep the hint up at
      // the end of the scroll.
      if (page) {
        const rect = pane.getBoundingClientRect();
        // The window's foot, less what the explorer's bottom bar covers
        // when it's up (ExploreChromeBar measures itself into this).
        const covered =
          parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--explore-chrome-h')) || 0;
        const bottom = window.innerHeight - covered;
        // Only while the card is on screen with room to show the hint on
        // it: a card that starts at the window's foot hasn't been reached.
        setMore(rect.bottom - bottom > 4 && rect.top < bottom - 96);
      } else {
        setMore(pane.scrollHeight - pane.scrollTop - pane.clientHeight > 4);
      }
    };
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(measure);
    };

    // The pane's own box (a height cap that moves with the window and with
    // the condensed breadcrumb), and each of its rows, which grow as what's
    // in them loads or opens while the pane's box stays at its cap.
    const sizes = new ResizeObserver(schedule);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(pane);
      for (const row of Array.from(pane.children)) sizes.observe(row);
    };
    watch();
    const rows = new MutationObserver(() => {
      watch();
      schedule();
    });
    rows.observe(pane, { childList: true });
    const scroller: HTMLElement | Window = page ? window : pane;
    scroller.addEventListener('scroll', schedule, { passive: true });
    if (page) window.addEventListener('resize', schedule, { passive: true });
    measure();

    return () => {
      if (pending) cancelAnimationFrame(pending);
      sizes.disconnect();
      rows.disconnect();
      scroller.removeEventListener('scroll', schedule);
      if (page) window.removeEventListener('resize', schedule);
    };
  }, [page]);

  const scrollOn = () => {
    const pane = ref.current?.parentElement;
    if (!pane) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Three quarters of a screen, so the rows that were at the foot are
    // still in view at the top to read on from.
    const behavior = still ? 'auto' : 'smooth';
    if (page) window.scrollBy({ top: window.innerHeight * 0.75, behavior });
    else pane.scrollBy({ top: pane.clientHeight * 0.75, behavior });
  };

  return (
    <div
      ref={ref}
      className={className}
      data-more={more || undefined}
      data-page={page || undefined}
      aria-hidden
    >
      <button type="button" tabIndex={-1} onClick={scrollOn} className="fx-rail-more-btn" title="More below">
        <ChevronDown size={16} aria-hidden />
      </button>
    </div>
  );
}
