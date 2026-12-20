# Plan: graphs for any account in the Social graph explorer

Status: not started. Phase 1 is the next piece of work; phase 2 follows it;
phase 3 is parked behind a decision.

The Social graph explorer (`/tools/graph`, PR #140) draws one built-in
sample. This plan takes it to graphs built for any list, starter pack or
account, a distance check between any two accounts, saved snapshots, and
(only if it earns its cost) an index of the whole network's follows.

## What exists

- `src/lib/networkGraph.ts`: the graph file format (`GraphSample`,
  `parseGraph`) and everything the drawing needs (`buildView`, links,
  chains, territories, search, labels). Pure, tested.
- `src/components/explore/network/`: the map (`NetworkCanvas`), the panel
  (`NetworkSide`), the view that wires them (`NetworkView`), the full-screen
  shell (`NetworkExplorer`), the address helpers (`open.ts`: `?view=`,
  `?account=`, `?with=`, `#graph`), and `useGraphSample.ts`.
- `src/components/tools/SocialGraph.tsx`: the tool page.
- `public/samples/graph/simcluster.json`, built by
  `scripts/build-graph-sample.mjs` from a snapshot gathered offline. Its
  positions and communities were computed in Python; the explorer computes
  neither.
- A blocks layer (`?layer=blocks`): the same map with the lines for who
  blocks whom, from the file's optional `blocks` (`GraphBlockData`).
  `scripts/gather-graph-blocks.mjs` reads it for a file: each account's
  block records, and `getRelationships` for every pair.
- Finer communities (`?split=1`, `?split=2`): `src/lib/networkCommunities.ts`
  is a pure, tested Louvain (`louvain`, `modularity`), run several times
  with seeded shuffles (`splitLinks`, which also scores each group's
  firmness), and `communityLevels`, which splits each of a view's
  communities by its own links, once or twice, so the finer ones nest
  inside the file's. Computed in the browser; the file is unchanged.
- Community portraits: picking a community in the panel opens a short
  portrait under its row (`NetworkPortrait.tsx`): activity, how much of its
  replies, reposts and likes stay inside it, topics and tone from model
  ratings of sampled posts, the outside accounts and apps it favours, and
  other measures where it stands apart, each against the rest of the map
  or of its parent community. Group figures only, from a second static
  file, `public/samples/graph/<id>-portraits.json` (format and lookup in
  `src/lib/networkPortraits.ts`). A portrait is filed under its exact
  members, so a change to the communities hides it rather than showing a
  stale one; a test fails until the file is rebuilt.
- `scripts/graph-analysis/`: the offline pipeline behind the portraits
  (gather each account's posts, likes and follows; draw and rate posts;
  compare; write the portraits and a long report). The data it gathers stays
  in an ignored cache folder; its README says how to rerun it.
- The explorer opens on the file's first view; the sample now lists "With
  simfriends" first, and the map is coloured by community by default.

The map reads any file `parseGraph` accepts, so every phase below produces
that format and leaves the map, panel, search and pair view alone.

## Starting a session on this

- Read `AGENTS.md` first. Its "no new dependencies" rule was waived for d3
  only; anything else needs asking.
- The explorer is on `claude/beautiful-goodall-0bsnrv` (PR #140, base
  `testing`). Once that has merged, branch from `testing`.
- Settle D1 to D5 below with the owner before writing code; each is a
  suggestion, not a ruling.
- One phase per pull request. Phase 1 splits cleanly in two if it runs
  long: the builder (1.1 to 1.4), then distance (1.5).

## Decisions to confirm before starting

- **D1 (links):** a link is a mutual follow, as in the sample. One-way
  follows are read anyway, so a later "any follow" option costs no requests.
- **D2 (size):** a live build stops at 300 accounts and says what it left
  out. Larger sets are built by script (phase 2).
- **D3 (dependencies):** layout uses d3-force (already added). Community
  detection is written here, not taken from a library: done, as
  `src/lib/networkCommunities.ts` (see "What exists").
- **D4 (the header field):** the tool's field becomes the source ("A list,
  starter pack or account"), with the sample as an example chip. Finding an
  account stays in the map's own search box.
- **D5 (snapshots):** curated graphs are static files in the repository;
  saved ones go in the existing Postgres through the store driver
  (`src/lib/oauth/server/store/`), with no new package.

## Phase 1: build a graph live, and check distance (no database)

### 1.1 Sources

A source names a set of accounts. Kept in the address as `?graph=`:

| `?graph=` | Members come from |
|---|---|
| `sample:simcluster` (default) | the static file |
| `list:<at-uri>` | `app.bsky.graph.getList`, 100 a page (`getList` in `src/utils/atproto/appview.ts`) |
| `starterpack:<at-uri>` | `app.bsky.graph.getStarterPack`, then its list (no reader yet) |
| `mutuals:<did>` | the account, plus the accounts it follows that follow back |

The field accepts a bsky.app list or starter pack link, an AT URI, or a
handle (which means `mutuals:`). Past the cap (D2), keep the first 300 and
say how many were left out.

### 1.2 Reading the links

For each member, which other members it follows. `getRelationships` answers
both directions for up to 30 accounts a request, so asking member *i* only
about the members after it covers every pair once: about N(N-1)/60 requests
(300 accounts: 1,500; 500: 4,200). For a member that follows few accounts,
reading its follow records (follows / 100 requests) is cheaper; choose per
member from `followsCount`, as `mutualStrategy` does in
`src/lib/tools/mutuals.ts`.

`getRelationships` also reports blocks (`blocking`, `blockedBy`, and the
same two `…ByList`), so the pass that reads the links fills the built
graph's `blocks` for no more requests; only the month each block was made
needs the accounts' own records.

Reuse from `src/utils/atproto/graphData.ts`: `Ctx`, `getJson`, `pool`,
`chunk`, `profilesFor`, `readFollows`, and `relationshipsWith` (private
today: export it). Take the 429 handling (`ratelimit-reset`, wait, retry)
from `src/lib/tools/mutualsClient.ts`. Bluesky documents 3,000 requests per
5 minutes per IP; keep concurrency at `LIMITS.concurrency` and abort when
the visitor leaves.

Progress is published as it goes ("Reading follows: 120 of 300 accounts"),
through `useToolRun` in `src/components/tools/useToolQuery.ts`.

A finished build is kept in the browser for a day, keyed by source, with
"Read again" to rebuild. Follow `src/utils/atproto/graphStore.ts` but give
built graphs their own object store: `storeGraph` clears every entry whose
schema differs from the one it is writing, so sharing the Graph tab's store
would wipe its reads.

### 1.3 Positions and communities

New pure module, `src/lib/networkBuild.ts`, with tests:

- `communities(links)`: Louvain at resolution 1, deterministic. Reuse
  `splitLinks` from `networkCommunities.ts` (best of several seeded runs,
  groups under `MIN_GROUP` folded into the one they link to most) and letter
  the result A, B, C by size; on the sample it matches the file's own
  communities (the core view exactly, the full view on 99.4% of pairs).
- `layout(links)`: the sample's method. Link each account to the 8 whose
  links overlap most with its own (Jaccard), run d3-force on that graph for
  a fixed number of ticks from d3's deterministic start, then rotate so the
  long axis runs across and scale to [-1, 1]. In a Web Worker past about
  150 accounts.
- `assemble(members, relations)`: the `GraphSample`, with `links[i]` listing
  only later accounts, one view, a `gathered` date, and notes saying how it
  was read.

Same input, same drawing: tests assert both functions twice over.

### 1.4 Facets (optional in this phase)

A built graph is valid with no facets (the map then colours by community).
The sample's hosting facets need each account's PDS, one DID document each:
N more requests. Add "Kind of host" and "PDS host" if the budget allows,
behind the same progress line.

### 1.5 Distance between any two accounts

Inside a built graph the pair pane already gives the exact chain. For any
two accounts on the live network:

1. Direct: one `getRelationships(a, [b])`.
2. Two hops: read a's follows, then ask which of them follow b
   (`followedByFollows` in `graphData.ts` does exactly this), and the same
   from b's side. About (follows of a + follows of b) / 30 requests.
3. Otherwise: "three or more", not searched.

Pure classifier in `src/lib/`, fetch in `src/utils/atproto/`. Shown in the
pair pane as an "On the whole network" section that runs on click, with the
accounts in between listed by name. It must say what it read (follows
capped at N) so "three or more" is never read as proof.

### Done when

- A list link, a starter pack link and a handle each build a graph that the
  existing map, search, panel and pair view work on unchanged.
- A 300-account build finishes without tripping the rate limit, shows
  progress, can be abandoned, and reloads from the browser's store.
- The same source builds the same picture twice.
- Two accounts two hops apart show the accounts between them; a direct pair
  says so in one request.
- `npm run lint && npm run typecheck && npm test && npm run build`, and a
  browser pass on desktop and phone widths, full screen included.

## Phase 2: saved snapshots

So a built graph loads at once, can be linked to, and can be bigger than a
browser should build.

- **Curated, static (first):** generalise the build script to
  `scripts/build-graph.mjs <source>`, running the phase 1 builder in Node
  and writing `public/samples/graph/<id>.json`. Add the id to
  `GRAPH_SAMPLES` in `useGraphSample.ts`. No infrastructure; this is also
  how sets over the 300 cap get built.
- **Saved by visitors (second):** a `graph_snapshots` table (id, source,
  title, built_at, built_by, accounts, links, format version, body) through
  the store driver. Routes under `src/app/api/tools/graph/`:
  - `GET /api/tools/graph/[id]`: public, cached; the body never changes for
    an id.
  - `POST /api/tools/graph`: signed in only; checked with `parseGraph`;
    capped at 1 MB (the 537-account sample is 185 KB); rate limited with
    `src/lib/oauth/server/rateLimit.ts`.
  - `DELETE /api/tools/graph/[id]`: the account that saved it.
  Address: `?graph=saved:<id>`.
- **Age:** every graph shows when it was read. "Read again" builds a new
  snapshot; it does not edit the old one.
- **When the database is away:** the tool still builds live and opens the
  static samples. A saved link says the snapshot is unavailable.
- **Privacy:** a snapshot holds public data only (DIDs, handles, who follows
  whom), but it outlives changes: an account that later deactivates is
  still in it. Expire saved snapshots (90 days suggested), let the saver
  delete, and keep `?graph=saved:` pages out of search indexes.

### Done when

- `node scripts/build-graph.mjs list:<uri>` writes a file the tool opens.
- A signed-in visitor saves a built graph and the link opens it signed out.
- With the database unreachable, the sample and live builds still work.

## Phase 3: an index of the whole network's follows (parked)

**Build it only if** the product needs one of: the exact distance between
arbitrary accounts at three hops or more, communities or bridges found
across the whole network, or "who connects these two groups". Phases 1 and
2 need none of it.

**First, look for one.** Constellation already answers "who follows X" for
any account. If it, or another public index, can answer multi-hop
questions, integrate that instead.

If it is built:

- **A separate service and repository.** Not the Next app, and not rows in
  Postgres: about 47 million accounts and roughly 4 billion follows (one
  secondary figure; measure before sizing). Bluesky's own graph service
  held 164 million follows in 6.5 GB of RAM and 1.6 GB on disk as Roaring
  bitmaps; today's graph is about 24 times that.
- **Store:** DID to 32-bit id; follows and followers per account as Roaring
  bitmaps or sorted id arrays, in memory or memory-mapped, flushed to disk.
- **Ingest:** backfill every repository's `app.bsky.graph.follow` records
  from a relay (`com.atproto.sync.listRepos`, then each repo), then follow
  Jetstream for creates and deletes, and for accounts deactivated, deleted
  or taken down.
- **The hard part:** an unfollow arrives as a record key, not as who was
  unfollowed. Either keep a key-to-target map for every follow (tens of GB
  more) or re-read repositories on a schedule. Decide this first.
- **API:** `neighbors`, `intersect` (accounts in common, with counts),
  `distance` (two-way search, capped at four hops, returns a shortest
  path), and `health` with how far behind the firehose it is.
- **In aturi:** one environment variable for its URL, a server route that
  proxies and caches, and the phase 1 two-hop check as the fallback when it
  is unset or behind.
- **Cost:** an always-on machine with 64 to 128 GB of RAM, days of
  backfill, and someone watching it.

## Not in this plan

- Engagement (likes, replies) as links; only follows.
- Editing a graph by hand, or merging two.
- iOS: the tool stays on `ToolPlaceholder` there (it opens the web page).

## Sources for the figures

- Rate limits: https://docs.bsky.app/docs/advanced-guides/rate-limits
- Bluesky's graph service: https://jazco.dev/2024/04/20/roaring-bitmaps/
- Follow count (secondary): https://www.instantpress.co/blog/bluesky-statistics-2026
