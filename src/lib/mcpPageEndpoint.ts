import { parseAcceptHeader } from '@/lib/acceptNegotiation';

/**
 * aturi.to/mcp answers MCP clients as well as browsers.
 *
 * The endpoint is /api/mcp, and the /mcp page says so. But /mcp is the URL the
 * README links, the URL people repeat, and the URL the upstream User-Agent
 * names, so it is the one that gets pasted into an MCP client. Before this, a
 * client pointed there got the bot challenge in front of the page (a 429 no
 * client can solve), or past it a 406 from the Markdown negotiation. Both read
 * as "the server is broken" rather than "wrong URL".
 *
 * So middleware hands any request on /mcp that a browser would never send
 * straight to the /api/mcp handler, and everything else still gets the page.
 * The transport needs nothing else: mcp-handler routes on method and body,
 * not path, so the same handler serves both URLs.
 *
 * What counts as MCP traffic follows the Streamable HTTP transport:
 *
 *  - POST carries every JSON-RPC message, DELETE ends a session, and OPTIONS
 *    is a browser-based client's preflight. A page has no use for any of them.
 *  - GET is ambiguous: it is how a browser loads the page and how a client
 *    opens its server-to-client stream. The transport requires that stream's
 *    GET to list text/event-stream in Accept, and no browser navigation does,
 *    so that is the line.
 *
 * The Vercel firewall bypass for /mcp is scoped to the same requests: the
 * listed methods, or a GET whose Accept contains "text/event-stream". Change
 * one and change the other, or clients are challenged before middleware runs.
 */

export const MCP_PAGE_PATH = '/mcp';
export const MCP_ENDPOINT_PATH = '/api/mcp';

const TRANSPORT_METHODS = new Set(['POST', 'DELETE', 'OPTIONS']);

/** Whether a request on the /mcp page's URL is MCP transport traffic. */
export function isMcpTransportRequest(method: string, accept: string | null): boolean {
  const verb = method.toUpperCase();
  if (TRANSPORT_METHODS.has(verb)) return true;
  if (verb !== 'GET' || !accept) return false;

  return parseAcceptHeader(accept).some(
    entry => entry.type === 'text' && entry.subtype === 'event-stream' && entry.q > 0,
  );
}
