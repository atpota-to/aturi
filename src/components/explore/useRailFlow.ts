'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Whether an explorer page's sidebar (`.fx-frame > .fx-rail`) holds still
 * beside the page or flows with it, written as `data-rail-flows` on the
 * frame for explorer.css.
 *
 * Beside a long page the sidebar sticks under the site header and scrolls
 * on its own when it runs longer than the window. Beside a page shorter
 * than the window and than the sidebar's contents (a small repo's tabs, the
 * Stats tab) there is no room for it to hold still in: the frame is only as
 * tall as the sidebar, so the first scroll of the page carried it up under
 * the header, its own scroll still clipping the views at its foot. There it
 * flows with the page instead, at its full height, so one scroll reaches
 * all of it.
 *
 * Measured, since both sides change size after the first paint: the page as
 * its data lands or a tab changes, the sidebar as its tree loads or its
 * card folds.
 */
export function useRailFlow(frameRef: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    const frame = frameRef.current;
    if (!active || !frame) return undefined;
    const rail = frame.querySelector<HTMLElement>(':scope > .fx-rail');
    const main = frame.querySelector<HTMLElement>(':scope > .fx-frame-main');
    if (!rail || !main) return undefined;

    let pending = 0;
    const measure = () => {
      pending = 0;
      if (main.offsetHeight < Math.min(rail.scrollHeight, window.innerHeight)) frame.dataset.railFlows = '';
      else delete frame.dataset.railFlows;
    };
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(measure);
    };

    // The page's column, and each of the sidebar's rows: the sidebar's own
    // box stops growing at its height cap while its contents go on.
    const sizes = new ResizeObserver(schedule);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(main);
      for (const row of Array.from(rail.children)) sizes.observe(row);
    };
    watch();
    const rows = new MutationObserver(() => {
      watch();
      schedule();
    });
    rows.observe(rail, { childList: true });
    window.addEventListener('resize', schedule);
    measure();

    return () => {
      if (pending) cancelAnimationFrame(pending);
      sizes.disconnect();
      rows.disconnect();
      window.removeEventListener('resize', schedule);
      delete frame.dataset.railFlows;
    };
  }, [frameRef, active]);
}
