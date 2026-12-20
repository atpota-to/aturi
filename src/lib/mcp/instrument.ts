/**
 * Per-tool timing for the hosted server.
 *
 * The route is one function for thirty-odd tools, so a platform timeout says
 * only that "/api/mcp" ran too long — never which tool was waiting on what.
 * That is the whole difficulty in reading these in production: the invocation
 * that overran is also the one that died before it could say anything.
 *
 * This wraps the handler at the moment it is registered, so the name comes
 * from the registration itself and cannot drift from a string repeated at the
 * call site. Every tool gets it, including ones added later, and no tool
 * module has to remember to opt in.
 *
 * Warnings stay quiet. A public MCP endpoint takes a lot of malformed input,
 * and a tool answering "not found" or refusing a bad argument is doing its
 * job; warning about those would bury the thing worth seeing. Only duration
 * earns a warning, plus a handler that threw, which by construction should not
 * happen — toolHandler catches everything a tool can throw.
 *
 * Separately, on Vercel, each call writes one info line for counting: which
 * tool, how it ended, how long it took, and how many bytes of text it handed
 * the caller. That is what decides which tools earn their place in a catalog
 * every client pays to load, and whether results run larger than clients
 * accept. It never carries arguments or results: tool inputs are whatever
 * people are curious about, and docs/mcp-server-plan.md commits to logging
 * names and codes and nothing else. Calls the SDK refuses before a handler
 * runs (arguments that fail the input schema) never reach this wrapper, so
 * they are not counted here.
 */

import type { McpServer } from '@modelcontextprotocol/server';
import type { ToolResult } from '@/lib/mcp/errors';

/**
 * Duration that earns a log line.
 *
 * Under the 25s tool budget, so a call that gives up on the budget always
 * reports itself. sample_jetstream's window can legitimately run to 15s and
 * will show up here saying so; that is a fair price for seeing every other
 * tool that has no business taking ten seconds.
 */
export const SLOW_TOOL_MS = 10_000;

type ToolCall = (...args: unknown[]) => Promise<ToolResult>;

/**
 * Usage lines go where they are read. Locally and under test there is no log
 * store to count from, and a line per call would only bury the test output.
 */
const LOG_USAGE_DEFAULT = process.env.VERCEL === '1';

/** "ok", the ApiErrorCode a refusal carried, or "error" when it carried none. */
function outcomeOf(result: ToolResult): string {
  if (!result.isError) return 'ok';
  const code = result.structuredContent?.code;
  return typeof code === 'string' ? code : 'error';
}

/** Bytes of text the caller's model is handed, which is what it pays for. */
function textBytes(result: ToolResult): number {
  let bytes = 0;
  for (const block of result.content) {
    if (block.type === 'text') bytes += Buffer.byteLength(block.text, 'utf8');
  }
  return bytes;
}

/**
 * One parseable line per call, prefixed so a log search can find them all.
 * Wrapped so that nothing about a malformed result can turn a diagnostic into
 * a failed call: a throw inside `finally` would replace the tool's answer.
 */
function logUsage(name: string, result: ToolResult | undefined, ms: number): void {
  try {
    const outcome = result ? outcomeOf(result) : 'threw';
    const bytes = result ? textBytes(result) : 0;
    console.info(`[mcp] call ${JSON.stringify({ tool: name, outcome, ms, bytes })}`);
  } catch {
    // A missing count is a gap in a tally; a thrown one would be an outage.
  }
}

function timed(name: string, call: ToolCall, usage: boolean): ToolCall {
  return async (...args) => {
    const started = Date.now();
    let threw = false;
    let result: ToolResult | undefined;
    try {
      result = await call(...args);
      return result;
    } catch (err) {
      threw = true;
      throw err;
    } finally {
      const ms = Date.now() - started;
      if (threw || ms >= SLOW_TOOL_MS) {
        console.warn(`[mcp] ${name} ${threw ? 'threw' : 'slow'} after ${ms}ms`);
      }
      if (usage) logUsage(name, threw ? undefined : result, ms);
    }
  };
}

/**
 * Wrap every tool this server registers from here on, and hand the same
 * server back.
 *
 * It shadows registerTool with an own property rather than proxying the
 * instance: an McpServer reads its own private fields, and a Proxy would hand
 * its methods a `this` their class does not recognise. The instance is ours
 * either way — mcp-handler builds a fresh one per request and passes it
 * straight to registerAtmosphereServer.
 *
 * The overloads on registerTool are elaborate and none of them are this
 * function's business: it replaces the handler and hands every other argument
 * back untouched, so restating the generics would only add something a reader
 * has to check for no benefit.
 */
export function instrumentTools(
  server: McpServer,
  usage: boolean = LOG_USAGE_DEFAULT,
): McpServer {
  type Registrar = (name: string, config: unknown, handler: unknown) => unknown;
  const register = server.registerTool.bind(server) as unknown as Registrar;

  const patched: Registrar = (name, config, handler) =>
    // Both of registerTool's overloads put the handler last, so this only
    // fails to hold if the SDK grows a shape this has not seen. Passing an
    // unrecognised registration straight through loses its timings, which is
    // a diagnostic going quiet; wrapping the wrong argument would lose the
    // tool, which is the server going wrong. Prefer the quiet one.
    typeof handler === 'function'
      ? register(name, config, timed(name, handler as ToolCall, usage))
      : register(name, config, handler);

  server.registerTool = patched as unknown as McpServer['registerTool'];
  return server;
}
