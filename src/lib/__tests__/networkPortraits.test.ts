import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildView, parseGraph } from '../networkGraph';
import { ancestorOf, communityLevels } from '../networkCommunities';
import { groupKey, parsePortraits, portraitOf, type Portrait } from '../networkPortraits';

const portrait = (label: string, extra: Partial<Portrait> = {}): Portrait => ({
  label,
  level: 0,
  size: 3,
  versus: 'the rest of the map',
  versusSize: 5,
  activity: [{ label: 'Posts a day', mine: 2, rest: 4, z: -3.1, unit: 'rate' }],
  keep: [{ what: 'replies', own: 0.4, fromRest: 0.1 }],
  topics: [{ topic: 'ai', mine: 0.2, rest: 0.1, z: 1 }],
  tone: { accounts: 3, posts: 60, warmth: { mine: 0.3, lo: 0.1, hi: 0.5, rest: 0, z: 2 }, valence: { mine: 0.2, lo: 0, hi: 0.4, rest: 0.1, z: 1 } },
  follows: [
    { handle: 'someone.example', followers: 1200, mine: 0.6, rest: 0.2 },
    { handle: null, followers: 80, mine: 0.5, rest: 0.1 },
  ],
  words: ['atproto'],
  domains: [],
  apps: [{ name: 'Tangled', mine: 0.5, rest: 0.2 }],
  standouts: [],
  ...extra,
});

test('a group key ignores the order of the members and changes with any one of them', () => {
  const key = groupKey('full', ['did:plc:b', 'did:plc:a', 'did:plc:c']);
  assert.equal(key, groupKey('full', ['did:plc:a', 'did:plc:b', 'did:plc:c']));
  assert.match(key, /^full:3:[0-9a-f]{8}$/);
  assert.notEqual(key, groupKey('core', ['did:plc:a', 'did:plc:b', 'did:plc:c']), 'another view');
  assert.notEqual(key, groupKey('full', ['did:plc:a', 'did:plc:b', 'did:plc:d']), 'one account swapped');
  assert.notEqual(key, groupKey('full', ['did:plc:a', 'did:plc:b']), 'one account fewer');
});

test('a portraits file is checked, and a bad portrait costs only itself', () => {
  assert.equal(parsePortraits(null), null);
  assert.equal(parsePortraits({ sample: 'x' }), null);
  const good = groupKey('full', ['did:plc:a', 'did:plc:b', 'did:plc:c']);
  const file = parsePortraits({
    sample: 'x',
    gathered: '2026-12-19',
    days: 90,
    notes: [['Data', 'Read from public endpoints.']],
    portraits: { [good]: portrait('A'), bad: { ...portrait('B'), tone: { accounts: 'many' } }, worse: 7 },
  });
  assert.ok(file);
  assert.deepEqual(Object.keys(file.portraits), [good]);
  assert.equal(file.min, 12, 'the default when the file does not say');
  assert.deepEqual(file.notes, [['Data', 'Read from public endpoints.']]);
  assert.equal(portraitOf(file, 'full', ['did:plc:c', 'did:plc:a', 'did:plc:b'])?.label, 'A');
  assert.equal(portraitOf(file, 'full', ['did:plc:a', 'did:plc:b']), null);
  assert.equal(portraitOf(null, 'full', ['did:plc:a']), null);
  // A portrait without tone ratings is still a portrait.
  assert.ok(parsePortraits({ sample: 'x', gathered: '', days: 90, portraits: { k: portrait('C', { tone: null }) } })?.portraits.k);
});

test('the built-in portraits match the communities the explorer finds, and name no one they should not', () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../../public/samples/graph/${name}`, import.meta.url), 'utf8'));
  const sample = parseGraph(read('simcluster.json'));
  const file = parsePortraits(read('simcluster-portraits.json'));
  assert.ok(file);
  const raw = read('simcluster-portraits.json');
  assert.equal(Object.keys(file.portraits).length, Object.keys(raw.portraits).length, 'every portrait checks out');

  // Every community the explorer can show, on every level it offers, by key.
  const found = new Map<string, { label: string; size: number }>();
  for (const data of sample.views) {
    const view = buildView(sample, data.id);
    const levels = communityLevels(view, 2);
    const deepest = levels.length - 1;
    levels.forEach((level, at) => {
      level.clusters.forEach((label, c) => {
        const dids = view.ids.flatMap((id, pos) => (ancestorOf(levels, deepest, levels[deepest].cluster[pos], at) === c ? [sample.nodes[id].did] : []));
        found.set(groupKey(data.id, dids), { label, size: dids.length });
      });
    });
  }
  for (const [key, p] of Object.entries(file.portraits)) {
    const group = found.get(key);
    assert.ok(group, `${key} (${p.label}) is a community the explorer finds; rebuild the portraits if the communities changed`);
    assert.equal(group.label, p.label);
    assert.equal(group.size, p.size);
    assert.ok(p.size >= file.min);
  }
  // The file's own communities all have one.
  for (const data of sample.views) {
    const view = buildView(sample, data.id);
    for (let c = 0; c < view.clusters.length; c++) {
      const dids = view.ids.flatMap((id, pos) => (view.cluster[pos] === c ? [sample.nodes[id].did] : []));
      assert.ok(portraitOf(file, data.id, dids), `${data.id} ${view.clusters[c]} has a portrait`);
    }
  }

  // Group figures only: no account in the sample is named, and no small outside account is.
  const text = JSON.stringify(raw);
  for (const node of sample.nodes) assert.ok(!text.includes(node.did), 'no DID from the sample');
  const handles = new Set(sample.nodes.map((n) => n.handle));
  for (const p of Object.values(file.portraits)) {
    for (const f of p.follows) {
      if (f.handle) assert.ok(f.followers >= 500 && !handles.has(f.handle), `${f.handle} may be named`);
    }
  }
});
