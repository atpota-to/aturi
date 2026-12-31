import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  allLinks,
  areLinked,
  badgesShown,
  blockedPairs,
  blockMonth,
  blocksBetween,
  blocksView,
  blockWay,
  blockYears,
  buildView,
  clusterAnchors,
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
  viewBlocks,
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

test('finer communities tile their parent’s ground', () => {
  const broad = buildView(toy(), 'all');
  // A split in two (a and b, then c); B left whole.
  const view = { ...broad, cluster: [0, 0, 1, 2, 2, 2], clusters: ['A1', 'A2', 'B'] };
  const paths = territories(view, [0, 0, 1]);
  assert.equal(paths.length, 3);
  paths.forEach((d) => assert.ok(d.length > 0));
  for (const d of paths.slice(0, 2)) {
    const xs = [...d.matchAll(/[ML]([-\d.]+),/g)].map((m) => Number(m[1]));
    assert.ok(Math.max(...xs) < view.x[3], 'a part of A stays on A’s ground');
  }
  assert.equal(paths[2], territories(broad)[1], 'a community left whole holds the same ground as before');
});

test('badges: above the middle of a community, or on its thickest spot, and only where there is room', () => {
  const view = buildView(toy(), 'all');
  const middle = clusterAnchors(view);
  assert.equal(middle[1].y, Math.min(view.y[3], view.y[4], view.y[5]), 'above its highest account');
  const peak = clusterAnchors(view, true);
  // B's two accounts together outweigh its stray one.
  assert.ok([3, 4].some((i) => peak[1].x === view.x[i] && peak[1].y === view.y[i]));
  // Zoomed far out the two badges overlap, and the larger community's is kept; zoomed in both show.
  const both = [{ x: 500, y: 100 }, { x: 505, y: 100 }];
  assert.equal(badgesShown(view, both, 0.01).length, 1);
  assert.deepEqual(badgesShown(view, both, 10), [0, 1]);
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

/**
 * The toy graph with blocks: alice and dan block each other across the two
 * communities; bob blocks carol, though the two are linked; erin blocks
 * frank, undated; and carol blocks erin only through a list.
 */
function toyBlocks(): GraphSample {
  return {
    ...toy(),
    blocks: {
      gathered: '2026-02-01',
      out: [[3], [2], [], [0], [5], []],
      when: [['2026-03'], ['2026-05'], [], ['2025-11'], [''], []],
      lists: [[], [], [4], [], [], []],
    },
  };
}

test('parseGraph checks a file\'s blocks against its accounts', () => {
  assert.equal(parseGraph(toyBlocks()).blocks?.out.length, 6);
  const short = toyBlocks();
  short.blocks!.out.pop();
  assert.throws(() => parseGraph(short), /blocks do not match the accounts/);
  const self = toyBlocks();
  self.blocks!.out[2] = [2];
  assert.throws(() => parseGraph(self), /account 2 has a block that is not on another account/);
  const listed = toyBlocks();
  listed.blocks!.lists![0] = [9];
  assert.throws(() => parseGraph(listed), /account 0 has a block/);
  const undated = toyBlocks();
  undated.blocks!.when![0] = [];
  assert.throws(() => parseGraph(undated), /blocks are not all dated/);
});

test('a view\'s blocks: who blocks whom inside it, each way and through lists', () => {
  const sample = toyBlocks();
  assert.equal(viewBlocks(toy(), buildView(toy(), 'all')), null);
  const all = viewBlocks(sample, buildView(sample, 'all'))!;
  assert.deepEqual([all.count, all.pairs, all.mutual, all.listed], [4, 3, 1, 1]);
  assert.deepEqual(all.out, [[3], [2], [], [0], [5], []]);
  assert.deepEqual(all.in, [[3], [], [1], [0], [], [4]]);
  assert.deepEqual(all.listIn[4], [2]);
  // The view without frank has no block on him.
  const linked = viewBlocks(sample, buildView(sample, 'linked'))!;
  assert.deepEqual([linked.count, linked.pairs, linked.mutual], [3, 2, 1]);

  assert.equal(blockWay(all, 0, 3), 'both');
  assert.equal(blockWay(all, 1, 2), 'out');
  assert.equal(blockWay(all, 2, 1), 'in');
  assert.equal(blockWay(all, 2, 4), 'list');
  assert.equal(blockWay(all, 4, 2), 'list');
  assert.equal(blockWay(all, 0, 1), null);
});

test('blocksView is the same map with blocks for links', () => {
  const sample = toyBlocks();
  const view = buildView(sample, 'all');
  const blocks = viewBlocks(sample, view)!;
  const drawn = blocksView(view, blocks);
  assert.deepEqual([drawn.x, drawn.y, drawn.ids], [view.x, view.y, view.ids], 'nobody moves');
  assert.deepEqual(drawn.degree, [1, 0, 1, 1, 0, 1], 'how many block each');
  assert.deepEqual(drawn.adj, [[3], [2], [1], [0], [5], [4]], 'joined either way; a list block is not a line');
  assert.equal(drawn.links, 3);
  assert.ok(drawn.r[0] > drawn.r[1], 'wider the more it is blocked');
  // The search then puts the blocked ahead of the merely linked.
  assert.deepEqual(searchNodes(sample, drawn, 'example').slice(0, 4), [0, 2, 3, 5]);
});

test('what the blocks show: between communities, over the years, and inside a crowd', () => {
  const sample = toyBlocks();
  const view = buildView(sample, 'all');
  const blocks = viewBlocks(sample, view)!;
  // Three accounts a side: six ways to block inside a community, nine across.
  assert.deepEqual(blocksBetween(view, blocks), [
    { from: 0, to: 0, count: 1, possible: 6 },
    { from: 1, to: 1, count: 1, possible: 6 },
    { from: 0, to: 1, count: 1, possible: 9 },
    { from: 1, to: 0, count: 1, possible: 9 },
  ]);
  assert.equal(blockMonth(sample, view, 0, 3), '2026-03');
  assert.equal(blockMonth(sample, view, 3, 0), '2025-11');
  assert.equal(blockMonth(sample, view, 4, 5), '', 'undated');
  assert.equal(blockMonth(sample, view, 0, 1), '', 'no block');
  assert.deepEqual(blockYears(sample, view, blocks), [
    { year: '2025', count: 1 },
    { year: '2026', count: 2 },
  ]);
  // Each pair once, the ones with the most links in common first: carol is linked to alice and to dan.
  assert.deepEqual(blockedPairs(view, blocks), [
    { from: 0, to: 3, both: true, common: 1, linked: false },
    { from: 1, to: 2, both: false, common: 1, linked: true },
    { from: 4, to: 5, both: false, common: 0, linked: false },
  ]);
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

test('the built-in sample carries its blocks', () => {
  const sample = parseGraph(JSON.parse(readFileSync(new URL('../../../public/samples/graph/simcluster.json', import.meta.url), 'utf8')));
  const data = sample.blocks!;
  assert.match(data.gathered, /^\d{4}-\d{2}-\d{2}$/);
  const full = buildView(sample, 'full');
  const blocks = viewBlocks(sample, full)!;
  assert.equal(blocks.count, data.out.reduce((sum, list) => sum + list.length, 0));
  assert.equal(blocks.pairs + blocks.mutual, blocks.count);
  assert.ok(blocks.count > 1000 && blocks.mutual > 0 && blocks.listed > 0);
  for (const month of data.when!.flat()) assert.match(month, /^(\d{4}-\d{2})?$/);
  // A block through a list is listed only where there is no direct one.
  data.lists!.forEach((list, i) => assert.ok(list.every((j) => !data.out[i].includes(j))));
  // The core view holds a part of them, and the drawing keeps its accounts.
  const core = buildView(sample, 'core');
  const inCore = viewBlocks(sample, core)!;
  assert.ok(inCore.count > 0 && inCore.count < blocks.count);
  assert.equal(blocksView(core, inCore).ids.length, 229);
});
