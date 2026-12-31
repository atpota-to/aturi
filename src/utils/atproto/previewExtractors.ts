/**
 * Heuristics for extracting a short preview line from an arbitrary record
 * value. Used by:
 *
 *   - the explorer's collection listing (rkey + 1-line preview),
 *   - the extension's Inspect tab (per-AT-URI preview snippet).
 *
 * The order matters: lexicons that have a canonical title field should be
 * caught before generic fallbacks.
 */

const PREVIEW_FIELDS = [
  'title',
  'name',
  'displayName',
  'status',
  'text',
  'description',
  'summary',
] as const;

/** A DID as a whole subject, or as the authority of an AT URI. */
const SUBJECT_DID = /^(at:\/\/)?(did:[a-z0-9]+:[A-Za-z0-9._:%-]+)(?=\/|$)/;

/** The record's own words, from the first preview field that has any. */
function ownWords(v: Record<string, unknown>): string | null {
  for (const k of PREVIEW_FIELDS) {
    const candidate = v[k];
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return null;
}

/**
 * subject is a common "this record points at that one" field on follows,
 * likes, blocks, etc — surface the URI when present.
 */
function subjectOf(v: Record<string, unknown>): string | null {
  const subject = v.subject;
  if (subject && typeof subject === 'object') {
    const subjectObj = subject as Record<string, unknown>;
    if (typeof subjectObj.uri === 'string') return subjectObj.uri;
    if (typeof subjectObj.handle === 'string') return subjectObj.handle;
    if (typeof subjectObj.did === 'string') return subjectObj.did;
  }
  return typeof subject === 'string' ? subject : null;
}

/**
 * `handleOf` names the account a subject points at: `did:plc:…` reads as
 * `@handle`, and `at://did:plc:…/…` as `at://handle/…`. Without it, or for a
 * DID it has no handle for, the subject is shown as the record has it.
 */
export function previewFor(
  value: unknown,
  handleOf?: (did: string) => string | null,
): string {
  if (!value || typeof value !== 'object') return '';
  const v = value as Record<string, unknown>;

  const words = ownWords(v);
  if (words !== null) return truncate(words, 140);

  const subject = subjectOf(v);
  if (subject !== null) {
    const named = handleOf
      ? subject.replace(SUBJECT_DID, (whole, scheme: string | undefined, did: string) => {
          const handle = handleOf(did);
          return handle ? `${scheme ?? '@'}${handle}` : whole;
        })
      : subject;
    return truncate(named, 140);
  }

  if (typeof v.createdAt === 'string') return v.createdAt;
  return '';
}

/**
 * The account in a record's preview line, when the line is a subject and the
 * subject is a DID or a record under one. Null when the preview is the
 * record's own words, even if those words happen to be a DID.
 */
export function previewDid(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (ownWords(v) !== null) return null;
  return subjectOf(v)?.match(SUBJECT_DID)?.[2] ?? null;
}

export function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…';
}

/**
 * Try to surface a concise title from a record value. Falls back to the
 * collection NSID's tail segment if nothing useful is present.
 */
export function titleFor(
  value: unknown,
  fallback?: { collection?: string; rkey?: string },
): string {
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    for (const k of ['title', 'name', 'displayName'] as const) {
      const candidate = v[k];
      if (typeof candidate === 'string' && candidate.trim()) {
        return truncate(candidate.trim(), 100);
      }
    }
  }
  if (fallback?.collection) {
    const tail = fallback.collection.split('.').pop();
    if (tail) return tail;
  }
  return fallback?.rkey || 'record';
}
