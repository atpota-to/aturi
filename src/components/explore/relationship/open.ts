import { MAX_ACCOUNTS } from '@/lib/relationship';

/**
 * Opening and closing the relationship explorer. It is open while the
 * address ends in `#relationships=<did>,<did>…`, so Back closes it, a link
 * opens it on any page, and the account card, the Graph tab and the
 * Relationships tool all open the same one (RelationshipHost, mounted once
 * in the root layout, listens for it).
 *
 * As with the thread explorer, opening adds a history entry and closing
 * goes back over it when this page added it, or clears the hash in place
 * when the visitor arrived with it, so closing never leaves the page.
 * Adding or removing an account inside the explorer replaces the hash
 * rather than adding an entry, so Back still closes it in one step.
 */

const PREFIX = '#relationships=';

let pushed: string | null = null;
let opener: HTMLElement | null = null;

export function relationshipsHash(dids: readonly string[]): string {
  return `${PREFIX}${dids.join(',')}`;
}

/** The accounts a hash names, deduplicated and capped, or null when it names none. */
export function parseRelationshipsHash(hash: string): string[] | null {
  if (!hash.startsWith(PREFIX)) return null;
  const dids = [
    ...new Set(
      decodeURIComponent(hash.slice(PREFIX.length))
        .split(',')
        .map((d) => d.trim())
        .filter((d) => /^did:[a-z]+:[A-Za-z0-9._:%-]+$/.test(d)),
    ),
  ].slice(0, MAX_ACCOUNTS);
  return dids.length ? dids : null;
}

export function openRelationships(dids: readonly string[]) {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  pushed = relationshipsHash(dids);
  window.location.hash = pushed.slice(1);
}

/** The element focus returns to on closing, and the explorer grows out of. */
export const openerOf = () => opener;

/** A different set of accounts in the explorer already open. */
export function replaceRelationships(dids: readonly string[]) {
  const next = relationshipsHash(dids);
  const wasOurs = pushed === window.location.hash;
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + next);
  if (wasOurs) pushed = next;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function closeRelationships() {
  if (pushed && pushed === window.location.hash) {
    pushed = null;
    window.history.back();
  } else {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  opener?.focus();
  opener = null;
}
