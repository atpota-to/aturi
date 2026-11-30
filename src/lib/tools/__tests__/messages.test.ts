import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CarError, createCarReader } from '@/lib/tools/car';
import { RepoError } from '@/lib/tools/carRepo';
import {
  FinalError,
  accountNotFound,
  asSentence,
  isRetryable,
  notAHandleOrDid,
  statusLine,
} from '@/lib/tools/messages';
import { parseFeedInput } from '@/lib/tools/feed';
import { parsePostInput } from '@/lib/tools/post';
import { parseShadowbanInput } from '@/lib/tools/shadowban';
import { parseSubjectInput } from '@/lib/tools/labels';

test('an account that cannot be found reads the same in every tool', () => {
  assert.equal(
    accountNotFound('alice.example.com'),
    '“alice.example.com” does not resolve to an account. Check the spelling, or use its DID.',
  );
  assert.equal(
    accountNotFound('did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'),
    '“did:plc:aaaaaaaaaaaaaaaaaaaaaaaa” does not resolve to an account. Check that the DID is complete.',
  );
});

test('input that is not an account is refused in the same words everywhere', () => {
  const words = notAHandleOrDid('hello world');
  assert.equal(words, '“hello world” is not a handle or a DID.');
  const reason = (input: { ok: boolean; reason?: string }) => (input.ok ? null : input.reason);
  assert.equal(reason(parseSubjectInput('at://hello world/app.bsky.feed.post/1')), words);
  assert.equal(reason(parseShadowbanInput('at://hello world/app.bsky.feed.post/1')), words);
  assert.equal(reason(parseFeedInput('at://hello world/app.bsky.feed.generator/x')), words);
  assert.equal(reason(parsePostInput('at://hello world/app.bsky.feed.post/1')), words);
});

test('what cannot change on a second try is not offered one', () => {
  assert.equal(isRetryable(new Error('The AppView did not answer. Try again in a moment.')), true);
  assert.equal(isRetryable(new FinalError(accountNotFound('alice.example.com'))), false);
  // A file that is not a CAR, or not a repository, stays that way.
  assert.equal(isRetryable(new CarError('The file is empty.')), false);
  assert.equal(isRetryable(new RepoError('The commit is not in the file.')), false);
  assert.throws(
    () => createCarReader(new Uint8Array([0x40, 1, 2])),
    (err: unknown) =>
      err instanceof CarError &&
      err.message === 'This does not look like a CAR file: its header could not be read (the header is longer than the file).',
  );
});

test('small wording helpers', () => {
  assert.equal(asSentence('The file ends where a length should be'), 'The file ends where a length should be.');
  assert.equal(asSentence('It ended. '), 'It ended.');
  assert.equal(statusLine(429), '429 Too Many Requests');
  assert.equal(statusLine(418), '418');
});
