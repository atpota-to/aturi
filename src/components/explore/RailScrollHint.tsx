'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A chevron at the foot of an explorer sidebar (`.fx-rail`) while more of it
 * is out of view below.
 *
 * Beside the page the sidebar scrolls on its own, inside a card whose rounded
 * foot reads as the end of it, so a collections tree or a list of tools cut
 * off at that edge looked like all there was. The chevron stands on a fade
 * over the card's foot, scrolls the sidebar on by most of its height when
 * clicked, and fades out once the end is in view.
 *
 * It goes in as the rail's last child and takes the rail as its parent, so a
 * frame adds it with no wiring. Where the sidebar has no scroll of its own
 * (stacked under the page, or flowing beside a short one: useRailFlow) there
 * is never more below, and explorer.css keeps it out of the layout.
 *
 * Pointer only: the rail's links already scroll themselves into view as the
 * keyboard reaches them, so the button stays out of the tab order and out of
 * the accessibility tree.
 */
export default function RailScrollHint() {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const rail = ref.current?.parentElement;
    if (!rail) return undefined;

    let pending = 0;
    const measure = () => {
      pending = 0;
      // A few pixels of slack: at some zoom levels fractional heights leave
      // the last pixel or so out of reach, which would keep the hint up at
      // the end of the scroll.
      setMore(rail.scrollHeight - rail.scrollTop - rail.clientHeight > 4);
    };
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(measure);
    };

    // The rail's own box (its height cap moves with the window and with the
    // condensed breadcrumb), and each of its rows, which grow as the tree
    // loads or opens while the rail's box stays at its cap.
    const sizes = new ResizeObserver(schedule);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(rail);
      for (const row of Array.from(rail.children)) sizes.observe(row);
    };
    watch();
    const rows = new MutationObserver(() => {
      watch();
      schedule();
    });
    rows.observe(rail, { childList: true });
    rail.addEventListener('scroll', schedule, { passive: true });
    measure();

    return () => {
      if (pending) cancelAnimationFrame(pending);
      sizes.disconnect();
      rows.disconnect();
      rail.removeEventListener('scroll', schedule);
    };
  }, []);

  const scrollOn = () => {
    const rail = ref.current?.parentElement;
    if (!rail) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Three quarters of a screen, so the rows that were at the foot are
    // still in view at the top to read on from.
    rail.scrollBy({ top: rail.clientHeight * 0.75, behavior: still ? 'auto' : 'smooth' });
  };

  return (
    <div ref={ref} className="fx-rail-more" data-more={more || undefined} aria-hidden>
      <button type="button" tabIndex={-1} onClick={scrollOn} className="fx-rail-more-btn" title="More below">
        <ChevronDown size={16} aria-hidden />
      </button>
    </div>
  );
}
