# Plan: the next round of changes to the Atmosphere MCP

Status, 20 December 2026: a proposal, with parts A and B.1 since built.
Section 7 lists the decisions that need the maintainer.

This round is limited to changes that make sense before any usage data
exists. Tool-call logging was added in `e088da9`, and a review of the logs is
scheduled for 4 January 2027 (it first checks that the commit has reached
production). Anything that depends on how the tools are used waits for that
review and is listed in part B under "Wait for the usage review".

The work falls into five parts, labelled A to E. Section 6 gives the order,
which is not alphabetical.

| Part | What | Needs the SDK upgrade |
| --- | --- | --- |
| A | Refresh the documentation indexes (done) | No |
| B | One merge (done) and one composite | No |
| C | SDK upgrade | n/a |
| D | Usage skills | Yes |
| E | Builder skills | Yes |

[`mcp-skills-plan.md`](mcp-skills-plan.md) covers how skills are served, the
client support table, the SDK options and the build steps. This plan does not
repeat them.

## Ground rules for renames

- The landing page already says "Beta means tool names and result shapes can
  still change. Nothing should pin to them yet." (`MCP_LIMITS` in
  `src/lib/mcp/about.ts`). A rename is within what was promised.
- Rename once. Every rename in this round ships in one deploy, so anyone who
  adjusts does it once.
- `tools/list` carries a one-hour public cache hint since `e088da9`. For up to
  an hour after a rename deploys, a client holding the old list can call the
  old name and get "unknown tool" (`-32602`). Acceptable in beta, and another
  reason to deploy renames together.
- Claude Code users who allowlisted a tool by name (for example
  `mcp__atmosphere__get_followers`) lose that permission when the name goes.
- A merge must not take anything away: every input the old tools accepted has
  to stay reachable through the new one.
- There is no changelog page. A dated line in the README's MCP section is the
  minimum, so the change is written down somewhere outside git history.

## A. Refresh the documentation indexes

Done on 20 December 2026, in the commit after this plan. What it found and
changed:

- **230 of the 544 index entries returned 404.** Every one was a lexicon: 164
  `app.bsky`, 58 `chat.bsky`, six `site.standard`, plus
  `com.germnetwork.declaration` and `internal.bsky.actor.getProfiles`. Bluesky
  moved the `app.bsky` and `chat.bsky` lexicons from `bluesky-social/atproto`
  to a new `bluesky-social/bsky` repository (the atproto repo's
  `lexicons/README.md` says so), so `get_api_method` and the site's XRPC
  console could not load Bluesky's own lexicons. No documentation page was
  broken.
- `scripts/build-docs-manifest.mjs` now takes a fifth clone (`--bsky`) and
  links each lexicon into the repository that owns it: `com.atproto` and
  `tools.ozone` from `atproto`, `app.bsky`, `chat.bsky` and `network.bsky`
  from `bsky`. A test checks that mapping for every entry.
- The eight lexicons outside those namespaces are gone from the index. They
  were third-party or internal schemas that used to sit in the atproto repo's
  `lexicons/` folder and now live only in its `lexicons-overrides/`, which
  holds the SDK's local copies rather than canonical definitions.
  `get_lexicon_schema` still reads `site.standard` and other published
  lexicons from the network.
- 87 lexicons were added, 402 to 481 in all. 39 are spaces
  (`com.atproto.space.*` 30, `com.atproto.memberspace.*` 6,
  `com.atproto.managedspace.*` 2, `com.atproto.personalspace.*` 1), 22 are
  Ozone, eight are `network.bsky.jetstream`, and the rest are new methods in
  existing namespaces.
- Eight documentation pages were added, 142 to 150: six guides
  (`moderating-spaces`, `private-app-tutorial`, `product-guidelines`,
  `space-sync`, `spaces`, `spaces-data`), the `specs/space` specification,
  and one bsky.network page. An earlier draft of this plan also listed
  `guides/applications`; that folder holds only images.
- `scripts/check-docs-manifest.mjs` now reports all 631 entries resolving.

One limit of the reader remains: `read_atproto_doc` returns a page's raw MDX.
The product guidelines page draws its lexicon decision tree as a diagram
component, and the tree's text lives in that component's alt text, which raw
MDX does not include. The paragraphs after the diagram cover the three
outcomes, so the loss is partial. Part E's lexicon skill carries the
questions itself rather than depending on the diagram.

Nothing checks for upstream moves between rebuilds. The 4 January review
could run `check-docs-manifest.mjs`; a scheduled run would catch the next
move sooner.

## B. Merges and composites

### Do now

**1. Merge `get_follows` and `get_followers`.** Done on 20 December 2026.
They were one tool under two names: both were registered by a single loop in
`src/lib/mcp/tools/bsky.ts`, took the same input (`actor`, `limit` 1 to 100,
`cursor`), called the same `getSocialGraph` helper, and returned the same
shape, which already included a `direction` field. Now there is one
`get_follows` with an optional `direction` of `follows` (the default) or
`followers`.

- Existing `get_follows` calls keep working unchanged. Only `get_followers`
  callers have to change.
- `get_post_engagement` in the same file already picks its list with a `kind`
  argument (`likes`, `reposts` or `quotes`), so this matches an existing
  pattern.
- The saving is small. Measured through the route on 20 December,
  `tools/list` went from 45,803 to 45,407 bytes: 396 bytes, under 1%, and
  about half the 750 bytes estimated beforehand, because the merged tool has
  to describe its `direction` argument. The case for the merge is that it
  removes a choice the model had to make for no reason, not the bytes.

**2. Optional extras on `describe_repo`, for an account overview.** The
`explore_account` prompt, and the `investigate-account` skill proposed below,
chain five calls: `resolve_identity`, `get_identity_history`,
`describe_repo`, `get_backlinks` and `get_profile`. `describe_repo` already
resolves the identity and fetches the Bluesky profile. Adding an optional
`include` list covers the other two:

- `identity_history`: a summary of the PLC audit log (when the DID was
  created, handle changes, PDS moves, key rotations), not the full log. For a
  `did:web` account there is no audit log, so this returns null with a reason.
- `backlink_counts`: Constellation's totals of what references the account,
  grouped by collection.

With nothing in `include`, the tool behaves exactly as it does now, so this
is additive and breaks no one. When something is included, the parts run in
parallel inside the existing 25-second budget (`budget.ts`). If one part
fails, the result still carries the others and marks the failed part with its
error code, rather than failing the whole call.

The alternative is a new `get_account_overview` tool. A model looking for
"who is this account" would find that name more easily than
`describe_repo`, but it would overlap `describe_repo` almost entirely and add
a tool. The `describe_repo` description can say it is the starting point for
an account, and the server instructions already send account questions to
`resolve_identity` and then `describe_repo`.
Recommended: the `include` option.

Net effect of both: 50 tools become 49, and the common account investigation
goes from five calls to one.

### Wait for the usage review

| Candidate | Why it is not a no-brainer |
| --- | --- |
| `list_trending_lexicons`, `list_new_lexicons` and `list_lexicon_movers` as one `list_lexicon_trends` with a `view` argument | They share `window` and `limit`, but `sort` and `compare` apply only to trending, `minAccounts` and `sample` only to new, and `direction` only to movers. The merged schema would have to explain in prose which arguments apply to which view, and the model would have to follow it. The `whats_happening` prompt names all three and would need rewriting. The logs will show whether all three are used. |
| `get_atmosphere_weather` and `get_weather_history` | The results have different shapes. A merged tool would return one of two shapes depending on an argument. |
| A "network pulse" composite (trends, movers, new lexicons and the weather in one call) | Expensive, and possibly better as a skill. Depends on whether people ask this question at all. |
| A `concise` / `detailed` switch on large results | Anthropic suggests this pattern for tools with large responses. The byte counts in the logs will show which tools need it. |

### Not planned

- `resolve_identity` and `resolve_identities`. The single tool takes a handle,
  DID or URI and returns a DID document; the batch tool takes 1 to 100 DIDs and
  returns PLC creation dates and counts. Merged, it would be one tool with two
  unrelated modes.
- `sample_recent_records` and `sample_jetstream`: different sources, with
  different freshness.
- `get_record` and `get_space_record`: different address schemes.
  `get_record` already points callers with an `at:space` address to
  `get_space_record`.
- `list_feeds`, `list_lists` and `get_starter_packs`: related ("things an
  account published") but different results, and `list_feeds` also has
  popular and suggested modes.

## C. SDK upgrade

Unchanged from section 5 of the skills plan, and still waiting on a decision:
`@modelcontextprotocol/server` 2.6.0 with `mcp-handler` 2.6.0 (current; adds
`@opentelemetry/api` as a dependency), or 2.4.0 (no new dependency; wires
skills through a call that 2.6.0 deprecates). Only parts D and E need it, so
A and B can ship first.

## D. Usage skills

These follow section 4 of the skills plan, with one change.

| Skill | What it covers |
| --- | --- |
| `investigate-account` | Successor to the `explore_account` prompt. Uses `describe_repo` with `include` if B.2 has shipped, and explains how to read the signals: `did:plc` against `did:web`, a self-hosted PDS against Bluesky's, handle changes and key rotations. |
| `research-a-lexicon` | Everything about one record type: the NSID's authority, the published schema, whether activity is growth or a spike, which fields records set in practice, real examples. |

The change: drop `atproto-docs-lookup` as its own skill. Its rule (check the
documentation tools before answering from memory, cite source URLs, and keep
the specification, Bluesky's app lexicons and proposals apart) goes into each
builder skill in part E instead. The developers it was meant for get it there,
and every client that supports skills loads one fewer description into every
conversation.

Later candidates stay as they were: `network-pulse`, `trace-a-post`, and a
spaces and groups skill once that spec leaves beta.

## E. Builder skills

These are for people building apps on atproto with a coding agent. Coding
agents are also where skill support is furthest along: Claude Code, VS Code,
opencode and Kiro (section 2 of the skills plan).

### What already exists

On 17 December 2026 Bluesky published
[Product Guidelines](https://atproto.com/guides/product-guidelines) on
atproto.com, announced in Jim Ray's post
[Product Guidelines for Building on the Protocol](https://atproto.com/blog/product-guidelines).
The page has six sections: sign-in, starting from people's existing graph and
profiles, building for a function rather than a timeline, deciding whether to
reuse, extend or define a lexicon, interoperability, and polish. It calls
itself "opinionated, based on what we've seen work, and not requirements",
and the post says it will keep changing. It ends with a prompt for an AI
agent to review an app against it.

That changes what an "atmosphere UX" skill should be. Writing our own version
from scratch would go stale as Bluesky revises the page, and would put
Bluesky's opinions under this server's name. The skill should read the page
when it runs, through `read_atproto_doc` (which needs part A), and add only
what the page does not cover, with a source for each addition.

Licensing: the atproto-website README puts documentation text and blog posts
under CC-BY 4.0, which allows adapted summaries with attribution and a note of
changes, and grants no trademark rights to "Bluesky", "AT Protocol" or
"atproto". The review prompt sits inside a React component
(`ReviewPrompt.tsx`), and the license does not say whether text in a code
file counts as documentation. Write our own review steps, modelled on it and
credited, rather than copying it.

### Proposed set

Two skills first, one later.

| Skill | When an agent should use it | What it adds beyond the official page | Tools |
| --- | --- | --- | --- |
| `design-a-lexicon` | Deciding what to store and how: a new record type, or whether an existing one fits. | Walks the reuse, extend or define questions with evidence from the live network instead of opinion. The official page says to search Lexicon Garden; this skill also checks whether a candidate is used in practice, by how many accounts, and which of its fields real records set. Then the style guide and publishing guide, read from the docs. | `search_lexicons`, `get_lexicon_schema`, `get_lexicon_activity`, `get_lexicon_field_usage`, `sample_recent_records`, `list_trending_lexicons`, `list_new_lexicons`, `read_atproto_doc` |
| `atmosphere-ux` | Building or reviewing the user-facing parts of an atproto app. | Reads the official guidelines first. A review mode modelled on Bluesky's prompt: evidence with file and line, skip what does not apply and say why, treat departures with a good reason as fine. Reference files for what the page mentions only in passing: linking to records rather than copies, showing identity (handles for display, DIDs for storage, `did:web` as well as `did:plc`), fallbacks for unknown content, showing labels and moderation. | `read_atproto_doc`, `search_atproto_docs`, `resolve_identity`, `get_labeler_services`, `resolve_link`, `list_waypoints` |
| `read-the-network` (later) | Choosing where an app reads data from: a PDS, an AppView, the firehose, Jetstream, Constellation, Slingshot, a backfill, a space. | Trade-offs only, with sources. This server uses most of these, so there is first-hand experience to draw on. | `search_atproto_docs`, `read_atproto_doc`, `get_api_method` |

`design-a-lexicon` is the stronger of the two: the tools do something the
documentation cannot, which is report what the network does now.

`atmosphere-ux` depends more on writing than on tools. Its value is the
reading order, the review method and the additions, so it stands or falls on
who writes them (below).

`read-the-network` waits because it means naming community services
(Constellation, Slingshot) in a best-practices context. Which ones to name,
and how, is the maintainer's call.

Not proposed: a standalone sign-in or OAuth skill. Sign-in code is
security-sensitive (this repo's AGENTS.md requires a maintainer's sign-off
for anything touching OAuth here, and advice that others copy into their own
sign-in code deserves the same care). The official guides already cover it:
`auth`, `oauth-patterns`, `permission-sets`, `permission-requests` and
`scope-builder`. `atmosphere-ux` points to them and does not restate them.

### Authorship

The official page is Bluesky's view. The additions would be the maintainer's.
I can draft them from cited sources (the guides, the specs, and what this repo
has learned building the explorer and the MCP), but the opinions need the
maintainer to write or approve them, line by line. Each claim in a builder
skill should carry a source link or be marked as the maintainer's view.

aturi.to is a universal-link service, so a best-practices skill published by
aturi that recommends aturi links reads as an advertisement. The linking
reference should describe the problem (an `at://` URI does not open in a
browser, and a shared link should respect the reader's choice of app), list
the options including aturi, and say that the skill is published by aturi.

### Distribution

The same skill folders can reach builders two ways:

- Served by this server over MCP, once parts C and D are in place.
- Installed straight from the repository by people who do not connect the
  server. Supabase's MCP instructions, for example, give
  `npx skills add supabase/agent-skills` as their install line.

A copy installed from the repository does not update itself, and may run in an
agent that has none of our tools. Each builder skill should say what to do
then: read the atproto.com pages directly. How the `skills` CLI finds skills
inside a repository, and whether it would look under `src/lib/mcp/skills/`,
has not been checked.

## 6. Order

1. **A**, the index refresh. Done.
2. **B**, the follow merge (done, with a dated README note) and the
   `describe_repo` option.
3. **C**, the SDK upgrade, once decided. Its own commit, gated on the full
   test suite and a build.
4. The skills plumbing from section 6 of the skills plan.
5. **D** (`investigate-account`, `research-a-lexicon`) and
   `design-a-lexicon` from E.
6. `atmosphere-ux`, once the maintainer has written or approved its additions.
7. The 4 January usage review decides the "wait" items in B.

## 7. Decisions needed

1. SDK target: 2.6.0 (adds `@opentelemetry/api`) or 2.4.0. Still open from
   the skills plan. Recommended: 2.6.0.
2. The follow merge: decided. `get_follows` kept its name and gained a
   `direction` argument.
3. The account overview: an `include` option on `describe_repo`, or a new
   `get_account_overview` tool. Recommended: `include`.
4. Usage skills: `investigate-account` and `research-a-lexicon`, with
   `atproto-docs-lookup` folded into the builder skills. Recommended: yes.
5. Builder skills: `design-a-lexicon` and `atmosphere-ux` first? Who writes the
   additions to `atmosphere-ux`, and how aturi appears in the linking
   reference?
6. Whether to offer the skills for direct install from the repository as well
   as over MCP.

## 8. Not verified

- Whether models use a `direction` argument as reliably as two separate
  tools. There is no data either way; the usage logs will show
  `get_follows` calls but not which direction was asked for, since arguments
  are never logged.
- Whether the PLC audit summary and Constellation counts fit inside the
  25-second budget for accounts with long histories. Measure before shipping.
- How the `skills` CLI discovers skills in a repository.
- Parts A and B.1 are built and tested; nothing else here has been built or run.
