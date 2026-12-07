import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasRecordShareFields,
  readRecordShareFields,
  SHARE_IMAGE_MAX_BYTES,
} from '@/utils/recordShareFields';

const blob = (cid: string, mimeType = 'image/jpeg', size = 150_000) => ({
  $type: 'blob',
  ref: { $link: cid },
  mimeType,
  size,
});

test('reads a saved view shaped like terrain-viewer’s', () => {
  const fields = readRecordShareFields({
    $type: 'com.example.view',
    title: 'Hillshade + Slope + LRM',
    params: { zoom: '8.31' },
    thumbnail: blob('bafkthumb'),
  });
  assert.deepEqual(fields, {
    title: 'Hillshade + Slope + LRM',
    image: { cid: 'bafkthumb', mimeType: 'image/jpeg' },
  });
  assert.equal(hasRecordShareFields(fields), true);
});

test('collapses whitespace and drops empty or non-string text', () => {
  assert.deepEqual(readRecordShareFields({ title: '  Two\n\nlines  ', description: '   ' }), {
    title: 'Two lines',
  });
  assert.deepEqual(readRecordShareFields({ title: 42, description: { text: 'nested' } }), {});
});

test('only top-level fields count', () => {
  assert.deepEqual(readRecordShareFields({ target: { title: 'Not mine' } }), {});
});

test('takes thumbnail, then image, then thumb', () => {
  const all = { thumbnail: blob('a'), image: blob('b'), thumb: blob('c') };
  assert.equal(readRecordShareFields(all).image?.cid, 'a');
  assert.equal(readRecordShareFields({ image: blob('b'), thumb: blob('c') }).image?.cid, 'b');
  assert.equal(readRecordShareFields({ thumb: blob('c') }).image?.cid, 'c');
});

test('skips an image the card cannot draw and falls through to the next field', () => {
  const fields = readRecordShareFields({
    thumbnail: blob('webp', 'image/webp'),
    image: blob('png', 'image/png'),
  });
  assert.equal(fields.image?.cid, 'png');
});

test('ignores non-image blobs, oversized blobs and plain URLs', () => {
  assert.equal(readRecordShareFields({ thumbnail: blob('vid', 'video/mp4') }).image, undefined);
  assert.equal(
    readRecordShareFields({ thumbnail: blob('big', 'image/jpeg', SHARE_IMAGE_MAX_BYTES + 1) }).image,
    undefined,
  );
  assert.equal(readRecordShareFields({ image: 'https://example.com/a.jpg' }).image, undefined);
});

test('accepts the legacy inline-cid blob shape', () => {
  assert.deepEqual(readRecordShareFields({ thumb: { cid: 'bafklegacy', mimeType: 'image/gif' } }).image, {
    cid: 'bafklegacy',
    mimeType: 'image/gif',
  });
});

test('non-objects read as nothing', () => {
  for (const value of [null, undefined, 'title', 7, ['title']]) {
    assert.deepEqual(readRecordShareFields(value), {});
  }
  assert.equal(hasRecordShareFields({}), false);
});
