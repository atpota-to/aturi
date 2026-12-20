/**
 * Finer communities for the social graph explorer: each of a view's
 * communities split again, using only the links among its own accounts, so
 * every group found sits inside the one it came from (A1 and A2 inside A,
 * A1a inside A1). Pure: no fetch, no clock, no DOM.
 *
 * The method is Louvain, the one the sample's own communities were found
 * with: it sorts accounts into groups so that as many links as possible fall
 * inside a group, counted against how many would fall there anyway given
 * how many links each account has (modularity). Written here rather than
 * taken from a library (docs/social-graph-explorer-plan.md, D3), and
 * deterministic: the same links give the same groups every time.
 *
 * Louvain's answer depends on the order it visits the accounts in, and
 * inside a community that is already tight the best way to cut it is often
 * only a little better than several others. So each split is run several
 * times, the accounts shuffled differently each time (a seeded shuffle), the
 * best run is kept, and each group it finds carries how often its members
 * were put together by the other runs: its firmness. A group that comes back
 * every time is something the links say; one that comes back half the time
 * is one of several equally good ways to cut them.
 */

/** Links as adjacency lists, each link listed from both ends. */
export type Adjacency = readonly (readonly number[])[];

/** How many times each split is run, each time with the accounts in another order. */
export const RUNS = 12;
/** A group smaller than this is folded into the group it has the most links to. */
export const MIN_GROUP = 4;
/** A community smaller than this is left whole: too few accounts to say much about how they divide. */
export const MIN_SPLIT = 12;
/** How many times a community can be split: finer, then finest. */
export const MAX_SPLIT = 2;

const EPS = 1e-12;
/** Louvain's local moving stops long before this on graphs of a few hundred accounts; this only bounds it. */
const MAX_PASSES = 100;

/* ------------------------------------------------------------------ */
/* Louvain                                                              */
/* ------------------------------------------------------------------ */

/**
 * A graph with weights, which is what the accounts become once Louvain
 * starts treating each group it has found as one node.
 */
type Weighted = {
  /** Each node's neighbours other than itself, and the weight of the link to each. */
  nbr: number[][];
  w: number[][];
  /** The weight of the links inside a node (a group folded into one), each counted once. */
  self: number[];
  /** Each node's degree: the weight of its links, the ones inside it counted twice. */
  deg: number[];
  /** Twice the graph's total weight. */
  m2: number;
};

/** A small seeded random number generator (mulberry32), so a shuffle is the same every time. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(n: number, random: () => number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Groups renumbered 0, 1, 2… in the order their first member appears. */
function renumber(comm: readonly number[]): number[] {
  const to = new Map<number, number>();
  return comm.map((c) => {
    if (!to.has(c)) to.set(c, to.size);
    return to.get(c)!;
  });
}

/** Groups renumbered by size, largest first; equal sizes by their first member. */
function bySize(comm: readonly number[]): number[] {
  const size = new Map<number, number>();
  const first = new Map<number, number>();
  comm.forEach((c, i) => {
    size.set(c, (size.get(c) ?? 0) + 1);
    if (!first.has(c)) first.set(c, i);
  });
  const order = [...size.keys()].sort((a, b) => size.get(b)! - size.get(a)! || first.get(a)! - first.get(b)!);
  const to = new Map(order.map((c, i) => [c, i]));
  return comm.map((c) => to.get(c)!);
}

/**
 * Louvain's first phase: each node starts alone, and in turn moves to the
 * neighbouring group that raises modularity most, until a whole pass moves
 * nobody. Whether anything moved says whether there is another level to go.
 */
function moveNodes(g: Weighted, order: readonly number[], resolution: number): { comm: number[]; moved: boolean } {
  const n = g.deg.length;
  const comm = Array.from({ length: n }, (_, i) => i);
  const tot = g.deg.slice();
  const toGroup = new Float64Array(n);
  const touched: number[] = [];
  let moved = false;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    let changed = false;
    for (const i of order) {
      const own = comm[i];
      const k = g.deg[i];
      touched.length = 0;
      const nbr = g.nbr[i];
      const w = g.w[i];
      for (let e = 0; e < nbr.length; e++) {
        const c = comm[nbr[e]];
        if (toGroup[c] === 0) touched.push(c);
        toGroup[c] += w[e];
      }
      tot[own] -= k;
      // The gain of joining a group, up to terms that are the same for every group.
      const scale = (resolution * k) / g.m2;
      let best = own;
      let bestGain = toGroup[own] - tot[own] * scale;
      for (const c of touched) {
        const gain = toGroup[c] - tot[c] * scale;
        if (gain > bestGain + EPS) {
          best = c;
          bestGain = gain;
        }
      }
      tot[best] += k;
      for (const c of touched) toGroup[c] = 0;
      if (best !== own) {
        comm[i] = best;
        changed = true;
      }
    }
    if (!changed) break;
    moved = true;
  }
  return { comm: renumber(comm), moved };
}

/** Louvain's second phase: every group becomes one node, the links between groups summed. */
function aggregate(g: Weighted, comm: readonly number[], k: number): Weighted {
  const self = new Array<number>(k).fill(0);
  const deg = new Array<number>(k).fill(0);
  const out = Array.from({ length: k }, () => new Map<number, number>());
  g.deg.forEach((d, i) => {
    const ci = comm[i];
    deg[ci] += d;
    self[ci] += g.self[i];
    g.nbr[i].forEach((j, e) => {
      const cj = comm[j];
      if (cj !== ci) out[ci].set(cj, (out[ci].get(cj) ?? 0) + g.w[i][e]);
      else if (j > i) self[ci] += g.w[i][e];
    });
  });
  return { nbr: out.map((m) => [...m.keys()]), w: out.map((m) => [...m.values()]), self, deg, m2: g.m2 };
}

/**
 * The groups Louvain finds in a graph, as each node's group, numbered by
 * size, largest first. `seed` picks the order the nodes are visited in.
 * With no links at all there is nothing to go on, and every node is in one
 * group.
 */
export function louvain(adj: Adjacency, seed = 1, resolution = 1): number[] {
  const n = adj.length;
  const m2 = adj.reduce((sum, list) => sum + list.length, 0);
  if (!m2) return adj.map(() => 0);
  let g: Weighted = {
    nbr: adj.map((list) => [...list]),
    w: adj.map((list) => list.map(() => 1)),
    self: new Array<number>(n).fill(0),
    deg: adj.map((list) => list.length),
    m2,
  };
  const random = seeded(seed);
  // Which node of the current graph each original node has been folded into.
  let into = Array.from({ length: n }, (_, i) => i);
  for (;;) {
    const { comm, moved } = moveNodes(g, shuffled(g.deg.length, random), resolution);
    if (!moved) break;
    const k = Math.max(...comm) + 1;
    into = into.map((c) => comm[c]);
    if (k === g.deg.length) break;
    g = aggregate(g, comm, k);
  }
  return bySize(into);
}

/**
 * How well groups fit a graph's links (Newman's modularity): the share of
 * links that fall inside a group, less the share that would fall there if
 * every account kept its number of links but linked at random. 0 is no
 * better than chance.
 */
export function modularity(adj: Adjacency, comm: readonly number[], resolution = 1): number {
  const k = Math.max(-1, ...comm) + 1;
  const inside = new Array<number>(k).fill(0);
  const tot = new Array<number>(k).fill(0);
  let m2 = 0;
  adj.forEach((list, i) => {
    m2 += list.length;
    tot[comm[i]] += list.length;
    for (const j of list) if (comm[j] === comm[i]) inside[comm[i]] += 1;
  });
  if (!m2) return 0;
  return inside.reduce((q, links, c) => q + links / m2 - resolution * (tot[c] / m2) ** 2, 0);
}

/**
 * Groups smaller than `min` folded into the group they have the most links
 * to (on a tie the larger), smallest first; one with no links out joins the
 * largest. Renumbered by size.
 */
function foldSmall(adj: Adjacency, comm: readonly number[], min: number): number[] {
  const out = [...comm];
  for (;;) {
    const size = new Map<number, number>();
    out.forEach((c) => size.set(c, (size.get(c) ?? 0) + 1));
    if (size.size < 2) break;
    const small = [...size].filter(([, n]) => n < min).sort((a, b) => a[1] - b[1] || a[0] - b[0])[0];
    if (!small) break;
    const [from] = small;
    const toward = new Map<number, number>();
    out.forEach((c, i) => {
      if (c !== from) return;
      for (const j of adj[i]) if (out[j] !== from) toward.set(out[j], (toward.get(out[j]) ?? 0) + 1);
    });
    const others = [...size.keys()].filter((c) => c !== from);
    const to = others.sort((a, b) => (toward.get(b) ?? 0) - (toward.get(a) ?? 0) || size.get(b)! - size.get(a)! || a - b)[0];
    out.forEach((c, i) => {
      if (c === from) out[i] = to;
    });
  }
  return bySize(out);
}

/* ------------------------------------------------------------------ */
/* Splitting                                                            */
/* ------------------------------------------------------------------ */

export type Split = {
  /** Each node's group, numbered by size, largest first. */
  comm: number[];
  /**
   * Each group's firmness: across the runs other than the one kept, how
   * often two of its members were put in the same group, from 0 to 1.
   */
  firmness: number[];
  /** The kept run's modularity. */
  q: number;
};

/**
 * A graph split by Louvain, run `runs` times with the nodes in a different
 * order each time, keeping the run with the highest modularity (the first,
 * on a tie). Groups under `min` are folded into a neighbour in every run, so
 * firmness compares like with like.
 */
export function splitLinks(adj: Adjacency, runs = RUNS, min = MIN_GROUP): Split {
  const results = Array.from({ length: Math.max(1, runs) }, (_, r) => foldSmall(adj, louvain(adj, r + 1), min));
  const qs = results.map((comm) => modularity(adj, comm));
  let best = 0;
  qs.forEach((q, r) => {
    if (q > qs[best] + EPS) best = r;
  });
  const comm = results[best];
  const others = results.filter((_, r) => r !== best);
  const members: number[][] = [];
  comm.forEach((c, i) => (members[c] ??= []).push(i));
  const firmness = members.map((list) => {
    if (list.length < 2 || !others.length) return 1;
    let together = 0;
    let pairs = 0;
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        pairs += 1;
        for (const run of others) if (run[list[a]] === run[list[b]]) together += 1;
      }
    }
    return together / (pairs * others.length);
  });
  return { comm, firmness, q: qs[best] };
}

/** The links among some of a graph's nodes, renumbered by position in `among`. */
export function subgraph(adj: Adjacency, among: readonly number[]): number[][] {
  const at = new Map(among.map((node, i) => [node, i]));
  return among.map((node) => adj[node].flatMap((o) => (at.has(o) ? [at.get(o)!] : [])));
}

/** One level of communities, by position in a view. */
export type CommunityLevel = {
  /** Each account's community at this level, as an index into `clusters`. */
  cluster: number[];
  /** The communities' names: the level above's, with a number added (A1) or, on the second split, a letter (A1a). */
  clusters: string[];
  /** Each community's community on the level above, as an index into that level's `clusters`; on the first level, its own. */
  parent: number[];
  /** Each community's firmness (`Split`), or null where it was never split out of a larger one: the file's own communities. */
  firmness: (number | null)[];
  /** Whether a community is the one above it carried over whole, being too small to split or not dividing. */
  whole: boolean[];
};

const mark = (split: number, group: number) =>
  split % 2 ? String(group + 1) : group < 26 ? String.fromCharCode(97 + group) : `.${group + 1}`;

/**
 * A view's communities and `depth` levels of finer ones under them. The
 * first level is the view's own (the file's); each level after it splits
 * every community of the one before by its own links (`splitLinks`), so
 * each finer community sits inside one coarser one. A community too small
 * to split, or whose links show no division, carries over whole under its
 * old name. Communities keep their parents' order, and inside a parent run
 * largest first.
 */
export function communityLevels(view: { adj: Adjacency; cluster: readonly number[]; clusters: readonly string[] }, depth: number): CommunityLevel[] {
  const levels: CommunityLevel[] = [
    {
      cluster: [...view.cluster],
      clusters: [...view.clusters],
      parent: view.clusters.map((_, c) => c),
      firmness: view.clusters.map(() => null),
      whole: view.clusters.map(() => false),
    },
  ];
  for (let split = 1; split <= Math.min(depth, MAX_SPLIT); split++) {
    const above = levels[split - 1];
    const next: CommunityLevel = { cluster: above.cluster.map(() => -1), clusters: [], parent: [], firmness: [], whole: [] };
    const members: number[][] = above.clusters.map(() => []);
    above.cluster.forEach((c, pos) => members[c].push(pos));
    members.forEach((list, c) => {
      const found = list.length >= MIN_SPLIT ? splitLinks(subgraph(view.adj, list)) : null;
      const count = found ? Math.max(...found.comm) + 1 : 1;
      const base = next.clusters.length;
      if (!found || count < 2) {
        for (const pos of list) next.cluster[pos] = base;
        next.clusters.push(above.clusters[c]);
        next.parent.push(c);
        next.firmness.push(above.firmness[c]);
        next.whole.push(true);
        return;
      }
      for (let g = 0; g < count; g++) {
        next.clusters.push(`${above.clusters[c]}${mark(split, g)}`);
        next.parent.push(c);
        next.firmness.push(found.firmness[g]);
        next.whole.push(false);
      }
      list.forEach((pos, i) => (next.cluster[pos] = base + found.comm[i]));
    });
    levels.push(next);
  }
  return levels;
}

/** A community's community on a coarser level of the same stack: `to` 0 is the file's. */
export function ancestorOf(levels: readonly CommunityLevel[], level: number, cluster: number, to: number): number {
  let c = cluster;
  for (let at = level; at > to; at--) c = levels[at].parent[c];
  return c;
}

/** The share of each community's pairs of accounts that are linked, from 0 to 1; 0 for a community of one. */
export function groupDensity(adj: Adjacency, cluster: readonly number[], count: number): number[] {
  const size = new Array<number>(count).fill(0);
  const links = new Array<number>(count).fill(0);
  cluster.forEach((c, i) => {
    size[c] += 1;
    for (const j of adj[i]) if (j > i && cluster[j] === c) links[c] += 1;
  });
  return size.map((n, c) => (n > 1 ? links[c] / ((n * (n - 1)) / 2) : 0));
}
