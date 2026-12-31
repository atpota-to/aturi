'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { insetOf } from '../graph/fullScreen';
import NetworkView from './NetworkView';
import { openerOf } from './open';

const isEditable = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

/**
 * The social graph map, full screen, in the thread explorer's frame
 * (`.fx-tx`, graph.css): it grows out of the "Full screen" button and
 * shrinks back into it, owns the keyboard while it's up, and Back closes
 * it. Escape undoes one thing at a time (the options sheet, the account
 * compared with, the account picked, what the key narrowed the map to) and
 * closes the explorer once there is nothing left to undo.
 */
export default function NetworkExplorer({
  leaving,
  onLeft,
  onClose,
  ...view
}: {
  leaving: boolean;
  onLeft: () => void;
  onClose: () => void;
} & Omit<ComponentProps<typeof NetworkView>, 'full' | 'onFull' | 'onClose' | 'sheet' | 'onSheet' | 'escapeRef'>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const escapeRef = useRef<(() => boolean) | null>(null);
  const [sheet, setSheet] = useState(false);
  const live = useRef({ leaving, sheet });
  useEffect(() => {
    live.current = { leaving, sheet };
  });

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const from = insetOf(openerOf());
    if (from) el.style.setProperty('--fx-tx-from', from);
    else el.style.removeProperty('--fx-tx-from');
  }, [leaving]);

  // As in the thread explorer: the page stays put underneath, and keys stop
  // here rather than reaching the site's and the workbench's shortcuts.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (live.current.leaving) return;
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      // Escape in a field with something typed clears it first, as fields do.
      if (isEditable(e.target) && (e.target as HTMLInputElement).value) return;
      e.preventDefault();
      if (live.current.sheet) setSheet(false);
      else if (!escapeRef.current?.()) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      root.style.overflow = before;
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={dialogRef}
      className="fx-tx fx-nx-screen"
      data-sheet={sheet || undefined}
      data-leaving={leaving || undefined}
      inert={leaving}
      onAnimationEnd={(e) => {
        if (leaving && e.target === e.currentTarget) onLeft();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="fx-nx-title"
      tabIndex={-1}
    >
      <NetworkView {...view} full onClose={onClose} sheet={sheet} onSheet={setSheet} escapeRef={escapeRef} />
    </div>
  );
}
