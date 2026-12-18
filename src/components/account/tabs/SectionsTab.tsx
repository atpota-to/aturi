'use client';

/**
 * Explore-page layout manager for /account#sections. Lets the user show /
 * hide the sections on both explorer page types, and drag-to-reorder the
 * record page's. The repo page has a fixed layout (the account card in the
 * sidebar, the tabs beside it), so its list is switches only; the saved
 * order stays in the preferences, which the iOS app still reads. On each
 * page at least one "data view" must stay visible (field table / raw JSON
 * on record pages; profile / identity on repo pages) — the toggle of the
 * last visible one is disabled. Reuses the same @dnd-kit scaffolding as the
 * waypoint groups manager.
 */

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Lock } from 'lucide-react';
import { usePreferences } from '@/components/PreferencesProvider';
import {
  countVisibleGuaranteed,
  isGuaranteedDataView,
  sectionMetaFor,
  type ExplorePage,
} from '@/utils/exploreSections';
import { resetSections, setSectionHidden, setSections } from '@/utils/preferences';

export default function SectionsTab() {
  return (
    <>
      <section className="settings-card">
        <div className="settings-card-head">
          <h2 className="settings-card-title">Record pages</h2>
          <p className="settings-card-sub">
            At least one content section stays on.
          </p>
        </div>
        <SectionList page="record" />
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <h2 className="settings-card-title">Repo &amp; profile pages</h2>
          <p className="settings-card-sub">
            These pages keep their own order. At least one of the profile and
            the identity rows stays on.
          </p>
        </div>
        <SectionList page="repo" />
      </section>
    </>
  );
}

function SectionList({ page }: { page: ExplorePage }) {
  const { prefs, update } = usePreferences();
  const sections = page === 'record' ? prefs.recordSections : prefs.repoSections;
  const meta = sectionMetaFor(page);
  const visibleGuaranteed = countVisibleGuaranteed(sections, page);
  const visibleCount = sections.filter((s) => !s.hidden).length;
  const reorderable = page === 'record';

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const ids = sections.map((s) => s.id);
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    update((prev) => setSections(prev, page, arrayMove(sections, oldIndex, newIndex)));
  }

  const rows = sections.map((s) => {
    const m = meta.find((mm) => mm.id === s.id);
    if (!m) return null;
    const isLastGuaranteed =
      isGuaranteedDataView(page, s.id) && !s.hidden && visibleGuaranteed <= 1;
    const row: SectionRowProps = {
      id: s.id,
      label: m.label,
      description: m.description,
      kind: m.kind,
      hidden: s.hidden,
      toggleDisabled: isLastGuaranteed,
      onToggle: (nextHidden) => update((prev) => setSectionHidden(prev, page, s.id, nextHidden)),
    };
    return reorderable ? <SortableSectionRow key={s.id} {...row} /> : <SectionRow key={s.id} {...row} />;
  });
  const list = <div className="settings-sortable">{rows}</div>;

  return (
    <div>
      <div className="settings-list-toolbar">
        <p className="settings-kicker" style={{ margin: 0 }}>
          {visibleCount} of {sections.length} shown
        </p>
        <button
          type="button"
          onClick={() => {
            const what = reorderable ? 'default order and visibility' : 'default visibility';
            if (!confirm(`Reset these sections to their ${what}?`)) return;
            update((prev) => resetSections(prev, page));
          }}
          className="settings-btn is-small"
        >
          Reset
        </button>
      </div>

      {reorderable ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={sections.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            {list}
          </SortableContext>
        </DndContext>
      ) : (
        list
      )}
    </div>
  );
}

type SectionRowProps = {
  id: string;
  label: string;
  description: string;
  kind: 'record-data' | 'helper';
  hidden: boolean;
  toggleDisabled: boolean;
  onToggle: (nextHidden: boolean) => void;
};

/** A row that drags to reorder, by the handle at its start. */
function SortableSectionRow(props: SectionRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: props.id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 2 : undefined,
  };
  return (
    <SectionRow
      {...props}
      rowRef={setNodeRef}
      style={style}
      dragging={isDragging}
      handle={
        <span
          className="group-row-handle"
          aria-label="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <GripVertical size={14} />
        </span>
      }
    />
  );
}

function SectionRow({
  id,
  label,
  description,
  kind,
  hidden,
  toggleDisabled,
  onToggle,
  rowRef,
  style,
  dragging = false,
  handle,
}: SectionRowProps & {
  rowRef?: (node: HTMLElement | null) => void;
  style?: React.CSSProperties;
  dragging?: boolean;
  handle?: React.ReactNode;
}) {
  const switchId = `section-toggle-${id}`;
  return (
    <div ref={rowRef} style={style} className={`group-row ${dragging ? 'is-dragging' : ''}`}>
      {handle}
      <label htmlFor={switchId} className="settings-section-label">
        <span className="settings-section-name">
          <span>{label}</span>
          <span className="reorder-tag">{kind === 'record-data' ? 'content' : 'helper'}</span>
          {toggleDisabled && (
            // The switch is locked (this is the last data view), and a hover
            // title never shows on touch, so the lock says so on sight.
            <span
              className="reorder-tag reorder-tag-lock"
              title="At least one data view must stay visible"
            >
              <Lock size={11} aria-hidden />
              <span className="fn-sr-only">always shown</span>
            </span>
          )}
        </span>
        <span className="settings-section-desc">{description}</span>
      </label>
      <span
        className="settings-switch"
        title={toggleDisabled ? 'At least one data view must stay visible' : undefined}
      >
        <input
          id={switchId}
          type="checkbox"
          role="switch"
          checked={!hidden}
          disabled={toggleDisabled}
          onChange={(e) => onToggle(!e.target.checked)}
          aria-label={`Show ${label}`}
        />
        <span className="settings-switch-box" aria-hidden="true" />
      </span>
    </div>
  );
}
