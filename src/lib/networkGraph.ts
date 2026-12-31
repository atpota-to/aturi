/**
 * A community's social graph as a map: a few hundred accounts, a link
 * wherever two of them are connected (in the built-in sample, wherever they
 * follow each other), a place for each account that puts it near the
 * accounts with the same connections, and the communities found in it.
 * Pure: no fetch, no clock, no React, no DOM. `components/explore/network/`
 * draws it, and the Social graph explorer tool (/tools/graph) opens it.
 *
 * A graph arrives as one JSON file (`parseGraph`), with its places and
 * communities already worked out: the explorer lays nothing out, and the
 * communities it shows first are the file's author's. A second graph is a
 * second file. The sample's is built by scripts/build-graph-sample.mjs.
 * The one thing worked out here is finer communities on request, each of
 * the file's split again by its own links (networkCommunities.ts).
 *
 * Distinct from `socialGraph.ts`, which is one account's neighbourhood
 * read live for the account Graph tab. This is many accounts, none of them
 * the centre, read once and kept.
 *
 * A file may also carry the blocks among its accounts (`GraphBlockData`):
 * a second layer over the same map, the accounts where they were and the
 * lines now who blocks whom (`viewBlocks`, `blocksView`).
 *
 * The drawing's geometry comes from d3: d3-force nudges overlapping dots
 * apart, and d3-contour traces the edge of each community's territory.
 */

import { contours, forceCollide, forceSimulation, forceX, forceY } from 'd3';

/* ------------------------------------------------------------------ */
/* The file                                                             */
/* ------------------------------------------------------------------ */

export type GraphFacetValue = {
  label: string;
  /** A few words on what the value covers, for the key. */
  hint?: string;
  /** The background value (the sample's "Bluesky's servers"): drawn grey, and left out of a facet's share. */
  muted?: boolean;
};

/**
 * One way the accounts are sorted into kinds. A facet colours the map; a
 * `list` facet has too many values for that (every PDS host) and is offered
 * as a ranked list instead.
 */
export type GraphFacet = {
  key: string;
  label: string;
  list?: boolean;
  /** What the accounts outside the muted value have in common, as "on independent hosts". */
  share?: string;
  values: GraphFacetValue[];
};

export type GraphNode = {
  did: string;
  handle: string;
  /** The account's value in each facet, by position in `facets`. */
  f: number[];
  /** Anything else worth a line in the account's details. */
  facts?: [string, string][];
};

/** One drawing of the graph: which accounts, where each sits, and its community. */
export type GraphViewData = {
  id: string;
  label: string;
  about?: string;
  /** The accounts drawn, as indexes into `nodes`; null for all of them. */
  nodes: number[] | null;
  x: number[];
  y: number[];
  /** Each account's community, as an index into `clusters`. */
  c: number[];
  clusters: string[];
};

/**
 * The blocks among a graph's accounts, where the file has them, read apart
 * from the links (scripts/gather-graph-blocks.mjs). A block has a direction,
 * which a link has not, so it is listed from the account that made it, to
 * earlier and later accounts alike.
 */
export type GraphBlockData = {
  /** The day the blocks were read, as YYYY-MM-DD. */
  gathered: string;
  /** `out[i]` lists the accounts `i` blocks. */
  out: number[][];
  /** The month each of those blocks was made, as YYYY-MM, in the same order; '' where it is not known. */
  when?: string[][];
  /** `lists[i]` lists the accounts `i` blocks only through a block list it subscribes to. */
  lists?: number[][];
};

export type GraphSample = {
  id: string;
  title: string;
  /** The day the graph was read, as YYYY-MM-DD. */
  gathered: string;
  summary: string;
  /** What a link is, for the labels: "mutual", "mutuals", "follow each other". */
  link: { one: string; many: string; sentence: string };
  highlights: { value: string; label: string }[];
  facets: GraphFacet[];
  nodes: GraphNode[];
  views: GraphViewData[];
  /** Every link once: `links[i]` lists the accounts after `i` it is linked to. */
  links: number[][];
  blocks?: GraphBlockData;
  notes: [string, string][];
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIndexList = (v: unknown, below: number): v is number[] =>
  Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0 && n < below);
const isNumberList = (v: unknown, length: number): v is number[] =>
  Array.isArray(v) && v.length === length && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * A graph file, checked. Everything the drawing indexes with is verified
 * here, once, so nothing downstream has to ask whether a link points at an
 * account that exists. Throws with what is wrong.
 */
export function parseGraph(raw: unknown): GraphSample {
  const bad = (what: string): never => {
    throw new Error(`Not a graph file: ${what}`);
  };
  if (!isObject(raw)) return bad('not an object');
  const { nodes, facets, views, links } = raw;
  if (!Array.isArray(nodes) || !nodes.length) return bad('no accounts');
  if (!Array.isArray(facets)) return bad('no facets');
  if (!Array.isArray(views) || !views.length) return bad('no views');
  if (!Array.isArray(links) || links.length !== nodes.length) return bad('links do not match the accounts');
  for (const facet of facets) {
    if (!isObject(facet) || typeof facet.key !== 'string' || !Array.isArray(facet.values) || !facet.values.length) {
      return bad('a facet has no values');
    }
  }
  nodes.forEach((node, i) => {
    if (!isObject(node) || typeof node.did !== 'string' || typeof node.handle !== 'string') bad(`account ${i} has no DID or handle`);
    const f = (node as GraphNode).f;
    if (!Array.isArray(f) || f.length !== facets.length) bad(`account ${i} does not answer every facet`);
    f.forEach((value, at) => {
      if (!Number.isInteger(value) || value < 0 || value >= (facets[at] as GraphFacet).values.length) {
        bad(`account ${i} has an unknown ${(facets[at] as GraphFacet).key}`);
      }
    });
  });
  links.forEach((list, i) => {
    if (!isIndexList(list, nodes.length) || list.some((j) => j <= i)) bad(`account ${i} has a link that is not to a later account`);
  });
  for (const view of views) {
    if (!isObject(view) || typeof view.id !== 'string' || !Array.isArray(view.clusters)) return bad('a view has no id or communities');
    const count = view.nodes === null ? nodes.length : Array.isArray(view.nodes) ? view.nodes.length : -1;
    if (count < 1 || (view.nodes !== null && !isIndexList(view.nodes, nodes.length))) return bad(`view ${view.id} names unknown accounts`);
    if (!isNumberList(view.x, count) || !isNumberList(view.y, count)) return bad(`view ${view.id} does not place every account`);
    if (!isIndexList(view.c, view.clusters.length) || view.c.length !== count) return bad(`view ${view.id} has an unknown community`);
  }
  if (raw.blocks !== undefined) {
    const { blocks } = raw;
    const perAccount = (v: unknown): v is unknown[] => Array.isArray(v) && v.length === nodes.length;
    if (!isObject(blocks) || !perAccount(blocks.out)) return bad('blocks do not match the accounts');
    for (const lists of [blocks.out, ...(blocks.lists === undefined ? [] : [blocks.lists])]) {
      if (!perAccount(lists)) return bad('blocks do not match the accounts');
      lists.forEach((list, i) => {
        if (!isIndexList(list, nodes.length) || list.includes(i)) bad(`account ${i} has a block that is not on another account`);
      });
    }
    if (blocks.when !== undefined) {
      const when = blocks.when;
      const dated = (list: unknown, i: number) =>
        Array.isArray(list) && list.length === (blocks.out as number[][])[i].length && list.every((m) => typeof m === 'string');
      if (!perAccount(when) || !when.every(dated)) return bad('blocks are not all dated');
    }
  }
  return raw as GraphSample;
}

/* ------------------------------------------------------------------ */
/* A view, ready to draw                                                */
/* ------------------------------------------------------------------ */

/** The drawing's width in its own units. At 1× zoom on a wide screen, a unit is about a pixel. */
export const WORLD_W = 1000;
/** Clear space round the accounts, inside the drawing's box. */
const PAD = 48;
/** No flatter than this, so a graph laid out in a line still has room for its names. */
const MIN_ASPECT = 0.34;

export type GraphView = {
  id: string;
  label: string;
  about?: string;
  /** Each drawn account's index in the file's `nodes`. Everything below is by position in this list. */
  ids: number[];
  x: number[];
  y: number[];
  /** Each dot's radius, in drawing units, at 1× zoom: wider with more links. */
  r: number[];
  cluster: number[];
  clusters: string[];
  /** Each account's links inside this view, most linked first. */
  adj: number[][];
  degree: number[];
  /** How many links the view holds. */
  links: number;
  width: number;
  height: number;
};

/**
 * One view of a graph, laid out to draw: the file's places scaled to the
 * drawing's box (one scale both ways, so distances keep their proportions),
 * each dot sized by how many links it has, and overlapping dots nudged
 * apart while staying near their computed place. The same input gives the
 * same drawing: d3-force's jitter is seeded.
 */
export function buildView(sample: GraphSample, viewId: string): GraphView {
  const data = sample.views.find((v) => v.id === viewId) ?? sample.views[0];
  const ids = data.nodes ?? sample.nodes.map((_, i) => i);
  const at = new Map(ids.map((id, pos) => [id, pos]));

  const adj: number[][] = ids.map(() => []);
  let links = 0;
  ids.forEach((id, pos) => {
    for (const other of sample.links[id]) {
      const o = at.get(other);
      if (o === undefined) continue;
      adj[pos].push(o);
      adj[o].push(pos);
      links += 1;
    }
  });
  const degree = adj.map((list) => list.length);
  adj.forEach((list) => list.sort((a, b) => degree[b] - degree[a] || a - b));
  const most = Math.max(1, ...degree);
  const r = degree.map((d) => 2.2 + (4.2 * d) / most);

  const x0 = Math.min(...data.x);
  const x1 = Math.max(...data.x);
  const y0 = Math.min(...data.y);
  const y1 = Math.max(...data.y);
  const scale = (WORLD_W - 2 * PAD) / Math.max(1e-9, x1 - x0);
  const height = Math.round(Math.max(WORLD_W * MIN_ASPECT, (y1 - y0) * scale + 2 * PAD));
  const oy = (height - (y1 - y0) * scale) / 2;
  const dots = ids.map((_, i) => {
    const tx = PAD + (data.x[i] - x0) * scale;
    const ty = oy + (data.y[i] - y0) * scale;
    return { x: tx, y: ty, tx, ty, r: r[i] };
  });
  const sim = forceSimulation(dots)
    .force('x', forceX<(typeof dots)[number]>((d) => d.tx).strength(0.6))
    .force('y', forceY<(typeof dots)[number]>((d) => d.ty).strength(0.6))
    .force('collide', forceCollide<(typeof dots)[number]>((d) => d.r + 0.7))
    .stop();
  for (let i = 0; i < 120; i++) sim.tick();

  return {
    id: data.id,
    label: data.label,
    about: data.about,
    ids,
    x: dots.map((d) => round1(Math.max(r[0], Math.min(WORLD_W - r[0], d.x)))),
    y: dots.map((d) => round1(Math.max(r[0], Math.min(height - r[0], d.y)))),
    r,
    cluster: data.c,
    clusters: data.clusters,
    adj,
    degree,
    links,
    width: WORLD_W,
    height,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/* ------------------------------------------------------------------ */
/* Links                                                                */
/* ------------------------------------------------------------------ */

export const areLinked = (view: GraphView, a: number, b: number) => view.adj[a].includes(b);

/** The accounts linked to both, most linked first. */
export function sharedLinks(view: GraphView, a: number, b: number): number[] {
  const theirs = new Set(view.adj[b]);
  return view.adj[a].filter((o) => theirs.has(o));
}

/**
 * The shortest chain of links from one account to another, both ends
 * included, or null where no chain joins them. Two accounts that share a
 * link get one of the accounts they share, the most linked.
 */
export function pathBetween(view: GraphView, a: number, b: number): number[] | null {
  if (a === b) return [a];
  const from = new Map<number, number>([[a, a]]);
  let edge = [a];
  while (edge.length && !from.has(b)) {
    const next: number[] = [];
    for (const at of edge) {
      for (const o of view.adj[at]) {
        if (from.has(o)) continue;
        from.set(o, at);
        next.push(o);
      }
    }
    edge = next;
  }
  if (!from.has(b)) return null;
  const path = [b];
  while (path[0] !== a) path.unshift(from.get(path[0])!);
  return path;
}

/** Every link in the view, each once, as pairs of positions. */
export function allLinks(view: GraphView): [number, number][] {
  const out: [number, number][] = [];
  view.adj.forEach((list, a) => {
    for (const b of list) if (b > a) out.push([a, b]);
  });
  return out;
}

/**
 * Each account's `per` nearest links on the map, each pair once. Drawn in
 * place of every link (tens of thousands, a solid mat), this is the
 * drawing's texture: it shows where the graph is dense without hiding it.
 */
export function nearestLinks(view: GraphView, per = 2): [number, number][] {
  const seen = new Set<number>();
  const out: [number, number][] = [];
  const n = view.ids.length;
  view.adj.forEach((list, a) => {
    const near = [...list]
      .sort((p, q) => dist2(view, a, p) - dist2(view, a, q))
      .slice(0, per);
    for (const b of near) {
      const key = a < b ? a * n + b : b * n + a;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([a, b]);
    }
  });
  return out;
}

const dist2 = (view: GraphView, a: number, b: number) => (view.x[a] - view.x[b]) ** 2 + (view.y[a] - view.y[b]) ** 2;

/** Straight lines between pairs of accounts, as one SVG path. */
export function linkPath(view: GraphView, pairs: readonly (readonly [number, number])[]): string {
  let d = '';
  for (const [a, b] of pairs) d += `M${view.x[a]},${view.y[a]}L${view.x[b]},${view.y[b]}`;
  return d;
}

/* ------------------------------------------------------------------ */
/* Blocks                                                               */
/* ------------------------------------------------------------------ */

/** A view's blocks, by position in the view. */
export type GraphBlocks = {
  /** Who each account blocks, and who blocks it. */
  out: number[][];
  in: number[][];
  /** The same for blocks made only through a block list the blocker subscribes to. */
  listOut: number[][];
  listIn: number[][];
  /** How many blocks the view holds, between how many pairs, and how many of those pairs block each other. */
  count: number;
  pairs: number;
  mutual: number;
  /** How many more blocks come through a list. */
  listed: number;
};

/** The blocks between the accounts a view draws (all it needs of the view is which they are), or null where the file has none. */
export function viewBlocks(sample: GraphSample, view: Pick<GraphView, 'ids'>): GraphBlocks | null {
  const data = sample.blocks;
  if (!data) return null;
  const at = new Map(view.ids.map((id, pos) => [id, pos]));
  const within = (lists: number[][] | undefined) => {
    const out: number[][] = view.ids.map(() => []);
    const into: number[][] = view.ids.map(() => []);
    view.ids.forEach((id, a) => {
      for (const other of lists?.[id] ?? []) {
        const b = at.get(other);
        if (b === undefined) continue;
        out[a].push(b);
        into[b].push(a);
      }
    });
    return { out, into };
  };
  const direct = within(data.out);
  const byList = within(data.lists);
  const count = direct.out.reduce((sum, list) => sum + list.length, 0);
  let mutual = 0;
  direct.out.forEach((list, a) => {
    for (const b of list) if (b > a && direct.out[b].includes(a)) mutual += 1;
  });
  return {
    out: direct.out,
    in: direct.into,
    listOut: byList.out,
    listIn: byList.into,
    count,
    pairs: count - mutual,
    mutual,
    listed: byList.out.reduce((sum, list) => sum + list.length, 0),
  };
}

/** How a block between two accounts runs, seen from the first: it blocks, is blocked, both, or either only through a list. */
export type BlockWay = 'out' | 'in' | 'both' | 'list';

export function blockWay(blocks: GraphBlocks, a: number, b: number): BlockWay | null {
  const out = blocks.out[a].includes(b);
  const back = blocks.out[b].includes(a);
  if (out || back) return out && back ? 'both' : out ? 'out' : 'in';
  return blocks.listOut[a].includes(b) || blocks.listOut[b].includes(a) ? 'list' : null;
}

/**
 * The same map with blocks for links: every account where it was, as wide
 * as the number of accounts here that block it, and joined to whoever it
 * blocks or is blocked by. Whatever reads a view's links (the names the map
 * has room for, the search's order, what pointing at a dot lights) then
 * reads blocks, with nothing else changed. Blocks through a list are left
 * out of it: they are drawn only for the account picked.
 *
 * Width goes by the square root, so the many accounts a few block don't all
 * shrink to a point beside the one that sixty do.
 */
export function blocksView(view: GraphView, blocks: GraphBlocks): GraphView {
  const degree = blocks.in.map((list) => list.length);
  const adj = view.ids.map((_, a) => [...new Set([...blocks.out[a], ...blocks.in[a]])]);
  adj.forEach((list) => list.sort((a, b) => degree[b] - degree[a] || a - b));
  const most = Math.max(1, ...degree);
  return { ...view, adj, degree, r: degree.map((d) => 2 + 5 * Math.sqrt(d / most)), links: blocks.pairs };
}

/**
 * Blocks from each community's accounts on each community's, with how many
 * there could be (every account of one blocking every account of the
 * other), so communities of different sizes compare. The busiest first.
 */
export function blocksBetween(view: GraphView, blocks: GraphBlocks): { from: number; to: number; count: number; possible: number }[] {
  const size = view.clusters.map(() => 0);
  view.cluster.forEach((c) => (size[c] += 1));
  const out = view.clusters.flatMap((_, from) =>
    view.clusters.map((__, to) => ({ from, to, count: 0, possible: size[from] * (size[to] - (from === to ? 1 : 0)) })),
  );
  blocks.out.forEach((list, a) => {
    for (const b of list) out[view.cluster[a] * view.clusters.length + view.cluster[b]].count += 1;
  });
  const rate = (row: (typeof out)[number]) => (row.possible ? row.count / row.possible : 0);
  return out.filter((row) => row.possible > 0).sort((p, q) => rate(q) - rate(p) || q.count - p.count);
}

/** The month the block `from` has on `to` was made, as YYYY-MM, or '' where there is none or no date. */
export function blockMonth(sample: GraphSample, view: GraphView, from: number, to: number): string {
  const at = sample.blocks?.out[view.ids[from]]?.indexOf(view.ids[to]) ?? -1;
  return at < 0 ? '' : (sample.blocks?.when?.[view.ids[from]]?.[at] ?? '');
}

/** A view's dated blocks by the year they were made, oldest first. */
export function blockYears(sample: GraphSample, view: GraphView, blocks: GraphBlocks): { year: string; count: number }[] {
  const counts = new Map<string, number>();
  blocks.out.forEach((list, a) => {
    for (const b of list) {
      const year = blockMonth(sample, view, a, b).slice(0, 4);
      if (year) counts.set(year, (counts.get(year) ?? 0) + 1);
    }
  });
  return [...counts].map(([year, count]) => ({ year, count })).sort((p, q) => p.year.localeCompare(q.year));
}

/** A pair with a block: `from` blocks `to`, and `both` where `to` blocks back. */
export type BlockedPair = { from: number; to: number; both: boolean; common: number; linked: boolean };

/**
 * Every pair with a block, once, with what the two have in the view's
 * links: how many accounts both are linked to, and whether they are linked
 * to each other. The most in common first: a block between two accounts
 * that share most of their links is a break inside a crowd, not at its
 * edge. `view` is the links' view, not `blocksView`'s.
 */
export function blockedPairs(view: GraphView, blocks: GraphBlocks): BlockedPair[] {
  const out: BlockedPair[] = [];
  blocks.out.forEach((list, a) => {
    for (const b of list) {
      const both = blocks.out[b].includes(a);
      if (both && b < a) continue;
      out.push({ from: a, to: b, both, common: sharedLinks(view, a, b).length, linked: areLinked(view, a, b) });
    }
  });
  return out.sort((p, q) => q.common - p.common || p.from - q.from || p.to - q.to);
}

/* ------------------------------------------------------------------ */
/* Territories                                                          */
/* ------------------------------------------------------------------ */

/** The grid the territories are traced on, in drawing units a cell. */
const CELL = 6;
/** How far an account's claim reaches: the spread of the bump it adds to its community's field. */
const REACH = 15;
/** A community holds the ground where its field is above this: one account alone claims about 1.45 × REACH around itself. */
const HOLD = 0.35;

/**
 * Each community's territory, as an SVG path: the ground nearer to its
 * accounts than to any other community's, out to a set reach from the
 * nearest of them. Every account adds a smooth bump to its community's
 * field; a community holds a point where its field is the highest there and
 * high enough, and d3-contour traces the edge of that. So two communities
 * meet along one shared border and never overlap, and a stray account far
 * from its own gets a small island rather than stretching the territory
 * across the map.
 *
 * With `parent` (each community's coarser community, where the view's are
 * a finer level: networkCommunities.ts) the coarser communities divide the
 * ground first, their fields the sum of their parts', and each part then
 * holds the stretch of its parent's ground where it is the strongest of
 * the parts. So the parts tile their parent's territory exactly, and its
 * edge, traced from the coarser view, runs along theirs.
 */
export function territories(view: GraphView, parent?: readonly number[]): string[] {
  const margin = REACH * 3;
  const gw = Math.ceil((view.width + 2 * margin) / CELL) + 1;
  const gh = Math.ceil((view.height + 2 * margin) / CELL) + 1;
  const fields = view.clusters.map(() => new Float64Array(gw * gh));
  const span = Math.ceil(margin / CELL);
  view.ids.forEach((_, i) => {
    const field = fields[view.cluster[i]];
    const cx = (view.x[i] + margin) / CELL;
    const cy = (view.y[i] + margin) / CELL;
    for (let gy = Math.max(0, Math.floor(cy) - span); gy <= Math.min(gh - 1, Math.ceil(cy) + span); gy++) {
      for (let gx = Math.max(0, Math.floor(cx) - span); gx <= Math.min(gw - 1, Math.ceil(cx) + span); gx++) {
        const d2 = ((gx - cx) ** 2 + (gy - cy) ** 2) * CELL * CELL;
        field[gx + gy * gw] += Math.exp(-d2 / (2 * REACH * REACH));
      }
    }
  });
  const cells = gw * gh;
  let held: Float64Array[];
  if (parent) {
    const parentHeld = heldGround(sumFields(fields, parent), cells);
    held = view.clusters.map(() => new Float64Array(cells));
    // Inside its parent's ground, a part holds where it leads the other parts, however faint it is there.
    parentHeld.forEach((ground, p) => {
      const parts = fields.flatMap((_, c) => (parent[c] === p ? [c] : []));
      const lead = heldGround(
        parts.map((c) => fields[c]),
        cells,
        -Infinity,
      );
      parts.forEach((c, at) => {
        for (let i = 0; i < cells; i++) held[c][i] = Math.min(ground[i], lead[at][i]);
      });
    });
  } else {
    held = heldGround(fields, cells);
  }
  const trace = contours().size([gw, gh]).thresholds([0]);
  return held.map((ground) => {
    let d = '';
    // d3-contour places value (i, j) at ⟨i + 0.5, j + 0.5⟩.
    for (const polygon of trace(Array.from(ground))[0].coordinates) {
      for (const ring of polygon) {
        ring.forEach(([gx, gy], at) => {
          d += `${at ? 'L' : 'M'}${round1((gx - 0.5) * CELL - margin)},${round1((gy - 0.5) * CELL - margin)}`;
        });
        d += 'Z';
      }
    }
    return d;
  });
}

/** A community badge's width, in screen pixels: a circle round one letter, wider for "A1a". */
export const badgeWidth = (name: string) => Math.max(20, 7.5 * name.length + 8);
/** How far above its anchor a badge is drawn, in screen pixels, and its height. */
export const BADGE_RISE = 15;
const BADGE_H = 20;

/**
 * Where each community's badge goes. The file's communities sit in one
 * region each, so theirs goes above their accounts, over the middle of
 * them. Finer ones (`peak`) are often spread through their parent's ground,
 * where the middle of their accounts can fall on someone else's; theirs goes
 * over the account with the most of its own community close by, the top of
 * its field, which is where its ground is widest.
 */
export function clusterAnchors(view: GraphView, peak = false): { x: number; y: number }[] {
  const members: number[][] = view.clusters.map(() => []);
  view.cluster.forEach((c, i) => members[c].push(i));
  return members.map((list) => {
    if (!list.length) return { x: 0, y: 0 };
    if (!peak) {
      const x = list.reduce((sum, i) => sum + view.x[i], 0) / list.length;
      return { x, y: Math.min(...list.map((i) => view.y[i])) };
    }
    let best = list[0];
    let bestScore = -1;
    for (const i of list) {
      let score = 0;
      for (const j of list) score += Math.exp(-dist2(view, i, j) / (8 * REACH * REACH));
      if (score > bestScore + 1e-9) {
        best = i;
        bestScore = score;
      }
    }
    return { x: view.x[best], y: view.y[best] };
  });
}

/**
 * The badges with room at a zoom of `k` screen pixels to the unit, larger
 * communities first, each left out where it would cover one already placed.
 * Zooming in spreads them apart, so more of them show, as names do.
 */
export function badgesShown(view: GraphView, anchors: readonly { x: number; y: number }[], k: number): number[] {
  const size = view.clusters.map(() => 0);
  view.cluster.forEach((c) => (size[c] += 1));
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const out: number[] = [];
  const order = view.clusters.map((_, c) => c).sort((a, b) => size[b] - size[a] || a - b);
  for (const c of order) {
    if (!size[c]) continue;
    const w = badgeWidth(view.clusters[c]) + 4;
    const sx = anchors[c].x * k;
    const sy = anchors[c].y * k - BADGE_RISE;
    const box = { x0: sx - w / 2, y0: sy - BADGE_H / 2 - 2, x1: sx + w / 2, y1: sy + BADGE_H / 2 + 2 };
    if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) continue;
    placed.push(box);
    out.push(c);
  }
  return out.sort((a, b) => a - b);
}

/** Each coarser community's field: the sum of its parts'. */
function sumFields(fields: readonly Float64Array[], parent: readonly number[]): Float64Array[] {
  const out = Array.from({ length: Math.max(-1, ...parent) + 1 }, () => new Float64Array(fields[0]?.length ?? 0));
  fields.forEach((field, c) => {
    const into = out[parent[c]];
    for (let i = 0; i < field.length; i++) into[i] += field[i];
  });
  return out;
}

/**
 * For each field, how far it is above both `hold` and every other field at
 * each point: positive where it holds the ground. One pass finds each
 * point's highest field and the next, which is every field's rival there.
 */
function heldGround(fields: readonly Float64Array[], cells: number, hold = HOLD): Float64Array[] {
  const top = new Int32Array(cells).fill(-1);
  const first = new Float64Array(cells);
  const second = new Float64Array(cells);
  fields.forEach((field, c) => {
    for (let i = 0; i < cells; i++) {
      const v = field[i];
      if (top[i] < 0 || v > first[i]) {
        second[i] = top[i] < 0 ? 0 : first[i];
        first[i] = v;
        top[i] = c;
      } else if (v > second[i]) second[i] = v;
    }
  });
  return fields.map((field, c) => {
    const held = new Float64Array(cells);
    for (let i = 0; i < cells; i++) held[i] = Math.min(field[i] - hold, field[i] - (top[i] === c ? second[i] : first[i]));
    return held;
  });
}

/* ------------------------------------------------------------------ */
/* Finding and counting                                                 */
/* ------------------------------------------------------------------ */

const fold = (s: string) => s.trim().replace(/^@/, '').toLowerCase();

/**
 * The accounts in a view whose handle or DID contains the query, best
 * first: a handle that is the query, then one that starts with it, then by
 * links, so a common fragment turns up the accounts most of the graph
 * knows.
 */
export function searchNodes(sample: GraphSample, view: GraphView, query: string, limit = Infinity): number[] {
  const q = fold(query);
  if (!q) return [];
  const rank = (pos: number): number => {
    const node = sample.nodes[view.ids[pos]];
    const handle = node.handle.toLowerCase();
    if (handle === q || node.did === q) return 0;
    if (handle.startsWith(q)) return 1;
    if (handle.includes(q)) return 2;
    return q.startsWith('did:') && node.did.startsWith(q) ? 3 : -1;
  };
  const found: { pos: number; rank: number }[] = [];
  view.ids.forEach((_, pos) => {
    const r = rank(pos);
    if (r >= 0) found.push({ pos, rank: r });
  });
  found.sort((a, b) => a.rank - b.rank || view.degree[b.pos] - view.degree[a.pos] || a.pos - b.pos);
  return found.slice(0, limit).map((f) => f.pos);
}

/** The account a handle or DID names, as an index into the file's accounts, or -1. */
export function nodeNamed(sample: GraphSample, name: string): number {
  const q = fold(name);
  return q ? sample.nodes.findIndex((node) => node.did === q || node.handle.toLowerCase() === q) : -1;
}

/**
 * The view to draw: the one asked for, unless the account asked for is
 * only drawn in another. A link to an account opens on a view that has it,
 * whichever view the link was made in.
 */
export function viewFor(sample: GraphSample, viewId: string, name: string): string {
  const id = nodeNamed(sample, name);
  const draws = (view: GraphViewData) => id < 0 || view.nodes === null || view.nodes.includes(id);
  const asked = sample.views.find((view) => view.id === viewId);
  if (asked && draws(asked)) return asked.id;
  return (sample.views.find(draws) ?? sample.views[0]).id;
}

/** The position in a view of the account a handle or DID names, or -1. */
export function findNode(sample: GraphSample, view: GraphView, name: string): number {
  const q = fold(name);
  if (!q) return -1;
  return view.ids.findIndex((id) => sample.nodes[id].did === q || sample.nodes[id].handle.toLowerCase() === q);
}

/** How many of the given accounts hold each value of a facet. */
export function facetCounts(sample: GraphSample, view: GraphView, facet: number, among?: readonly number[]): number[] {
  const counts = sample.facets[facet].values.map(() => 0);
  for (const pos of among ?? view.ids.map((_, i) => i)) counts[sample.nodes[view.ids[pos]].f[facet]] += 1;
  return counts;
}

/** The share of counted accounts outside a facet's muted values, in percent, or null with nothing counted. */
export function facetShare(facet: GraphFacet, counts: readonly number[]): number | null {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (!total) return null;
  const outside = counts.reduce((sum, n, i) => sum + (facet.values[i].muted ? 0 : n), 0);
  return (100 * outside) / total;
}

/** Each community's accounts, most linked first. */
export function clusterMembers(view: GraphView): number[][] {
  const out: number[][] = view.clusters.map(() => []);
  view.cluster.forEach((c, pos) => out[c].push(pos));
  out.forEach((list) => list.sort((a, b) => view.degree[b] - view.degree[a] || a - b));
  return out;
}

/* ------------------------------------------------------------------ */
/* The window onto the drawing                                          */
/* ------------------------------------------------------------------ */

/** Where the drawing sits in its box: a drawing point (x, y) is at (x·k + tx, y·k + ty). */
export type GraphTransform = { k: number; x: number; y: number };

/** The transform that shows the whole drawing, centred, in a box. */
export function fitTransform(view: GraphView, width: number, height: number, pad = 12): GraphTransform {
  const k = Math.max(0.05, Math.min((width - 2 * pad) / view.width, (height - 2 * pad) / view.height));
  return { k, x: (width - view.width * k) / 2, y: (height - view.height * k) / 2 };
}

/**
 * How much a dot grows on screen as the drawing zooms: less than the
 * distances between dots do, so zooming in pulls a crowd apart instead of
 * only making it bigger. `k` is the zoom as a multiple of the one that fits
 * the drawing in its box.
 */
export const dotGrowth = (k: number) => Math.max(0.7, k) ** 0.45;

/**
 * How big the dots start out, for a drawing that fits its box at `fit`
 * pixels to the unit: on a phone the whole map is a third the width it is
 * on a desk, and dots drawn the same size there would be one blot.
 */
export const dotScale = (fit: number) => Math.min(1.15, Math.max(0.45, fit ** 0.6));

/** The account nearest a point of the drawing, within `reach` of its dot's edge, or -1. */
export function nodeAt(view: GraphView, x: number, y: number, reach: number, scale = 1): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < view.ids.length; i++) {
    const d = Math.hypot(view.x[i] - x, view.y[i] - y) - view.r[i] * scale;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return bestD <= reach ? best : -1;
}

export type GraphLabel = {
  pos: number;
  text: string;
  /** Set to the left of its dot rather than the right. */
  left: boolean;
};

/** A handle's width on screen at the map's label size, near enough to keep labels off each other. */
const labelWidth = (text: string) => text.length * 6.4 + 10;
const LABEL_H = 15;
/** A handle longer than this is cut short on the map; the panel and the tooltip have it whole. */
const LABEL_MAX = 30;

/**
 * The names the map has room for at a zoom of `k` screen pixels to the
 * unit, where a dot is drawn `grow` times its radius: `first` (the picked
 * account and whoever the pointer is on) always, then the most linked
 * accounts for as long as their names don't run into one already placed.
 * Zooming in spreads the accounts out, so more of them are named; `max`
 * keeps a zoomed-out map from filling with text. They follow the zoom and
 * not where the window is, so panning never makes one come and go.
 */
export function labelPlan(
  sample: GraphSample,
  view: GraphView,
  k: number,
  grow: number,
  max: number,
  first: readonly number[] = [],
  among?: ReadonlySet<number>,
): GraphLabel[] {
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const out: GraphLabel[] = [];
  const seen = new Set<number>();
  const tryPlace = (pos: number, force: boolean) => {
    if (seen.has(pos)) return;
    const sx = view.x[pos] * k;
    const sy = view.y[pos] * k;
    const handle = sample.nodes[view.ids[pos]].handle;
    const text = handle.length > LABEL_MAX ? `${handle.slice(0, LABEL_MAX - 1)}…` : handle;
    const w = labelWidth(text);
    const gap = view.r[pos] * grow + 3;
    // To the right of its dot, unless that runs off the drawing and the left does not.
    const left = sx + gap + w > view.width * k && sx - gap - w >= 0;
    const x0 = left ? sx - gap - w : sx + gap;
    const box = { x0, y0: sy - LABEL_H / 2, x1: x0 + w, y1: sy + LABEL_H / 2 };
    if (!force && placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) return;
    seen.add(pos);
    placed.push(box);
    out.push({ pos, text, left });
  };
  for (const pos of first) tryPlace(pos, true);
  const order = view.ids.map((_, i) => i).sort((a, b) => view.degree[b] - view.degree[a] || a - b);
  for (const pos of order) {
    if (out.length >= max + first.length) break;
    if (among && !among.has(pos)) continue;
    tryPlace(pos, false);
  }
  return out;
}

/**
 * How many names a map at this zoom is given room for, beyond the picked
 * ones: more as it zooms in, and fewer to begin with where the whole map
 * fits in a small box.
 */
export const labelBudget = (k: number, fit: number) => Math.round(Math.min(400, 14 * (k / fit) ** 2 * Math.min(1, fit) ** 1.5));
