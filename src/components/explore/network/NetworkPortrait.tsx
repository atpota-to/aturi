'use client';

import { useEffect, useState } from 'react';
import { parsePortraits, type Portrait, type PortraitFigure, type PortraitFile } from '@/lib/networkPortraits';
import { fmt } from '../graph/shared';

/**
 * A community's portrait, under its row in the side panel once it is
 * picked: how active it is, how much of its talk stays inside it, its
 * topics and tone, the outside accounts and apps it favours, and what else
 * sets it apart, each against what it is compared with
 * (src/lib/networkPortraits.ts). The figures come from a second static
 * file beside the sample, fetched the first time a community is picked.
 */

export type PortraitsState = { status: 'loading' } | { status: 'none' } | { status: 'done'; file: PortraitFile };

const cache = new Map<string, Promise<PortraitFile | null>>();

function load(id: string): Promise<PortraitFile | null> {
  let pending = cache.get(id);
  if (!pending) {
    // A sample with no portraits file is not an error: its communities have none.
    pending = fetch(`/samples/graph/${id}-portraits.json`)
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => (raw ? parsePortraits(raw) : null));
    pending.catch(() => cache.delete(id));
    cache.set(id, pending);
  }
  return pending;
}

/** A sample's portraits, read once per visit, and only once `wanted` (a community is picked). */
export function usePortraits(id: string, wanted: boolean): PortraitsState {
  const [state, setState] = useState<{ id: string; value: PortraitsState } | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    load(id).then(
      (file) => live && setState({ id, value: file ? { status: 'done', file } : { status: 'none' } }),
      () => live && setState({ id, value: { status: 'none' } }),
    );
    return () => {
      live = false;
    };
  }, [id, wanted]);
  return state?.id === id ? state.value : { status: 'loading' };
}

const TOPIC_NAMES: Record<string, string> = {
  ai: 'AI',
  tech: 'Software and tech',
  atproto: 'atproto and its apps',
  platform: 'Social platforms',
  politics: 'Politics and news',
  science: 'Science',
  games: 'Games',
  arts: 'Arts',
  media: 'Books, film, culture',
  life: 'Daily life',
  chat: 'Small talk',
  other: 'Other',
};

const share = (v: number) => `${Math.round(100 * v)}%`;
const signed = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(2)}`;

function value(f: Pick<PortraitFigure, 'unit'>, v: number): string {
  if (f.unit === 'share') return share(v);
  if (f.unit === 'days') return `${(v / 365.25).toFixed(1)} yrs`;
  if (f.unit === 'rate') return v < 10 ? v.toFixed(1) : fmt(Math.round(v));
  return fmt(Math.round(v));
}

/** ▲ or ▼ where the gap is three standard errors or more, with words for a screen reader. */
function Mark({ z }: { z: number }) {
  if (Math.abs(z) < 3) return null;
  return (
    <span className="fx-nx-mark" data-up={z > 0 || undefined}>
      <span aria-hidden>{z > 0 ? '▲' : '▼'}</span>
      <span className="fx-tx-visually-hidden">{z > 0 ? ' (clearly higher)' : ' (clearly lower)'}</span>
    </span>
  );
}

/** Rows of one measure each: the community's figure and the comparison's. */
function Figures({
  caption,
  label,
  rows,
}: {
  caption: string;
  label: string;
  rows: { key: string; name: string; mine: string; rest: string; z?: number }[];
}) {
  if (!rows.length) return null;
  return (
    <table className="fx-nx-figs">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">{label}</th>
          <th scope="col">Rest</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <th scope="row">{r.name}</th>
            <td>
              {r.mine}
              {r.z != null && <Mark z={r.z} />}
            </td>
            <td>{r.rest}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const figureRows = (list: PortraitFigure[]) =>
  list.map((f) => ({ key: f.label, name: f.label, mine: value(f, f.mine), rest: value(f, f.rest), z: f.z }));

export function CommunityPortrait({ portrait: p, file: { days, notes } }: { portrait: Portrait; file: PortraitFile }) {
  return (
    <div className="fx-nx-portrait" role="group" aria-label={`Community ${p.label} compared with ${p.versus}`}>
      <p className="fx-nx-hint">
        Community {p.label} ({fmt(p.size)} accounts) against {p.versus} ({fmt(p.versusSize)}). Figures are for the typical account; ▲▼ mark a clear gap.
      </p>

      <Figures caption={`Over the last ${days} days`} label={p.label} rows={figureRows(p.activity)} />

      {p.keep.length > 0 && (
        <div className="fx-nx-portrait-part">
          <h5>Kept inside {p.label}</h5>
          <ul className="fx-nx-portrait-list">
            {p.keep.map((k) => (
              <li key={k.what}>
                {share(k.own)} of its {k.what} go to its own accounts; the rest send it {share(k.fromRest)} of theirs.
              </li>
            ))}
          </ul>
        </div>
      )}

      {p.tone && (
        <Figures
          caption="Tone, −2 to +2"
          label={p.label}
          rows={[
            {
              key: 'w',
              name: 'Warmth to people',
              mine: signed(p.tone.warmth.mine),
              rest: signed(p.tone.warmth.rest),
              z: p.tone.warmth.z,
            },
            { key: 'v', name: 'Mood', mine: signed(p.tone.valence.mine), rest: signed(p.tone.valence.rest), z: p.tone.valence.z },
          ]}
        />
      )}
      {p.tone && (
        <p className="fx-nx-hint">
          From {fmt(p.tone.posts)} posts by {fmt(p.tone.accounts)} accounts, rated by a language model. Warmth {signed(p.tone.warmth.lo)} to{' '}
          {signed(p.tone.warmth.hi)} with 95% confidence.
        </p>
      )}

      <Figures
        caption="Share of posts by topic"
        label={p.label}
        rows={p.topics.map((t) => ({ key: t.topic, name: TOPIC_NAMES[t.topic] ?? t.topic, mine: share(t.mine), rest: share(t.rest), z: t.z }))}
      />

      <Figures
        caption="Following, outside the map"
        label={p.label}
        rows={p.follows.map((f, i) => ({
          key: f.handle ?? `small ${i}`,
          name: f.handle ? `@${f.handle}` : `An account with ${fmt(f.followers)} followers`,
          mine: share(f.mine),
          rest: share(f.rest),
        }))}
      />

      <Figures
        caption="Using atproto apps"
        label={p.label}
        rows={p.apps.map((a) => ({ key: a.name, name: a.name, mine: share(a.mine), rest: share(a.rest) }))}
      />

      {p.words.length > 0 && (
        <div className="fx-nx-portrait-part">
          <h5>Words its accounts use far more</h5>
          <p className="fx-nx-portrait-words">{p.words.join(', ')}</p>
        </div>
      )}
      {p.domains.length > 0 && (
        <div className="fx-nx-portrait-part">
          <h5>Sites they link far more</h5>
          <p className="fx-nx-portrait-words">{p.domains.join(', ')}</p>
        </div>
      )}

      <Figures caption="Also sets it apart" label={p.label} rows={figureRows(p.standouts)} />

      {notes.length > 0 && (
        <details className="fx-nx-portrait-notes">
          <summary>How these were worked out</summary>
          {notes.map(([k, v]) => (
            <p key={k}>
              <strong>{k}.</strong> {v}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}
