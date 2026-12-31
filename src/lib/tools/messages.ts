/**
 * Wording more than one tool uses, so the same situation reads the same way
 * wherever it comes up.
 *
 * Everything here is pure.
 */

/** HTTP/2 carries no reason phrase, so the common ones are spelled here. */
const REASONS: Record<number, string> = {
  200: 'OK',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

/** `429 Too Many Requests`, or the bare status when it has no common name. */
export function statusLine(status: number): string {
  const reason = REASONS[status];
  return `${status}${reason ? ` ${reason}` : ''}`;
}

/* -------------------------------------------------------------------------- *
 * What was typed
 * -------------------------------------------------------------------------- */

/** Input echoed back in a message, in the quotes every tool sets it in. */
export function quoted(input: string): string {
  return `“${input}”`;
}

/** Input that cannot name an account at all. */
export function notAHandleOrDid(input: string): string {
  return `${quoted(input)} is not a handle or a DID.`;
}

/**
 * A handle or DID that names no account: the handle resolves to nothing,
 * or the DID has no document. The advice differs, since a DID cannot be
 * misspelled into another one's place the way a handle can.
 */
export function accountNotFound(actor: string): string {
  return actor.startsWith('did:')
    ? `${quoted(actor)} does not resolve to an account. Check that the DID is complete.`
    : `${quoted(actor)} does not resolve to an account. Check the spelling, or use its DID.`;
}

/** A message, ended as a sentence whether or not its source ended it. */
export function asSentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/* -------------------------------------------------------------------------- *
 * Failures worth retrying
 * -------------------------------------------------------------------------- */

/**
 * A failure that running the same input again cannot change: the account
 * does not exist, the post was deleted, the file is not a CAR. A tool
 * throws this, rather than a plain Error, so its page leaves "Try again"
 * off; a button that can only fail the same way again is not an offer.
 */
export class FinalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FinalError';
  }
}

/** Whether a failed run is worth offering again: anything but a FinalError. */
export function isRetryable(err: unknown): boolean {
  return !(err instanceof FinalError);
}
