'use client';

import { useEffect, type RefObject } from 'react';

/**
 * How far a mouse press travels before it is a drag rather than a click.
 * A hand rarely holds still to the pixel through a click, so less than this
 * still opens the tab it was on.
 */
const DRAG_THRESHOLD = 4;

/**
 * Lets a mouse drag a row that scrolls sideways with its scrollbar hidden,
 * like the folder tabs (tabs.css). Touch and trackpads scroll such a row
 * natively; a mouse has no scrollbar to take hold of, so on a desktop with
 * one the tabs past the row's edge could only be reached with Shift and the
 * wheel, or the keyboard.
 *
 * Mouse only, and only while the row overflows. A press that moves less than
 * the threshold is left alone and clicks as usual; past it, the row follows
 * the pointer and the click that ends the drag is swallowed, so letting go
 * over a tab doesn't open it. While dragging the row carries
 * `data-dragging`, for the grabbing cursor.
 */
export function useDragScroll(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const row = ref.current;
    if (!row) return undefined;

    let pointer: number | null = null;
    let startX = 0;
    let startLeft = 0;
    let dragging = false;
    let swallowClick = false;

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (row.scrollWidth <= row.clientWidth) return;
      pointer = e.pointerId;
      startX = e.clientX;
      startLeft = row.scrollLeft;
      dragging = false;
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const dx = e.clientX - startX;
      if (!dragging) {
        if (Math.abs(dx) < DRAG_THRESHOLD) return;
        dragging = true;
        // Held by the row, so the drag carries on past its edges.
        row.setPointerCapture(e.pointerId);
        row.dataset.dragging = '';
        // A press in a gap between tabs starts a text selection, which the
        // drag would otherwise stretch across the labels.
        window.getSelection()?.removeAllRanges();
      }
      row.scrollLeft = startLeft - dx;
    };

    const onEnd = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      pointer = null;
      if (!dragging) return;
      dragging = false;
      delete row.dataset.dragging;
      if (row.hasPointerCapture(e.pointerId)) row.releasePointerCapture(e.pointerId);
      if (e.type !== 'pointerup') return;
      // The click follows this pointerup in the same task; cleared in the
      // next one in case the browser sends none.
      swallowClick = true;
      setTimeout(() => {
        swallowClick = false;
      }, 0);
    };

    // In the capture phase, so the tab's own handler (React's, at the root)
    // never hears it.
    const onClick = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.preventDefault();
      e.stopPropagation();
    };

    row.addEventListener('pointerdown', onDown);
    row.addEventListener('pointermove', onMove);
    row.addEventListener('pointerup', onEnd);
    row.addEventListener('pointercancel', onEnd);
    row.addEventListener('lostpointercapture', onEnd);
    row.addEventListener('click', onClick, true);
    return () => {
      row.removeEventListener('pointerdown', onDown);
      row.removeEventListener('pointermove', onMove);
      row.removeEventListener('pointerup', onEnd);
      row.removeEventListener('pointercancel', onEnd);
      row.removeEventListener('lostpointercapture', onEnd);
      row.removeEventListener('click', onClick, true);
      delete row.dataset.dragging;
    };
  }, [ref]);
}
