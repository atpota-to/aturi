import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildView, parseGraph } from '../networkGraph';
import {
  ancestorOf,
  communityLevels,
  groupDensity,
  louvain,
  MIN_GROUP,
  modularity,
  splitLinks,
  subgraph,
  type Adjacency,
} from '../networkCommunities';

/** Adjacency lists for a graph given as pairs, each link listed from both ends. */
function graph(n: number, pairs: readonly [number, number][]): number[][] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of pairs) {
    adj[a].push(b);
    adj[b].push(a);
  }
  return adj;
}

/** Every pair among the given nodes. */
const clique = (nodes: readonly number[]): [number, number][] =>
  nodes.flatMap((a, i) => nodes.slice(i + 1).map((b) => [a, b] as [number, number]));
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** Whether two partitions put the same nodes together, whatever the groups are numbered. */
function sameGroups(a: readonly number[], b: readonly number[]) {
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if ((a[i] === a[j]) !== (b[i] === b[j])) return false;
  return true;
}

test('louvain finds two cliques joined by one link, the same way every time', () => {
  const adj = graph(10, [...clique(range(0, 5)), ...clique(range(5, 10)), [4, 5]]);
  const comm = louvain(adj);
  assert.deepEqual(comm, [0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  assert.deepEqual(louvain(adj), comm);
  for (let seed = 1; seed < 8; seed++) assert.ok(sameGroups(louvain(adj, seed), comm), `seed ${seed}`);
});

test('louvain finds each clique in a ring of six', () => {
  const pairs: [number, number][] = [];
  for (let k = 0; k < 6; k++) {
    pairs.push(...clique(range(k * 5, k * 5 + 5)));
    pairs.push([k * 5 + 4, ((k + 1) % 6) * 5]);
  }
  const comm = louvain(graph(30, pairs));
  assert.equal(Math.max(...comm) + 1, 6);
  for (let k = 0; k < 6; k++) assert.equal(new Set(comm.slice(k * 5, k * 5 + 5)).size, 1, `clique ${k} stays together`);
});

test('louvain numbers groups by size and puts a graph with no links in one group', () => {
  // A clique of six, then one of four.
  const comm = louvain(graph(10, [...clique(range(0, 4)), ...clique(range(4, 10)), [3, 4]]));
  assert.deepEqual(comm, [1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(louvain(graph(4, [])), [0, 0, 0, 0]);
});

test('modularity: two triangles joined by one link', () => {
  const adj = graph(6, [...clique([0, 1, 2]), ...clique([3, 4, 5]), [2, 3]]);
  // Each triangle holds 3 of the 7 links and half the degree: 2 × (3/7 − 1/4).
  assert.ok(Math.abs(modularity(adj, [0, 0, 0, 1, 1, 1]) - (6 / 7 - 0.5)) < 1e-12);
  assert.ok(Math.abs(modularity(adj, [0, 0, 0, 0, 0, 0])) < 1e-12, 'one group is no better than chance');
  assert.equal(modularity(graph(3, []), [0, 1, 2]), 0);
});

test('splitLinks keeps the best run and says how firm each group is', () => {
  const adj = graph(12, [...clique(range(0, 6)), ...clique(range(6, 12)), [5, 6]]);
  const split = splitLinks(adj);
  assert.ok(sameGroups(split.comm, [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]));
  assert.deepEqual(split.firmness, [1, 1], 'every run finds the same two cliques');
  assert.ok(Math.abs(split.q - modularity(adj, split.comm)) < 1e-12);
});

test('splitLinks folds groups smaller than the least into a neighbour', () => {
  // Two cliques of six, and a triangle hanging off the first by one link.
  const adj = graph(15, [...clique(range(0, 6)), ...clique(range(6, 12)), [5, 6], ...clique([12, 13, 14]), [12, 0]]);
  assert.equal(new Set(louvain(adj)).size, 3, 'Louvain alone keeps the triangle apart');
  const { comm } = splitLinks(adj);
  const sizes = new Map<number, number>();
  comm.forEach((c) => sizes.set(c, (sizes.get(c) ?? 0) + 1));
  assert.equal(sizes.size, 2);
  for (const [, n] of sizes) assert.ok(n >= MIN_GROUP, `no group under ${MIN_GROUP}`);
  for (const pos of [12, 13, 14]) assert.equal(comm[pos], comm[0], 'the triangle joins the clique it is linked to');
});

test('subgraph renumbers the links among some nodes', () => {
  const adj = graph(5, [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
  ]);
  assert.deepEqual(subgraph(adj, [1, 2, 4]), [[1], [0], []]);
});

/**
 * A view as communityLevels reads it: community A of four cliques of six
 * (two pairs of cliques, each pair closely joined, the pairs loosely), and
 * community B of eight accounts, too few to split.
 *
 * Twelve links join the cliques of a pair: enough that, among all 24, the
 * pair is better as one group, and few enough that, among its own 12, two
 * groups fit better than one.
 */
function nested(): { adj: Adjacency; cluster: number[]; clusters: string[] } {
  const pairs: [number, number][] = [];
  for (let k = 0; k < 4; k++) pairs.push(...clique(range(k * 6, k * 6 + 6)));
  for (const [a, b] of [
    [0, 6],
    [12, 18],
  ]) {
    for (let i = 0; i < 6; i++) pairs.push([a + i, b + i], [a + i, b + ((i + 1) % 6)]);
  }
  // One link joins the two halves.
  pairs.push([5, 17]);
  pairs.push(...clique(range(24, 32)), [23, 24]);
  return { adj: graph(32, pairs), cluster: [...range(0, 24).map(() => 0), ...range(24, 32).map(() => 1)], clusters: ['A', 'B'] };
}

test('communityLevels splits each community inside itself and names the parts after it', () => {
  const view = nested();
  const levels = communityLevels(view, 2);
  assert.equal(levels.length, 3);
  assert.deepEqual(levels[0].clusters, ['A', 'B']);
  assert.deepEqual(levels[0].firmness, [null, null], 'the file’s own communities were never split out of anything');

  const [, finer, finest] = levels;
  assert.deepEqual(finer.clusters, ['A1', 'A2', 'B']);
  assert.deepEqual(finer.parent, [0, 0, 1]);
  assert.deepEqual(finer.whole, [false, false, true], 'B, eight accounts, carries over whole');
  assert.equal(new Set(finer.cluster.slice(0, 12)).size, 1, 'the first two cliques stay together');
  assert.equal(new Set(finer.cluster.slice(12, 24)).size, 1);
  assert.notEqual(finer.cluster[0], finer.cluster[12]);
  finer.firmness.slice(0, 2).forEach((f) => assert.ok(f !== null && f > 0.9, 'a clear split is firm'));

  assert.deepEqual(finest.clusters, ['A1a', 'A1b', 'A2a', 'A2b', 'B']);
  assert.deepEqual(finest.parent, [0, 0, 1, 1, 2]);
  assert.equal(new Set(finest.cluster.slice(0, 6)).size, 1, 'each clique is its own group at the finest');

  // Every account's finer community sits inside its coarser one.
  for (let at = 1; at < levels.length; at++) {
    levels[at].cluster.forEach((c, pos) => assert.equal(levels[at].parent[c], levels[at - 1].cluster[pos]));
  }
  assert.equal(ancestorOf(levels, 2, 3, 0), 0, 'A2b is in A');
  assert.equal(ancestorOf(levels, 2, 3, 1), 1, 'and in A2');
  assert.equal(ancestorOf(levels, 2, 4, 0), 1, 'B is B');
  assert.deepEqual(communityLevels(view, 2), levels, 'the same view splits the same way twice');
  assert.equal(communityLevels(view, 0).length, 1);
});

test('groupDensity is the share of a community’s pairs that are linked', () => {
  const view = nested();
  const [b] = groupDensity(view.adj, view.cluster.map((c) => 1 - c), 2);
  assert.equal(b, 1, 'B is a clique');
  assert.deepEqual(groupDensity(graph(3, [[0, 1]]), [0, 0, 1], 2), [1, 0]);
});

test('the simcluster sample splits inside its communities, the same way every time', () => {
  const sample = parseGraph(JSON.parse(readFileSync(new URL('../../../public/samples/graph/simcluster.json', import.meta.url), 'utf8')));
  for (const data of sample.views) {
    const view = buildView(sample, data.id);
    // Louvain over the whole view comes out as good as the file's own communities did (networkx, best of 20 seeds).
    const own = louvain(view.adj);
    assert.ok(modularity(view.adj, own) >= modularity(view.adj, view.cluster) - 0.005, `${data.id}: as good a fit as the file’s`);

    const levels = communityLevels(view, 2);
    assert.ok(levels[1].clusters.length > levels[0].clusters.length, `${data.id}: the first split finds more communities`);
    assert.ok(levels[2].clusters.length >= levels[1].clusters.length);
    for (let at = 1; at < levels.length; at++) {
      levels[at].cluster.forEach((c, pos) => assert.equal(levels[at].parent[c], levels[at - 1].cluster[pos]));
      levels[at].firmness.forEach((f) => assert.ok(f === null || (f >= 0 && f <= 1)));
    }
    assert.deepEqual(communityLevels(view, 2), levels);
  }
});
