import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerAtmosphereServer } from '@/lib/mcp/registry';
import {
  CATALOG_TOOL_NAMES,
  NUMBER_WORDS,
  TOOL_COUNT,
  TOOL_GROUPS,
  numberWord,
  toolCountWord,
} from '@/lib/mcp/catalog';
import { captureRegistrations } from '@/lib/mcp/__tests__/harness';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildLlmsTxt } from '@/lib/llmsTxt';
import { buildMcpPage, renderContentPageMarkdown } from '@/lib/siteContent';
import { MCP_INSTRUCTIONS, MCP_LIMITS, MCP_NAME, MCP_STAGE } from '@/lib/mcp/about';

const { tools, prompts } = captureRegistrations(registerAtmosphereServer);

test('the documented catalog matches the tools actually registered', () => {
  // The drift this guards: a tool shipped but never documented reads as a
  // smaller product than it is, and a tool documented but not registered
  // sends agents at something that will never answer.
  assert.deepEqual([...CATALOG_TOOL_NAMES].sort(), [...tools.keys()].sort());
});

test('every catalog entry has a group, a blurb, and a one-line summary', () => {
  for (const group of TOOL_GROUPS) {
    assert.match(group.id, /^[a-z0-9-]+$/);
    assert.ok(group.title.length > 0, `${group.id} has no title`);
    assert.ok(group.blurb.length > 20, `${group.id} blurb is too thin`);
    assert.ok(group.tools.length > 0, `${group.id} has no tools`);
    for (const tool of group.tools) {
      assert.ok(tool.summary.length > 10, `${tool.name} summary is too thin`);
      assert.ok(!tool.summary.endsWith('.'), `${tool.name} summary should not end in a period`);
    }
  }
});

test('group ids and tool names are unique across the catalog', () => {
  const ids = TOOL_GROUPS.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(CATALOG_TOOL_NAMES).size, CATALOG_TOOL_NAMES.length);
  assert.equal(TOOL_COUNT, CATALOG_TOOL_NAMES.length);
});

test('the spelled-out counts stay in step with the real ones', () => {
  // The landing copy reads "Thirty-four tools, eight groups". If the catalog
  // grows past the word table, the sentence silently becomes "Thirty-four
  // tools, 13 groups", which mixes a word with a numeral.
  assert.match(toolCountWord(), /^[a-z-]+$/, 'tool count has no word form; extend NUMBER_WORDS');
  assert.match(
    numberWord(TOOL_GROUPS.length),
    /^[a-z-]+$/,
    'group count has no word form; extend NUMBER_WORDS',
  );
});

test('both prompts are registered alongside the tools', () => {
  assert.deepEqual([...prompts.keys()].sort(), ['explore_account', 'whats_happening']);
});

test('no site copy hard-codes a tool count that could drift', () => {
  // The count reached /mcp, /mcp.md and /llms.txt by hand once already and
  // went stale the next time the catalog grew. Every surface must derive it.
  const sources = [
    'src/lib/llmsTxt.ts',
    'src/lib/siteContent.ts',
    'src/components/landing/McpLanding.tsx',
    'src/app/mcp/page.tsx',
    'src/app/api/og/static/route.tsx',
  ];
  // Built from the word list itself rather than a hand-kept alternation: the
  // previous one stopped at thirty-five, so it had already quietly stopped
  // covering the current count by the time this ran again. Longest first, so
  // "thirty-eight" cannot match as a bare "thirty".
  const words = Object.values(NUMBER_WORDS).sort((a, b) => b.length - a.length);
  const written = new RegExp(`\\b(${words.join('|')})\\s+tools\\b`, 'i');
  for (const file of sources) {
    const text = readFileSync(resolve(process.cwd(), file), 'utf8');
    const match = text.match(written);
    assert.equal(match, null, `${file} hard-codes "${match?.[0]}"; interpolate toolCountWord() instead`);
  }
});

test('the rendered llms.txt and Markdown twin report the real count', () => {
  const llms = buildLlmsTxt('https://example.test');
  assert.ok(
    llms.includes(`${toolCountWord()} tools`),
    `llms.txt does not name the current count (${toolCountWord()})`,
  );
  const md = renderContentPageMarkdown(buildMcpPage('https://example.test'));
  assert.ok(md.includes(`## ${TOOL_COUNT} tools`), `mcp.md does not name ${TOOL_COUNT} tools`);
});

test('the README states the real tool count', () => {
  // README is static Markdown and cannot interpolate, so the number is typed
  // by hand. Assert it rather than forbid it: an out-of-date count in the
  // repo's front door is exactly the drift this file exists to catch.
  const readme = readFileSync(resolve(process.cwd(), 'README.md'), 'utf8');
  const stated = readme.match(/^(\w+[- ]?\w*) tools across (\w+) groups/im);
  assert.ok(stated, 'README no longer states a tool count in the expected shape');
  assert.equal(
    stated![1].toLowerCase(),
    toolCountWord(),
    `README says "${stated![1]} tools", catalog has ${TOOL_COUNT}`,
  );
  assert.equal(
    stated![2].toLowerCase(),
    numberWord(TOOL_GROUPS.length),
    `README says "${stated![2]} groups", catalog has ${TOOL_GROUPS.length}`,
  );
});

test('the product name and stage are used, not retyped, across the surfaces', () => {
  // The name reaching one surface but not another is how a rename half-lands.
  for (const file of ['src/lib/llmsTxt.ts', 'src/lib/siteContent.ts', 'src/app/mcp/page.tsx', 'src/components/landing/McpLanding.tsx']) {
    const text = readFileSync(resolve(process.cwd(), file), 'utf8');
    assert.match(text, /MCP_NAME/, `${file} does not use MCP_NAME`);
  }
  assert.equal(MCP_NAME, 'Atmosphere MCP');
  assert.equal(MCP_STAGE, 'beta');
  assert.ok(MCP_LIMITS.length >= 5, 'the limits list looks thin');
  for (const limit of MCP_LIMITS) {
    assert.ok(limit.length > 40, `a limit is too terse to be useful: "${limit}"`);
    assert.ok(!limit.includes('—'), 'limits copy should avoid em dashes');
  }
});

test('the server instructions name only tools that exist', () => {
  // Clients load these into every conversation before the model has seen a
  // tool. A name here that the catalog has dropped or renamed sends the model
  // at a tool that answers "not found" on its first call.
  const named = MCP_INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
  assert.ok(named.length >= 5, `expected the instructions to name tools, found ${named.length}`);
  for (const name of named) {
    assert.ok(CATALOG_TOOL_NAMES.includes(name), `the instructions name ${name}, which is not a tool`);
  }
  assert.ok(!MCP_INSTRUCTIONS.includes('—'), 'instructions copy should avoid em dashes');
  // Paid for on every turn by every client that loads it.
  assert.ok(MCP_INSTRUCTIONS.length < 1500, `the instructions grew to ${MCP_INSTRUCTIONS.length} characters`);
});
