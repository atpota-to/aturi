import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMcpTransportRequest } from '@/lib/mcpPageEndpoint';

const CHROME_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
const MCP_POST_ACCEPT = 'application/json, text/event-stream';

test('POST, DELETE and OPTIONS are transport traffic whatever the Accept header', () => {
  for (const method of ['POST', 'DELETE', 'OPTIONS', 'post']) {
    assert.equal(isMcpTransportRequest(method, MCP_POST_ACCEPT), true, method);
    assert.equal(isMcpTransportRequest(method, null), true, `${method} without Accept`);
  }
});

test("a GET is transport traffic only when it asks for the client's event stream", () => {
  assert.equal(isMcpTransportRequest('GET', 'text/event-stream'), true);
  assert.equal(isMcpTransportRequest('GET', MCP_POST_ACCEPT), true);
  assert.equal(isMcpTransportRequest('GET', 'TEXT/Event-Stream; q=0.5'), true);
});

test('a GET for the page is not transport traffic', () => {
  for (const accept of [CHROME_ACCEPT, 'text/markdown', '*/*', 'text/*', '', null]) {
    assert.equal(isMcpTransportRequest('GET', accept), false, `Accept: ${accept}`);
  }
  // Explicitly refused is not asked for.
  assert.equal(isMcpTransportRequest('GET', 'text/event-stream;q=0, text/html'), false);
});

test('HEAD stays with the page', () => {
  assert.equal(isMcpTransportRequest('HEAD', 'text/event-stream'), false);
});
