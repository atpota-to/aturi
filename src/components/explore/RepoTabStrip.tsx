'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';

export interface StripTab {
  id: string;
  label: string;
  icon: LucideIcon;
}

/** What the row has to work with, read from the drawn tabs. */
interface Metrics {
  /** The row's width inside its insets. */
  room: number;
  gap: number;
  more: number;
  widths: Record<string, number>;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The tabs that go behind More. All of them stay in the row while they fit.
 * When they don't, the open tab keeps its place and the others follow it in
 * order until the next would crowd out More; that one and every tab after
 * it go to the menu. So the row only ever loses tabs from its end, and the
 * open one, wherever it sits, stands just before More.
 */
function overflowing(ids: readonly string[], open: string, m: Metrics): ReadonlySet<string> {
  const width = (id: string) => m.widths[id] ?? 0;
  const all = ids.reduce((sum, id) => sum + width(id), 0) + m.gap * (ids.length - 1);
  // A pixel of slack for fractional widths at some zoom levels.
  if (all <= m.room + 1) return NONE;
  let room = m.room - m.more - m.gap - width(open);
  const shown = new Set([open]);
  for (const id of ids) {
    if (id === open) continue;
    room -= width(id) + m.gap;
    if (room < -1) break;
    shown.add(id);
  }
  return new Set(ids.filter((id) => !shown.has(id)));
}

function measure(row: HTMLElement): Metrics {
  const style = getComputedStyle(row);
  const widths: Record<string, number> = {};
  row.querySelectorAll<HTMLElement>('[data-tab]').forEach((el) => {
    widths[el.dataset.tab!] = el.getBoundingClientRect().width;
  });
  return {
    room: row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    gap: parseFloat(style.columnGap) || 0,
    more: row.querySelector<HTMLElement>('[data-more]')?.getBoundingClientRect().width ?? 0,
    widths,
  };
}

function sameMetrics(a: Metrics | null, b: Metrics): boolean {
  if (!a) return false;
  const close = (x: number, y: number) => Math.abs(x - y) < 0.5;
  if (!close(a.room, b.room) || !close(a.gap, b.gap) || !close(a.more, b.more)) return false;
  const ids = Object.keys(b.widths);
  return ids.length === Object.keys(a.widths).length && ids.every((id) => close(a.widths[id] ?? -1, b.widths[id]));
}

/**
 * The repository card's folder tabs (tabs.css), with a More tab for those
 * that don't fit.
 *
 * Ten tabs once ran past the card on anything narrower than a wide desktop,
 * scrolling sideways under its edges, and a folder cut in half at the
 * card's corner read as broken rather than as more to come. Now the row
 * keeps whole tabs only: what fits stays, the rest wait in the More tab's
 * menu, and the open tab is always in the row (`overflowing`).
 *
 * Every tab is drawn all the time. Those in the menu are only taken out of
 * the row's flow and hidden (`data-overflow`), so each keeps its width,
 * badge and all, to be measured again whenever the row, a tab or the More
 * tab changes size. The menu is drawn by the page after the panel, outside
 * the row, whose sideways scroll would clip it; `menuSlot` is where.
 *
 * The keyboard keeps the WAI-ARIA tabs pattern over every tab, the hidden
 * ones included: the arrow keys, Home and End move along all of them, and
 * one that was in the menu comes into the row as it opens and takes focus
 * there. More is a menu button after the tablist, its own tab stop.
 */
export default function RepoTabStrip<T extends StripTab>({
  tabs,
  open,
  onOpen,
  badge,
  label,
  children,
}: {
  tabs: readonly T[];
  /** The open tab's id. */
  open: string;
  onOpen: (tab: T) => void;
  /** What a tab carries after its label, in the row and in the menu. */
  badge?: (tab: T) => ReactNode;
  label: string;
  /**
   * The panel, given the menu to draw after it: inside the card's section,
   * so the menu is placed against it, but outside the scrolling row.
   */
  children: (menuSlot: ReactNode) => ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // A tab the keyboard moved to, focused once it is in the row.
  const focusNext = useRef<string | null>(null);
  // Which menu item takes focus as the menu opens.
  const focusItem = useRef<'first' | 'last'>('first');

  const ids = tabs.map((t) => t.id);
  const idsKey = ids.join(' ');
  const hidden = metrics ? overflowing(ids, open, metrics) : NONE;
  const inMenu = tabs.filter((t) => hidden.has(t.id));

  // Measured before the first paint, then whenever anything in the row
  // changes size: the window, a badge arriving, the visitor's font size.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return undefined;
    const read = () => {
      const next = measure(row);
      setMetrics((prev) => (sameMetrics(prev, next) ? prev : next));
    };
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(row);
    row.querySelectorAll('[data-tab], [data-more]').forEach((el) => sizes.observe(el));
    return () => sizes.disconnect();
  }, [idsKey]);

  // Focus follows the keyboard (or the menu) to a tab once it is drawn.
  useLayoutEffect(() => {
    const id = focusNext.current;
    if (!id || hidden.has(id)) return;
    const el = document.getElementById(`repo-tab-${id}`);
    el?.focus();
    if (el && document.activeElement === el) focusNext.current = null;
  });

  // The menu hangs from the More tab, its right edge on More's, placed
  // against the card's section each time it draws. Where the window has no
  // room for it below More (less what the explorer's bottom bar covers,
  // ExploreChromeBar), and has it above, it opens upward instead.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const more = moreRef.current;
    const section = menu?.offsetParent;
    if (!menuOpen || !menu || !more || !section) return;
    const m = more.getBoundingClientRect();
    const s = section.getBoundingClientRect();
    const covered =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--explore-chrome-h')) || 0;
    const up = m.bottom + 4 + menu.offsetHeight > window.innerHeight - covered && m.top - 4 - menu.offsetHeight > 0;
    menu.style.top = `${(up ? m.top - 4 - menu.offsetHeight : m.bottom + 4) - s.top}px`;
    menu.style.right = `${Math.max(0, s.right - m.right)}px`;
  });

  // Opened, the menu's first (or last) item takes focus.
  useEffect(() => {
    if (!menuOpen) return;
    const items = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    if (!items?.length) return;
    (focusItem.current === 'last' ? items[items.length - 1] : items[0]).focus();
  }, [menuOpen]);

  // A press anywhere else, or the window changing size, closes it.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || moreRef.current?.contains(t)) return;
      setMenuOpen(false);
    };
    const onResize = () => setMenuOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onResize);
    };
  }, [menuOpen]);

  // Nothing left to show in it: a wider window, or its last tab opened.
  if (menuOpen && inMenu.length === 0) setMenuOpen(false);

  // `focus`: from the keyboard or the menu, where focus has to follow the
  // tab into the row. A click on a tab in the row leaves focus to the click.
  function go(tab: T, focus: boolean) {
    if (focus) focusNext.current = tab.id;
    if (tab.id !== open) onOpen(tab);
  }

  function onTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const at = ids.indexOf(open);
    const next =
      e.key === 'ArrowRight'
        ? (at + 1) % tabs.length
        : e.key === 'ArrowLeft'
          ? (at - 1 + tabs.length) % tabs.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? tabs.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    go(tabs[next], true);
  }

  function openMenu(item: 'first' | 'last') {
    focusItem.current = item;
    setMenuOpen(true);
  }

  function onMoreKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openMenu(e.key === 'ArrowUp' ? 'last' : 'first');
    }
  }

  function onMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') move(at + 1);
    else if (e.key === 'ArrowUp') move(at - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(items.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      setMenuOpen(false);
      moreRef.current?.focus();
    } else if (e.key === 'Tab') {
      // On from More, as if the menu weren't there: the browser moves focus
      // after this, from More to whatever follows it.
      setMenuOpen(false);
      moreRef.current?.focus();
    }
  }

  const menu = menuOpen && inMenu.length > 0 && (
    <div
      ref={menuRef}
      id="repo-tabs-menu"
      role="menu"
      aria-labelledby="repo-tabs-more"
      className="fx-tabs-menu"
      onKeyDown={onMenuKeyDown}
    >
      {inMenu.map((t) => {
        const Icon = t.icon;
        return (
          <button
            key={t.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="fx-tabs-menu-item"
            onClick={() => {
              setMenuOpen(false);
              go(t, true);
            }}
          >
            <Icon size={14} aria-hidden />
            {t.label}
            {badge?.(t)}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <div ref={rowRef} className="fx-tabs">
        <div role="tablist" aria-label={label} className="fx-tablist" onKeyDown={onTabKeyDown}>
          {tabs.map((t) => {
            const active = t.id === open;
            return (
              <button
                key={t.id}
                id={`repo-tab-${t.id}`}
                data-tab={t.id}
                data-overflow={hidden.has(t.id) || undefined}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="repo-tabpanel"
                tabIndex={active ? 0 : -1}
                onClick={() => go(t, false)}
                className="fx-tab explore-tab"
              >
                <span className="fx-tab-label" data-label={t.label}>
                  {t.label}
                </span>
                {badge?.(t)}
              </button>
            );
          })}
        </div>
        {/* Always drawn, so its width is known before it is needed. */}
        <button
          ref={moreRef}
          id="repo-tabs-more"
          data-more
          data-overflow={inMenu.length === 0 || undefined}
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? 'repo-tabs-menu' : undefined}
          onClick={() => (menuOpen ? setMenuOpen(false) : openMenu('first'))}
          onKeyDown={onMoreKeyDown}
          className="fx-tab fx-tab-more"
        >
          <span className="fx-tab-label" data-label="More">
            More
          </span>
          <ChevronDown size={14} aria-hidden className="fx-tab-more-mark" />
        </button>
      </div>
      {children(menu)}
    </>
  );
}
