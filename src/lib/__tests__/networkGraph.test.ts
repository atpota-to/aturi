import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  allLinks,
  areLinked,
  buildView,
  clusterMembers,
  dotGrowth,
  facetCounts,
  facetShare,
  findNode,
  fitTransform,
  labelPlan,
  linkPath,
  nearestLinks,
  nodeAt,
  nodeNamed,
  parseGraph,
  pathBetween,
  searchNodes,
  sharedLinks,
  territories,
  viewFor,
  type GraphSample,
} from '../networkGraph';

/**
 * Six accounts in two communities: a, b, c all linked to each other on the
 * left; d, e linked on the right; c–d the one link across; f linked to
 * nobody. The second view leaves f out.
 */
function toy(): GraphSample {
  return {
    id: 'toy',
    title: 'Toy',
    gathered: '2026-01-01',
    summary: '',
    link: { one: 'mutual', many: 'mutuals', sentence: 'follow each other' },
    highlights: [],
    facets: [
      { key: 'kind', label: 'Kind', share: 'apart', values: [{ label: 'Own' }, { label: 'Shared', muted: true }] },
      { key: 'host', label: 'Host', list: true, values: [{ label: 'one.example' }, { label: 'two.example' }] },
    ],
    nodes: [
      { did: 'did:plc:a', handle: 'alice.example', f: [0, 0] },
      { did: 'did:plc:b', handle: 'bob.example', f: [1, 1] },
      { did: 'did:plc:c', handle: 'carol.example', f: [1, 1] },
      { did: 'did:plc:d', handle: 'dan.example', f: [0, 0] },
      { did: 'did:plc:e', handle: 'erin.alice.example', f: [1, 1] },
      { did: 'did:plc:f', handle: 'frank.example', f: [1, 1] },
    ],
    views: [
      { id: 'all', label: 'All', nodes: null, x: [-1, -0.95, -0.9, 0.95, 1, 0], y: [0, 0.03, -0.03, 0, 0.03, 0.4], c: [0, 0, 0, 1, 1, 1], clusters: ['A', 'B'] },
      { id: 'linked', label: 'Linked', nodes: [0, 1, 2, 3, 4], x: [-1, -0.95, -0.9, 0.95, 1], y: [0, 0.03, -0.03, 0, 0.03], c: [0, 0, 0, 1, 1], clusters: ['A', 'B'] },
    ],
    links: [[1, 2], [2], [3], [4], [], []],
    notes: [],
  };
}

test('parseGraph accepts a well-formed file and says what is wrong with a broken one', () => {
  assert.equal(parseGraph(toy()).nodes.length, 6);
  assert.throws(() => parseGraph(null), /not an object/);
  const backward = toy();
  backward.links[3] = [1];
  assert.throws(() => parseGraph(backward), /account 3 has a link that is not to a later account/);
  const dangling = toy();
  dangling.links[0] = [9];
  assert.throws(() => parseGraph(dangling), /account 0/);
  const unplaced = toy();
  unplaced.views[1].x.pop();
  assert.throws(() => parseGraph(unplaced), /view linked does not place every account/);
  const unknownValue = toy();
  unknownValue.nodes[2].f = [5, 0];
  assert.throws(() => parseGraph(unknownValue), /unknown kind/);
});

test('buildView keeps only the links inside the view, both ways, most linked first', () => {
  const view = buildView(toy(), 'all');
  assert.equal(view.links, 5);
  assert.deepEqual(view.degree, [2, 2, 3, 2, 1, 0]);
  // c has the most links, so it leads a's and b's lists.
  assert.deepEqual(view.adj[0], [2, 1]);
  assert.deepEqual(view.adj[5], []);
  assert.ok(view.r[2] > view.r[4] && view.r[4] > view.r[5], 'more links, wider dot');

  const linked = buildView(toy(), 'linked');
  assert.deepEqual(linked.ids, [0, 1, 2, 3, 4]);
  assert.equal(linked.links, 5);
  assert.equal(buildView(toy(), 'nope').id, 'all', 'an unknown view falls back to the first');
});

test('buildView fits the drawing box, keeps left and right, and gives the same drawing twice', () => {
  const view = buildView(toy(), 'all');
  assert.equal(view.width, 1000);
  view.x.forEach((x) => assert.ok(x >= 0 && x <= view.width));
  view.y.forEach((y) => assert.ok(y >= 0 && y <= view.height));
  assert.ok(view.x[0] < view.x[2] && view.x[2] < view.x[3] && view.x[3] < view.x[4]);
  assert.deepEqual(buildView(toy(), 'all').x, view.x);
});

test('links between accounts: direct, shared, and by a chain', () => {
  const view = buildView(toy(), 'all');
  assert.equal(areLinked(view, 0, 1), true);
  assert.equal(areLinked(view, 0, 3), false);
  assert.deepEqual(sharedLinks(view, 0, 1), [2]);
  assert.deepEqual(sharedLinks(view, 0, 4), []);
  assert.deepEqual(pathBetween(view, 0, 4), [0, 2, 3, 4]);
  assert.deepEqual(pathBetween(view, 1, 1), [1]);
  assert.equal(pathBetween(view, 0, 5), null, 'nothing joins an account with no links');
});

test('allLinks lists each link once; nearestLinks keeps the closest per account', () => {
  const view = buildView(toy(), 'all');
  assert.equal(allLinks(view).length, 5);
  const near = nearestLinks(view, 1);
  assert.ok(near.length >= 2 && near.length <= 5);
  const keys = near.map(([a, b]) => [Math.min(a, b), Math.max(a, b)].join('-'));
  assert.equal(new Set(keys).size, keys.length, 'no pair twice');
  // d's nearest link is e, not c across the map.
  assert.ok(keys.includes('3-4'));
  assert.match(linkPath(view, [[0, 1]]), /^M[\d.]+,[\d.]+L[\d.]+,[\d.]+$/);
});

test('territories give each community its own ground', () => {
  const view = buildView(toy(), 'all');
  const paths = territories(view);
  assert.equal(paths.length, 2);
  for (const d of paths) assert.match(d, /^M[-\d.]+,[-\d.]+L.*Z$/);
  // Community A's accounts are all on the left; its territory stays there.
  const xs = [...paths[0].matchAll(/[ML]([-\d.]+),/g)].map((m) => Number(m[1]));
  assert.ok(Math.max(...xs) < view.x[3], 'A does not reach B’s accounts');
  // B has two accounts together and a stray one: an island each.
  assert.equal(paths[1].split('Z').length - 1, 2);
});

test('search ranks an exact handle, then a prefix, then the most linked', () => {
  const sample = toy();
  const view = buildView(sample, 'all');
  const handles = (list: number[]) => list.map((pos) => sample.nodes[view.ids[pos]].handle);
  assert.deepEqual(handles(searchNodes(sample, view, '@alice')), ['alice.example', 'erin.alice.example']);
  assert.deepEqual(handles(searchNodes(sample, view, 'ALICE.EXAMPLE')), ['alice.example', 'erin.alice.example']);
  // Every handle holds "example"; carol has the most links.
  assert.equal(handles(searchNodes(sample, view, 'example', 1))[0], 'carol.example');
  assert.deepEqual(handles(searchNodes(sample, view, 'did:plc:d')), ['dan.example']);
  assert.deepEqual(searchNodes(sample, view, '  '), []);
  assert.equal(findNode(sample, view, '@dan.example'), 3);
  assert.equal(findNode(sample, view, 'did:plc:e'), 4);
  assert.equal(findNode(sample, buildView(sample, 'linked'), 'frank.example'), -1, 'not in this view');
});

test('the view drawn is the one asked for, unless the account asked for is only in another', () => {
  const sample = toy();
  assert.equal(nodeNamed(sample, '@Frank.example'), 5);
  assert.equal(nodeNamed(sample, 'nobody.example'), -1);
  assert.equal(viewFor(sample, '', ''), 'all');
  assert.equal(viewFor(sample, 'linked', ''), 'linked');
  assert.equal(viewFor(sample, 'linked', 'alice.example'), 'linked');
  assert.equal(viewFor(sample, 'linked', 'frank.example'), 'all', 'frank is only in the first view');
  assert.equal(viewFor(sample, 'linked', 'nobody.example'), 'linked', 'an unknown account changes nothing');
  assert.equal(viewFor(sample, 'nope', ''), 'all');
});

test('facet counts, the share outside the muted value, and communities by links', () => {
  const sample = toy();
  const view = buildView(sample, 'all');
  assert.deepEqual(facetCounts(sample, view, 0), [2, 4]);
  assert.deepEqual(facetCounts(sample, view, 0, [0, 1, 2]), [1, 2]);
  assert.equal(facetShare(sample.facets[0], [1, 3]), 25);
  assert.equal(facetShare(sample.facets[0], [0, 0]), null);
  assert.deepEqual(clusterMembers(view), [[2, 0, 1], [3, 4, 5]]);
});

test('the window: fit, hit-testing and labels that keep off each other', () => {
  const sample = toy();
  const view = buildView(sample, 'all');
  const t = fitTransform(view, 800, 600);
  assert.ok(Math.abs(t.k - (800 - 24) / view.width) < 1e-9, 'the width is what binds');
  assert.ok(t.y > 0, 'centred down the box');
  assert.ok(dotGrowth(4) > dotGrowth(1) && dotGrowth(4) < 4, 'dots grow slower than the map');

  assert.equal(nodeAt(view, view.x[3], view.y[3], 2), 3);
  assert.equal(nodeAt(view, view.x[3] + 300, view.y[3] + 300, 10), -1);

  const labels = labelPlan(sample, view, t.k, 1, 10);
  assert.ok(labels.length >= 3);
  // a, b and c sit within a name's width of each other: c, the most
  // linked, is named, and not all three.
  assert.ok(labels.some((l) => l.text === 'carol.example'));
  assert.ok(labels.filter((l) => [0, 1, 2].includes(l.pos)).length < 3);
  // The picked account is named whatever it runs into, and first.
  assert.equal(labelPlan(sample, view, t.k, 1, 10, [1])[0].text, 'bob.example');
  assert.deepEqual(labelPlan(sample, view, t.k, 1, 0), []);
  // A name at the drawing's right-hand edge is set to the left of its dot.
  assert.equal(labels.find((l) => l.text === 'carol.example')?.left, false);
  assert.equal(labelPlan(sample, view, t.k, 1, 10, [4])[0].left, true);
});

test('the built-in sample is a graph the explorer can draw', () => {
  const sample = parseGraph(JSON.parse(readFileSync(new URL('../../../public/samples/graph/simcluster.json', import.meta.url), 'utf8')));
  assert.equal(sample.nodes.length, 537);
  const core = buildView(sample, 'core');
  const full = buildView(sample, 'full');
  assert.equal(core.ids.length, 229);
  assert.equal(full.ids.length, 537);
  assert.equal(full.links, 28045);
  assert.deepEqual(core.clusters, ['A', 'B']);
  assert.deepEqual(full.clusters, ['A', 'B', 'C']);
  assert.equal(new Set(sample.nodes.map((n) => n.did)).size, 537, 'no account twice');
  // The headline the sample opens on, from its own rows.
  const hosting = sample.facets.findIndex((f) => f.key === 'hosting');
  const share = facetShare(sample.facets[hosting], facetCounts(sample, core, hosting));
  assert.equal(share?.toFixed(1), '31.4');
  assert.equal(sample.highlights[0].value, '31.4%');
  for (const d of territories(full)) assert.ok(d.length > 0);
});
