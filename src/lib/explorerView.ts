/**
 * Where the account explorer is (/explore/{repo}, a collection, a record),
 * read from the address, and how it draws a repository's collections.
 *
 * Classic is the explorer's one layout. A full-window Workbench and a Files
 * view were tried beside it and removed; Classic kept the Files idea as a
 * way to show collections (below).
 */

import { SPACE_MARKER } from '@/utils/atproto/spaceUri';

/**
 * How Classic draws a repository's collections: the tree (`list`), or as a
 * file browser (`files`), with namespaces and collections as folders and a
 * collection's records as files. Chosen on the repo page's Collections tab
 * and kept for the collection page's records too, and for the Spaces tab and
 * a space's records, which are drawn the same two ways.
 *
 * Files is the default: folders and files say what a repository is to
 * someone who has never seen one, where the tree of NSIDs assumes they
 * already know. A visitor who picked List keeps it, since a stored choice
 * wins over the default.
 *
 * The choice is browser-local, like the theme, rather than a synced
 * preference: a phone and a desk can reasonably differ. Read it with
 * `useSyncExternalStore(subscribeCollectionsDisplay, getCollectionsDisplay,
 * getCollectionsDisplayOnServer)`, as useCollectionsDisplay does.
 */
export const COLLECTIONS_DISPLAYS = ['list', 'files'] as const;
export type CollectionsDisplay = (typeof COLLECTIONS_DISPLAYS)[number];
export const DEFAULT_COLLECTIONS_DISPLAY: CollectionsDisplay = 'files';

const DISPLAY_KEY = 'aturi.explorerCollectionsDisplay';

/**
 * How a collection's records name the account they point at (a block's, a
 * follow's, a like's post): by handle, or by the DID the record holds.
 *
 * Handles are the default, since a page of DIDs says nothing to a reader.
 * The DID is what the record really stores, though, and what survives a
 * change of handle, so it is one click away. Browser-local, as above.
 */
export const ACCOUNT_NAMES = ['handles', 'dids'] as const;
export type AccountNames = (typeof ACCOUNT_NAMES)[number];
export const DEFAULT_ACCOUNT_NAMES: AccountNames = 'handles';

const NAMES_KEY = 'aturi.explorerAccountNames';

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return allowed.includes(raw as T) ? (raw as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage can throw in private modes; the choice then lasts the tab.
  }
}

/** One stored choice, as the external store `useSyncExternalStore` reads. */
function choice<T extends string>(key: string, allowed: readonly T[], fallback: T) {
  const listeners = new Set<() => void>();
  // Held in memory once read, so a browser that refuses storage still switches.
  let current: T | null = null;
  const get = (): T => {
    if (current === null) current = read(key, allowed, fallback);
    return current;
  };
  return {
    get,
    getOnServer: (): T => fallback,
    set(next: T): void {
      if (get() === next) return;
      current = next;
      write(key, next);
      listeners.forEach((listener) => listener());
    },
    subscribe(onChange: () => void): () => void {
      listeners.add(onChange);
      // Another tab changing the choice changes this one too.
      const onStorage = (event: StorageEvent) => {
        if (event.key !== key) return;
        current = null;
        onChange();
      };
      window.addEventListener('storage', onStorage);
      return () => {
        listeners.delete(onChange);
        window.removeEventListener('storage', onStorage);
      };
    },
  };
}

const displayChoice = choice(DISPLAY_KEY, COLLECTIONS_DISPLAYS, DEFAULT_COLLECTIONS_DISPLAY);
export const subscribeCollectionsDisplay = displayChoice.subscribe;
export const getCollectionsDisplay = displayChoice.get;
export const getCollectionsDisplayOnServer = displayChoice.getOnServer;
export const setCollectionsDisplay = displayChoice.set;

const namesChoice = choice(NAMES_KEY, ACCOUNT_NAMES, DEFAULT_ACCOUNT_NAMES);
export const subscribeAccountNames = namesChoice.subscribe;
export const getAccountNames = namesChoice.get;
export const getAccountNamesOnServer = namesChoice.getOnServer;
export const setAccountNames = namesChoice.set;

/** Where in an account's repository an explorer URL points. */
export type ExplorerLocation = {
  /** The repo segment as the URL spells it: a handle or a DID. */
  repo: string;
  collection: string | null;
  rkey: string | null;
};

/** Sections of /explore that are not accounts. */
const NOT_A_REPO = new Set(['lexicons', 'pds', 'spaces']);

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Reads `/explore/{repo}`, `/explore/{repo}/{collection}` and
 * `/explore/{repo}/{collection}/{rkey}`: the three routes of an account's
 * pages. Null for anything else under /explore: the landings, a PDS, and a
 * permissioned space, whose deeper trail has pages of its own.
 */
export function parseExplorerPath(pathname: string | null | undefined): ExplorerLocation | null {
  if (!pathname) return null;
  const parts = pathname.split('/');
  if (parts[0] !== '' || parts[1] !== 'explore' || parts.length < 3 || parts.length > 5) return null;
  const [repo, collection, rkey] = parts.slice(2).map(decodeSegment);
  if (!repo || NOT_A_REPO.has(repo) || collection === SPACE_MARKER) return null;
  return { repo, collection: collection || null, rkey: rkey || null };
}

/**
 * A linking record opened beside the list of what links somewhere (`?peek=`
 * on the Backlinks tab): `{did}/{collection}/{rkey}`, an AT URI without its
 * scheme. It names a record in any repository, which the path, always this
 * repository's, cannot.
 */
export type PeekTarget = { did: string; collection: string; rkey: string };

/** Null unless the value is exactly a DID, a collection and a record key. */
export function parsePeek(value: string | null | undefined): PeekTarget | null {
  if (!value) return null;
  const parts = value.split('/');
  if (parts.length !== 3) return null;
  const [did, collection, rkey] = parts;
  if (!did.startsWith('did:') || !collection.includes('.') || !rkey) return null;
  return { did, collection, rkey };
}

/** The `?peek=` value for a record, from its AT URI. Null for anything else. */
export function peekValue(uri: string): string | null {
  const value = uri.startsWith('at://') ? uri.slice('at://'.length) : uri;
  return parsePeek(value) ? value : null;
}
