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
