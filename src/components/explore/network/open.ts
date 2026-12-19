/**
 * Opening and closing the social graph explorer, and where its state is
 * kept. Unlike the thread and relationship explorers, which can open over
 * any page, this one belongs to its tool (/tools/graph): the page draws the
 * map in a card, and "Full screen" gives the same map the whole window.
 *
 * It is full screen while the address ends in `#graph`, so Back closes it,
 * as it does the other two. What is being looked at (the view, the layer,
 * how finely its communities are split, the account picked, the account it
 * is compared with) is in the query string, so a
 * link reopens it, and a change replaces the address rather than adding an
 * entry: Back leaves the tool in one step however much was explored.
 *
 * The tools' own `useToolQuery` writes the path and query alone, which
 * would drop the hash and close the explorer on the first click inside it;
 * `setGraphQuery` keeps it.
 */

const HASH = '#graph';

let pushed = false;
let opener: HTMLElement | null = null;

/** `split` is how many times the communities are split again: '' (the file's own), '1' or '2'. */
export type GraphQuery = { view: string; layer: string; split: string; account: string; with: string };
export const GRAPH_QUERY_KEYS = ['view', 'layer', 'split', 'account', 'with'] as const;

export const isGraphHash = (hash: string) => hash === HASH;

export function setGraphQuery(next: Partial<GraphQuery>) {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(next)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  const url = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  if (url === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
  window.history.replaceState(null, '', url);
}

export function openGraph() {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  pushed = true;
  window.location.hash = HASH.slice(1);
}

/** The element focus returns to on closing, and the explorer grows out of. */
export const openerOf = () => opener;

/**
 * Closing goes back over the entry opening added, when this page added it,
 * and clears the hash in place when the visitor arrived with it. Going back
 * also restores the query as it was before opening, so what was picked
 * while full screen is written again once the address has settled: the map
 * in the page shows the account the explorer was closed on.
 */
export function closeGraph() {
  const keep = `${window.location.pathname}${window.location.search}`;
  if (pushed && window.location.hash === HASH) {
    pushed = false;
    window.addEventListener(
      'popstate',
      () => {
        if (`${window.location.pathname}${window.location.search}` !== keep && !window.location.hash) {
          window.history.replaceState(null, '', keep);
        }
      },
      { once: true },
    );
    window.history.back();
  } else {
    window.history.replaceState(window.history.state, '', keep);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  opener?.focus();
  opener = null;
}
