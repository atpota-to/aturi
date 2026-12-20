#!/usr/bin/env node
/**
 * Builds the social graph explorer's built-in sample
 * (public/samples/graph/simcluster.json) from the snapshot it was gathered
 * as: one row per account, with its PDS, its place on the map, its community
 * and the accounts it is mutuals with.
 *
 *   node scripts/build-graph-sample.mjs path/to/simcluster-members.json
 *
 * The input is the `{ rows, meta }` file the gathering scripts wrote
 * (fetch_labels.py … build_datasets.py, kept in that file's `meta`). It is
 * not in this repository: the sample changes only when someone gathers the
 * snapshot again and runs this over it.
 *
 * What this does is reshape, not compute: every position, community and
 * mutual pair is the snapshot's. Each pair is written once, not from both
 * ends, and the gathering scripts are left out, which takes the file from
 * 457 KB to about half that. The format is the one `parseGraph` reads
 * (src/lib/networkGraph.ts).
 *
 * The sample's blocks layer is not in the snapshot: gather-graph-blocks.mjs
 * reads it from the network and writes it into the built file. Building
 * again keeps it for as long as the accounts are the same ones.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const input = process.argv[2];
if (!input) {
  console.error('usage: node scripts/build-graph-sample.mjs path/to/simcluster-members.json');
  process.exit(1);
}
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../public/samples/graph/simcluster.json');

const { rows, meta } = JSON.parse(readFileSync(input, 'utf8'));
// The snapshot's own notes on how it was made, without the sentences that
// point into its working files (a column name, a script), which mean nothing
// to someone reading the tool.
const note = (label) =>
  meta
    .find((m) => m.label === label)
    ?.value.replace(/ 'mutuals' lists the n of each mutual\./, '')
    .replace(/ Of the layouts compared in layout_check\.py it best keeps[^.]*\./, '');
const gathered = note('Gathered');

/**
 * Accounts on active hosts known to Bluesky's relay on the day the snapshot
 * was gathered (relay1.us-east.bsky.network, com.atproto.sync.listHosts),
 * without the Bridgy Fed bridge. The whole-network rate the sample's own is
 * set against.
 */
const NETWORK = { independent: 416_667, bluesky: 41_230_410 };

const HOSTING = ['Large host', 'Small host', 'Personal host', 'Host offline', 'Bluesky'];
const GROUPS = ['simcluster', 'simfriends'];
const ORIGINS = ['Moved from Bluesky', 'Started independent', 'did:web (no history)'];
const BLUESKY = 'Bluesky’s servers';

const indexIn = (list, value, what) => {
  const i = list.indexOf(value);
  if (i < 0) throw new Error(`unknown ${what}: ${value}`);
  return i;
};

// Independent hosts, busiest first, then Bluesky's servers as one entry: an
// account on one of Bluesky's ninety hosts is on Bluesky's servers.
const perHost = new Map();
for (const r of rows) if (r.operator === 'Independent') perHost.set(r.host, (perHost.get(r.host) ?? 0) + 1);
const hosts = [...perHost].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([host]) => host);

const month = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

rows.forEach((r, i) => {
  if (r.n !== i) throw new Error(`row ${i} is numbered ${r.n}`);
});

const nodes = rows.map((r) => {
  const independent = r.operator === 'Independent';
  const facts = [];
  if (independent) {
    facts.push(['PDS', r.host]);
    if (r.hostAccounts != null) facts.push(['Accounts on that host', r.hostAccounts.toLocaleString('en-US')]);
    if (r.origin === 'Moved from Bluesky' && r.leftBluesky) facts.push(['Left Bluesky’s servers', month(r.leftBluesky)]);
  }
  if (r.status !== 'active') facts.push(['Status', 'PDS unreachable when gathered']);
  return {
    did: r.did,
    handle: r.handle,
    f: [
      indexIn(HOSTING, r.hosting, 'hosting'),
      indexIn(GROUPS, r.group, 'group'),
      independent ? indexIn(ORIGINS, r.origin, 'origin') : ORIGINS.length,
      independent ? hosts.indexOf(r.host) : hosts.length,
    ],
    ...(facts.length ? { facts } : {}),
  };
});

// Each mutual pair once, under the lower-numbered account.
const links = rows.map((r) =>
  String(r.mutuals || '')
    .split(' ')
    .filter(Boolean)
    .map(Number)
    .filter((n) => n > r.n)
    .sort((a, b) => a - b),
);
const pairs = links.reduce((sum, l) => sum + l.length, 0);

function view(id, label, key, about) {
  const members = rows.filter((r) => r[`${key}Cluster`]);
  const clusters = [...new Set(members.map((r) => r[`${key}Cluster`]))].sort();
  return {
    id,
    label,
    about,
    nodes: members.length === rows.length ? null : members.map((r) => r.n),
    x: members.map((r) => Number(r[`${key}X`].toFixed(4))),
    y: members.map((r) => Number(r[`${key}Y`].toFixed(4))),
    c: members.map((r) => clusters.indexOf(r[`${key}Cluster`])),
    clusters,
  };
}

const share = (list) => (100 * list.filter((r) => r.operator === 'Independent').length) / list.length;
const pct = (n) => `${n.toFixed(1)}%`;
const core = rows.filter((r) => r.group === 'simcluster');
const friends = rows.filter((r) => r.group === 'simfriends');
const networkShare = (100 * NETWORK.independent) / (NETWORK.independent + NETWORK.bluesky);

const sample = {
  id: 'simcluster',
  title: 'Simcluster',
  gathered,
  summary:
    'The accounts the labeler mods.ver.ooo labels simcluster or simcluster-friends, joined wherever two of them follow each other. Accounts with the same mutuals sit together.',
  link: { one: 'mutual', many: 'mutuals', sentence: 'follow each other' },
  highlights: [
    { value: pct(share(core)), label: 'of the simcluster is on independent hosts' },
    { value: pct(share(friends)), label: 'of the simfriends' },
    { value: pct(networkShare), label: 'of the whole network' },
    { value: `${Math.round(share(core) / networkShare)}×`, label: 'the network rate, for the simcluster' },
  ],
  facets: [
    {
      key: 'hosting',
      label: 'Kind of host',
      share: 'on independent hosts',
      values: [
        { label: 'Large host', hint: '100+ accounts' },
        { label: 'Small host', hint: '6–99' },
        { label: 'Personal host', hint: '1–5' },
        { label: 'Host offline' },
        { label: BLUESKY, muted: true },
      ],
    },
    { key: 'group', label: 'Label', values: [{ label: 'Simcluster' }, { label: 'Simfriends' }] },
    {
      key: 'origin',
      label: 'Hosting history',
      values: [
        { label: 'Moved off Bluesky’s servers' },
        { label: 'Started independent' },
        { label: 'did:web, no history' },
        { label: 'On Bluesky’s servers', muted: true },
      ],
    },
    {
      key: 'host',
      label: 'PDS host',
      list: true,
      values: [...hosts.map((label) => ({ label })), { label: BLUESKY, muted: true }],
    },
  ],
  nodes,
  // The first view is the one the explorer opens on.
  views: [
    view('full', 'With simfriends', 'full', 'Simcluster and simcluster-friends together.'),
    view('core', 'Simcluster only', 'core', 'The accounts labelled simcluster.'),
  ],
  links,
  notes: [
    ['Membership', note('Membership')],
    ['PDS', note('PDS')],
    ['Mutuals', note('Mutuals')],
    ['Positions', note('Positions')],
    ['Communities', note('Clusters')],
    ['History', note('History')],
    ['Handles', note('Handles')],
    [
      'Network rate',
      `Accounts on active hosts known to Bluesky’s relay (relay1.us-east.bsky.network, com.atproto.sync.listHosts), without the Bridgy Fed bridge: ${NETWORK.independent.toLocaleString('en-US')} on independent hosts of ${(NETWORK.independent + NETWORK.bluesky).toLocaleString('en-US')}. It counts deactivated accounts, so it is approximate.`,
    ],
  ],
};

// Blocks index the accounts by position, so they carry over only onto the same accounts in the same order.
let blocks = 'no blocks layer';
if (existsSync(OUT)) {
  const before = JSON.parse(readFileSync(OUT, 'utf8'));
  if (before.blocks && before.nodes.length === nodes.length && before.nodes.every((n, i) => n.did === nodes[i].did)) {
    sample.blocks = before.blocks;
    sample.notes.push(...before.notes.filter(([term]) => term === 'Blocks'));
    blocks = 'blocks layer kept';
  } else if (before.blocks) {
    blocks = 'blocks layer dropped: the accounts changed, so run scripts/gather-graph-blocks.mjs';
  }
}

mkdirSync(dirname(OUT), { recursive: true });
const json = JSON.stringify(sample);
writeFileSync(OUT, `${json}\n`);
console.log(
  `${OUT}\n${nodes.length} accounts, ${pairs.toLocaleString('en-US')} pairs, ${hosts.length} independent hosts, ${blocks}, ${(json.length / 1024).toFixed(0)} KB`,
);
console.log(sample.highlights.map((h) => `${h.value} ${h.label}`).join('\n'));
