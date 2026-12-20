/**
 * The light convention aturi reads from records in collections it has no
 * special case for, so an app can decide how its own share links unfurl:
 *
 *   - a top-level `title` string becomes the link's title
 *   - a top-level `description` string becomes its description
 *   - the first image blob under `thumbnail`, `image` or `thumb` is drawn on
 *     the share card beside them
 *
 * Proposed by terrain-viewer for its saved views
 * (`com.iconem.terrainviewer.view`), whose records carry a title and a JPEG
 * thumbnail for exactly this. Anything that doesn't fit the convention is
 * ignored, and the record keeps the generic card.
 *
 * Pure (no fetch, no React) so the record page's metadata and the edge OG
 * route agree on what a record offers.
 */

import { imageBlobFromValue } from './recordImages';

/** Checked in order; the first usable image wins. */
export const SHARE_IMAGE_FIELDS = ['thumbnail', 'image', 'thumb'] as const;

/**
 * Largest blob the share card will draw. Bluesky's own image embeds stop at
 * 1,000,000 bytes, and a thumbnail meant for a 420px rail needs far less
 * (terrain-viewer's run 140–260 KB). Every byte is fetched and decoded on
 * billed function CPU, so a record pointing at a huge blob gets the
 * title-only card instead.
 */
export const SHARE_IMAGE_MAX_BYTES = 1_000_000;

/**
 * Formats @vercel/og can decode. WebP and AVIF break the renderer outright
 * (see `src/lib/og-image.ts`), so a record whose only image is one of those
 * keeps its title and loses the picture.
 */
const SHARE_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif']);

/** Generous caps; each consumer trims further to fit its own layout. */
const TITLE_MAX = 300;
const DESCRIPTION_MAX = 1000;

export type RecordShareImage = { cid: string; mimeType: string };

export type RecordShareFields = {
  title?: string;
  description?: string;
  image?: RecordShareImage;
};

function readText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > max ? text.slice(0, max) : text;
}

function readImage(value: unknown): RecordShareImage | undefined {
  const blob = imageBlobFromValue(value);
  if (!blob) return undefined;
  if (!SHARE_IMAGE_MIME_TYPES.has(blob.mimeType.toLowerCase())) return undefined;
  // `size` is what the record declares, not what the PDS will send: the OG
  // route caps the bytes it actually reads as well. A blob that declares no
  // size (the legacy shape) is let through to that cap.
  const size = (value as { size?: unknown }).size;
  if (typeof size === 'number' && size > SHARE_IMAGE_MAX_BYTES) return undefined;
  return blob;
}

export function readRecordShareFields(value: unknown): RecordShareFields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;

  const fields: RecordShareFields = {};
  const title = readText(record.title, TITLE_MAX);
  if (title) fields.title = title;
  const description = readText(record.description, DESCRIPTION_MAX);
  if (description) fields.description = description;

  for (const key of SHARE_IMAGE_FIELDS) {
    const image = readImage(record[key]);
    if (image) {
      fields.image = image;
      break;
    }
  }
  return fields;
}

/** True when the record offers anything the share card can show. */
export function hasRecordShareFields(fields: RecordShareFields): boolean {
  return Boolean(fields.title || fields.description || fields.image);
}
