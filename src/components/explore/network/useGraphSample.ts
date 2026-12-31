'use client';

import { useEffect, useState } from 'react';
import { parseGraph, type GraphSample } from '@/lib/networkGraph';

/**
 * The graphs that ship with the explorer. Each is one static file under
 * /samples/graph, fetched when the tool opens rather than bundled, so the
 * rest of the site never pays for it.
 */
export const GRAPH_SAMPLES = [{ id: 'simcluster', title: 'Simcluster' }] as const;

export type GraphSampleState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'done'; sample: GraphSample };

const cache = new Map<string, Promise<GraphSample>>();

function load(id: string): Promise<GraphSample> {
  let pending = cache.get(id);
  if (!pending) {
    pending = fetch(`/samples/graph/${id}.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`The sample didn’t load (${res.status}).`);
        return res.json();
      })
      .then(parseGraph);
    // A failed read is tried again next time, not kept.
    pending.catch(() => cache.delete(id));
    cache.set(id, pending);
  }
  return pending;
}

/** A built-in graph, read once per visit and checked. `attempt` reads it again after a failure. */
export function useGraphSample(id: string, attempt = 0): GraphSampleState {
  const key = `${id}:${attempt}`;
  const [state, setState] = useState<{ key: string; value: GraphSampleState } | null>(null);
  useEffect(() => {
    let live = true;
    load(id).then(
      (sample) => live && setState({ key, value: { status: 'done', sample } }),
      (err: unknown) =>
        live &&
        setState({ key, value: { status: 'error', message: err instanceof Error ? err.message : 'The sample didn’t load.' } }),
    );
    return () => {
      live = false;
    };
  }, [id, key]);
  return state?.key === key ? state.value : { status: 'loading' };
}
