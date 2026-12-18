/**
 * The tools that have something to say about a given record or account, for
 * the explorer to offer where that record or account is already open.
 *
 * Kept beside the catalog so the query parameter each tool reads is written
 * down in one place: a tool that renames its parameter breaks the test here,
 * not a link three components away.
 */

import { toolHref } from './catalog';

export type ToolLink = {
  /** The tool's slug, for its icon and title from the catalog. */
  slug: string;
  /** What the link says. */
  label: string;
  href: string;
  /** A sentence for the tooltip. */
  title: string;
};

function link(slug: string, param: string, value: string, label: string, title: string): ToolLink {
  return { slug, label, title, href: `${toolHref(slug)}?${param}=${encodeURIComponent(value)}` };
}

/** Tools worth opening for one record, by its collection. Empty for most. */
export function toolLinksForRecord(collection: string, atUri: string, rkey: string): ToolLink[] {
  switch (collection) {
    case 'app.bsky.feed.post':
      return [link('post', 'post', atUri, 'Inspect post', 'Facets by byte range, reply rules, labels and timestamps')];
    case 'app.bsky.feed.generator':
      return [link('feed', 'feed', atUri, 'Inspect feed', 'Who runs this feed, whether its generator answers, and what it returns')];
    case 'com.atproto.lexicon.schema':
      // A schema record's key is the NSID it defines.
      return [link('lexicon', 'nsid', rkey, 'Check publishing', 'Follow this lexicon from its DNS record to this schema record')];
    default:
      return [];
  }
}

/**
 * The video downloader, for a post the explorer has read and found a video
 * in. Kept apart from `toolLinksForRecord`, which knows only the collection.
 */
export function toolLinkForVideo(atUri: string): ToolLink {
  return link('video', 'post', atUri, 'Download video', 'Save the video, its captions or thumbnail, or copy its stream link');
}

/**
 * Tools that read a whole account, for the Tools list in the explorer's
 * sidebar. The label and visibility checks are not among them: they run on
 * the account card and have views of their own.
 */
export function toolLinksForAccount(did: string): ToolLink[] {
  return [
    link('memberships', 'account', did, 'Lists and verifications', 'Lists this account is on, and who has verified it'),
    link('activity', 'actor', did, 'Activity calendar', 'A year of this account’s writes across every app'),
    link('mutuals', 'account', did, 'Mutuals’ blocks', 'The accounts this account’s mutuals block most'),
    link('relationships', 'accounts', did, 'Relationships', 'Compare this account with you or others: follows, shared follows, the last 30 days'),
    link('car', 'actor', did, 'Repo archive', 'Browse this account’s repository export'),
  ];
}
