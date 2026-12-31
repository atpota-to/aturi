'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import PageToolbar from '@/components/PageToolbar';
import SignInGate from '@/components/SignInGate';
import { insetOf } from '../graph/fullScreen';
import { openerOf, replaceRelationships } from './open';
import RelationshipView from './RelationshipView';

const isEditable = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

/**
 * The relationship view, full screen, in the thread explorer's frame
 * (`.fx-tx`, graph.css): it grows out of the button it was opened from and
 * shrinks back into it, owns the keyboard while it's up, and Escape or Back
 * closes it. Signed out, it shows why it needs an account and the sign-in
 * form instead (SignInGate).
 */
export default function RelationshipExplorer({
  dids,
  leaving,
  onLeft,
  onClose,
}: {
  dids: string[];
  leaving: boolean;
  onLeft: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const leavingRef = useRef(leaving);
  useEffect(() => {
    leavingRef.current = leaving;
  }, [leaving]);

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
      if (leavingRef.current) return;
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      // Escape in a field with something typed clears it first, as fields do.
      if (isEditable(e.target) && (e.target as HTMLInputElement).value) return;
      e.preventDefault();
      onClose();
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
      className="fx-tx fx-rx-screen"
      data-leaving={leaving || undefined}
      inert={leaving}
      onAnimationEnd={(e) => {
        if (leaving && e.target === e.currentTarget) onLeft();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="fx-rx-title"
      tabIndex={-1}
    >
      <div className="fx-tx-head">
        <div className="fx-tx-title">
          <h2 id="fx-rx-title">Relationships</h2>
          <span className="fx-graph-status">
            {dids.length} {dids.length === 1 ? 'account' : 'accounts'} · follows, and the last 30 days
          </span>
        </div>
        <div className="fx-tx-tools">
          <button type="button" className="fx-graph-tool fx-tx-close" onClick={onClose}>
            <X size={14} aria-hidden />
            Close
          </button>
        </div>
      </div>
      <div className="fx-rx-scroll">
        <SignInGate feature="relationships">
          <RelationshipView dids={dids} onChange={replaceRelationships} />
        </SignInGate>
      </div>
      {/* On a phone the header's Close moves down here, under the thumb, as
          the thread explorer's controls do (graph.css). Inside the dialog,
          so a screen reader can reach it. */}
      <PageToolbar
        label="Relationships"
        end={[{ id: 'close', label: 'Close', icon: <X size={19} aria-hidden />, onClick: onClose }]}
      />
    </div>
  );
}
