import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewDid, previewFor } from '../previewExtractors';

const DID = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa';
const handleOf = (did: string) => (did === DID ? 'alice.example' : null);

test('a subject reads as the record has it when nothing names it', () => {
  assert.equal(previewFor({ subject: DID }), DID);
  assert.equal(previewFor({ subject: DID }, () => null), DID);
  assert.equal(previewFor({ subject: { uri: `at://${DID}/a.b.c/1` } }), `at://${DID}/a.b.c/1`);
});

test('a DID subject reads as its handle, and an AT URI keeps its path', () => {
  assert.equal(previewFor({ subject: DID }, handleOf), '@alice.example');
  assert.equal(previewFor({ subject: { did: DID } }, handleOf), '@alice.example');
  assert.equal(
    previewFor({ subject: { uri: `at://${DID}/app.bsky.feed.post/3kabc` } }, handleOf),
    'at://alice.example/app.bsky.feed.post/3kabc',
  );
  // A list of accounts blocked: the subject is the list, under its owner.
  assert.equal(
    previewFor({ subject: `at://${DID}/app.bsky.graph.list/3kabc` }, handleOf),
    'at://alice.example/app.bsky.graph.list/3kabc',
  );
});

test("a record's own words are never renamed", () => {
  assert.equal(previewFor({ text: DID, subject: DID }, handleOf), DID);
  assert.equal(previewDid({ text: DID, subject: DID }), null);
});

test('previewDid finds the account in a subject, and only there', () => {
  assert.equal(previewDid({ subject: DID }), DID);
  assert.equal(previewDid({ subject: { uri: `at://${DID}/a.b.c/1` } }), DID);
  assert.equal(previewDid({ subject: 'did:web:example.com' }), 'did:web:example.com');
  assert.equal(previewDid({ subject: 'at://alice.example/a.b.c/1' }), null);
  assert.equal(previewDid({ subject: `https://example.com/${DID}` }), null);
  assert.equal(previewDid({ subject: 'a mail’s subject line' }), null);
  assert.equal(previewDid({ createdAt: '2026-01-01T00:00:00Z' }), null);
  assert.equal(previewDid(null), null);
});
