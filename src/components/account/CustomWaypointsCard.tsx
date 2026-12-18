'use client';

import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { usePreferences } from '@/components/PreferencesProvider';
import {
  CUSTOM_GROUP_ID,
  CUSTOM_GROUP_NAME,
  addWaypointGroup,
  addWaypointToGroup,
  type CustomWaypoint,
} from '@/utils/preferences';
import CustomWaypointForm from './CustomWaypointForm';

/**
 * The Waypoints tab's last card: the user's hand-written waypoints (URL
 * templates with placeholders). New customs auto-join a "My Waypoints"
 * group on save so they show up in the picker immediately; the user can
 * move them to other groups in the Waypoint groups card above.
 *
 * It was a tab of its own, Custom, beside Waypoints. One more tab for one
 * card, about the same waypoints, so it joined them; `/account#custom`
 * still opens Waypoints, scrolled to here (SettingsShell).
 */
export default function CustomWaypointsCard() {
  const { prefs, update } = usePreferences();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addingNew, setAddingNew] = useState(false);

  const editing =
    editingId !== null
      ? prefs.customWaypoints.find((c) => c.id === editingId)
      : undefined;

  function save(w: CustomWaypoint) {
    update((prev) => {
      const exists = prev.customWaypoints.some((c) => c.id === w.id);
      const customWaypoints = exists
        ? prev.customWaypoints.map((c) => (c.id === w.id ? w : c))
        : [...prev.customWaypoints, w];

      // For brand-new customs, ensure they land in a group so the user
      // can actually see them in the picker. Reuses an existing "custom"
      // group if there is one, otherwise creates one.
      if (!exists) {
        const hasCustomGroup = prev.waypointGroups.some(
          (g) => g.id === CUSTOM_GROUP_ID,
        );
        let next = { ...prev, customWaypoints };
        if (!hasCustomGroup) {
          next = addWaypointGroup(next, CUSTOM_GROUP_NAME);
          // Match the canonical custom-group id so it's stable across rebuilds.
          next = {
            ...next,
            waypointGroups: next.waypointGroups.map((g, i) =>
              i === next.waypointGroups.length - 1
                ? { ...g, id: CUSTOM_GROUP_ID }
                : g,
            ),
          };
        }
        return addWaypointToGroup(next, CUSTOM_GROUP_ID, w.id);
      }
      return { ...prev, customWaypoints };
    });
    setEditingId(null);
    setAddingNew(false);
  }

  function remove(id: string) {
    if (!confirm('Delete this custom waypoint? It will be removed from any groups it’s in.')) return;
    update((prev) => ({
      ...prev,
      customWaypoints: prev.customWaypoints.filter((c) => c.id !== id),
      waypointGroups: prev.waypointGroups.map((g) =>
        g.waypointIds.includes(id)
          ? { ...g, waypointIds: g.waypointIds.filter((wid) => wid !== id) }
          : g,
      ),
    }));
  }

  return (
    <section id="custom-waypoints" className="settings-card settings-card-anchor">
      <div className="settings-card-head">
        <h2 className="settings-card-title">Custom waypoints</h2>
        <p className="settings-card-sub">
          Built from URL templates. New ones join your{' '}
          <em>{CUSTOM_GROUP_NAME}</em> group.
        </p>
      </div>

      {(addingNew || editing) && (
        <CustomWaypointForm
          initial={editing}
          onSave={save}
          onCancel={() => {
            setAddingNew(false);
            setEditingId(null);
          }}
        />
      )}

      {!addingNew && !editing && (
        <div>
          <button
            type="button"
            onClick={() => setAddingNew(true)}
            className="settings-btn is-primary"
          >
            <Plus size={14} /> Add custom waypoint
          </button>
        </div>
      )}

      {prefs.customWaypoints.length === 0 ? (
        <p className="settings-empty">No custom waypoints yet.</p>
      ) : (
        <div>
          <ul className="settings-list">
            {prefs.customWaypoints.map((c) => (
              <li key={c.id} className="settings-list-item">
                <div style={{ flex: 1, minWidth: 0, padding: '6px 0' }}>
                  <div className="settings-list-title">{c.name}</div>
                  {c.domain && <div className="settings-list-meta">{c.domain}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => setEditingId(c.id)}
                  title="Edit"
                  aria-label={`Edit ${c.name}`}
                  className="settings-icon-btn"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => remove(c.id)}
                  title="Delete"
                  aria-label={`Delete ${c.name}`}
                  className="settings-icon-btn is-danger"
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
