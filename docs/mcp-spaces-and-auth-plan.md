# Plan: spaces, groups, and optional sign-in for the Atmosphere MCP

Status, 20 December 2026: part 1 is built on this branch and has not been run
against a live host. Part 2 is a proposal with open decisions, and none of it
is built.

The server has read only public network data since it launched, and
`docs/mcp-server-plan.md` records the decision to keep it that way (D5: hosted
stays read-only; writes go to a local companion). Spaces change what "public"
covers. A space is atproto's container for non-public records, the
[Atmosphere Groups](https://atmospheregroups.org) standard builds groups out of
spaces, and most of what is inside a group is readable only by its members. A
keyless server can see the edges of that and no further. Part 1 covers the
edges. Part 2 is what it would take to let a person sign in so their agent can
read the spaces they belong to.

## Part 1: what shipped (keyless)

Five tools in a new `spaces` group, in `src/lib/mcp/tools/spaces.ts`:

| Tool | Reads |
| --- | --- |
| `get_space` | A space's type declaration, its authority and host, whether it is publicly readable, and its writer set when it is |
| `list_space_records` | One writer's records in a publicly readable space, each with its full `at:space/` address |
| `get_space_record` | One record by its `at:space/` address, with whether the author's host authenticated the answer with a MAC |
| `get_group` | Whether an account is a group, and its profile, join policy, rules and space addresses |
| `list_groups` | The groups a group host lists publicly; opensocial.fyi by default |

### How a keyless server reads a space at all

In the spaces beta, `com.atproto.space.authorizeSpaceSync` issues a credential
with no delegation token for a space whose policy grants public read. The
browser explorer already relies on this for signed-out visitors
(`acquireSpaceCredential(null, …)` in `useSpaceAccess.ts`). The MCP does the
same exchange server-side, in `src/lib/mcp/spaceRead.ts`, with three
differences from the browser path:

1. Hosts are guarded. The space host is the authority's PDS and each repo host
   is a writer's PDS, both read from DID documents, so both come from
   `resolveGuardedIdentity` and have cleared the SSRF guard before any request.
2. Responses are bounded. Every request carries an 8 second timeout and its
   body is read under the 2 MB cap in `cappedJson.ts` before anything parses
   it. `exchangeSpaceCredential` gained an optional `fetchImpl` so the exchange
   gets the same treatment; the browser leaves it unset and behaves as before.
3. No credential outlives the tool call. `spaceCredential.ts` caches
   credentials in a module-level map keyed by space, which suits one person's
   page. On a server shared by every caller that map would grow with each space
   anyone named, including spaces on hosts a caller runs. Each call here mints
   a fresh key and credential and drops both. The cost is one extra request per
   call.

A members-only space refuses the exchange. The tools return that as
`readable: false` with the host's error code and a sentence explaining it,
rather than as an error. `SpaceNotFound` stays ambiguous in that sentence,
because the protocol gives the same answer for a missing space and a closed
one.

### Groups: two lexicon sets at once

The standard's lexicons are `org.atgrp.*`. The reference host at opensocial.fyi
publishes `fyi.opensocial.*`, from an earlier draft, and that is what its
groups use today. They differ in more than the prefix:

- The reference host's declaration carries a `meta` field naming the meta
  space. The standard's `org.atgrp.declaration` has no fields, so the meta
  space is the convention `at:space/{did}/org.atgrp.meta/self`.
- The reference host's profile record is `fyi.opensocial.profile` and its rules
  live in `meta`. The standard splits the profile into `org.atgrp.about` and
  `org.atgrp.config` (join policy), and keeps rules in the members-only
  `members` space.

`get_group` checks both declarations in the public repo, tries an anonymous
read of the meta space, and falls back to the host's own
`fyi.opensocial.listGroups`. That listing is the reference host's extension,
not part of the standard, and both group tools say so in their descriptions and
results.

### Not verified

- None of this has run against a live host. This branch was written in a
  sandbox that cannot reach plc.directory, opensocial.fyi or any PDS. The tests
  in `src/lib/mcp/__tests__/spaces.test.ts` run every tool end to end against a
  stubbed network, including real WebCrypto signing, but a stub only proves the
  code matches my reading of the protocol.
- Whether opensocial.fyi issues anonymous credentials. The explorer's space
  code is written on the basis that the reference PDS does, for a
  `com.atproto.memberspace.policy` with `publicRead` (see the header of
  `spaceCredential.ts`); I have not seen that from here either. A group host
  enforces its own `access` (or `org.atgrp.policy`) records, and the
  atmospheregroups.org docs, last revised against the alpha in November 2026,
  say reading a space "needs a signed-in reader" even when it is public. The
  standard's newer `org.atgrp.policy` lexicon has a `publicRead` flag described
  as "anyone may read the space", which suggests that changed in the beta, but
  I have not seen a host do it. If opensocial.fyi refuses, `get_group` still
  answers from the declaration and the host listing; `get_space` on a group's
  meta space would answer `readable: false`.
- The atmospheregroups.org build docs describe the alpha wire format
  (`getSpaceCredential`, `listRepos`, `at://{did}/space/…`). This code follows
  the beta as `spaceClient.ts` implements it (`authorizeSpaceSync`,
  `listWriters`, `at:space/…`). The parser accepts both spellings; requests use
  the beta's.

### Smaller changes that came with it

- `get_record` now tells a caller who hands it an `at:space/` address to use
  `get_space_record` or `get_space`, instead of calling it a malformed URI.
- `readCappedText` was split out of `readCappedJson` so a capped read can keep
  the response headers that a MAC check needs.
- `findPublishedSchema` in the lexicon tools is exported so `get_space` can
  read a space type's declaration through the same guarded lookup.

## Part 2: optional sign-in (proposal)

### What signing in would add

With a person's own session, the server could do what the explorer does for a
signed-in visitor:

- `listSpaces` on the person's PDS: the spaces they have written to or are the
  authority of. Filtered by `spaceType=org.atgrp.members` or
  `fyi.opensocial.members`, that is a candidate list of their groups. Only
  candidates: a PDS keeps listing a space after its member leaves, so each one
  is confirmed by asking for a credential.
- Reading members-only spaces they belong to: a group's member list, roles,
  space index, and its modality spaces (a calendar, a forum).

Writes stay out. Group administration (roles, invites, moderation) is the group
host's job, and a host can serve its own tools for it; duplicating them here
would make aturi a second, worse console for every host.

### Option A: hosted OAuth on `/api/mcp`, built on the BFF

The MCP authorization spec makes the endpoint an OAuth protected resource.
`mcp-handler` 2.1.1 already ships the resource-server half: `withMcpAuth`
verifies a bearer token and answers with an RFC 9728 challenge, and it takes
`required: false`, so a request with no token is served exactly as today.
Tools read the caller's identity from `ctx.http?.authInfo`; a tool with no
session behaves as it does now.

The authorization-server half does not exist and would be new:

1. `/.well-known/oauth-protected-resource` naming aturi.to as the
   authorization server.
2. Authorization server metadata, an authorize endpoint and a token endpoint
   for MCP clients. The authorize step runs the existing confidential-client
   login (`src/app/api/oauth/login`) with a space read scope, and on its
   callback issues an aturi access token bound to that BFF session row.
3. Client registration. The 2026-07-28 spec deprecates Dynamic Client
   Registration in favour of Client ID Metadata Documents. This route serves
   2026-07-28 as well as the initialize-era revisions back to 2024-10-07, so
   clients on either era can arrive. Which of the two registration methods
   the clients people actually use (Claude, ChatGPT, Cursor) send today needs
   checking before building; supporting only CIMD may lock out the older
   ones.

Tokens: the MCP client holds an opaque aturi token. The atproto tokens stay in
the BFF's encrypted session store, where they already live for web sign-in.
Revocation is the existing device list on `/account`. Scope: `space:*?authority=*&action=read`
plus `atproto`, the same token `SPACE_READ_SCOPE` names in `scopes.ts`; nothing
that writes.

#### This reverses one recorded design choice

`docs/backend-oauth.md` §7 keeps the credential exchange in the browser and
gives three reasons. Each needs an answer before the exchange moves to a
server:

- *A persisted, therefore extractable, key.* Not needed. The key would be
  generated per tool call and discarded with it, as part 1 already does for
  anonymous credentials. A stateless function does not need to keep it.
- *Credentials for other members' records in a database at rest.* Not needed
  for the same reason: nothing is stored. The cost is a delegation token and an
  exchange on every call that reads a members-only space, two extra requests.
- *A host parameter from the client.* The host is derived server-side from the
  authority's DID document through the guard, never taken from the caller, and
  a delegation token is addressed to that authority.

The fourth hazard in §7 does not go away and is sharper here: minting a
delegation token tells the space's authority who the reader is and where their
PDS is. In the browser, a click-through consent per authority guards it. An
agent that reads an `at:space/` address out of a post could be steered into
minting one for an attacker's authority without the person seeing anything.
The server would need the consent gate §7 already designs
(`aturi.space_consents`), with auto-consent only where `listSpaces` shows the
person already holds a repo under that authority, and every other authority
refused until the person approves it in the browser. MCP elicitation could ask
in-chat instead. I have not checked which clients implement it, and a prompt
the agent's own client renders should not be the only gate.

#### Prerequisites

- The BFF configured in production. As of `docs/backend-oauth.md` it was built
  and inert, answering 503 until its keys and database are set. I could not
  check from here whether that has since changed.
- Privacy and terms copy that covers agent sessions, and an `/account` entry
  that shows them separately from browser sessions.
- A rate limit on delegation-token mints per session and per authority, as §7
  item 7 already calls for. `/api/mcp` has no rate limiting today (D7 is still
  open).

### Option B: local companion package

The plan's original answer: a stdio server the person runs, holding their own
OAuth session, published under `packages/`. Credentials never reach aturi
infrastructure. It cannot serve remote agents (claude.ai connectors, phone
apps), which is where most people add this server, and it would be MIT, so it
could not import the GPL space client from `src/`; it would need its own.

### Option C: a pasted credential

An app password or token in the MCP client's config, sent as a bearer token.
Rejected: aturi would receive a credential for the whole account on every
request. I also have not checked whether an app-password session can obtain a
space delegation token at all.

### Recommendation

Option A, in two steps:

1. Sign-in plumbing and the two tools that need only the person's own PDS:
   `list_my_spaces` (`listSpaces`) and `list_my_groups` (the same, filtered to
   members spaces and confirmed). No delegation tokens, so no consent gate yet.
2. Member reads: `get_space`, `list_space_records` and `get_space_record` use
   the session when one is present and the space is not public, behind the
   server-side consent gate.

Step 1 is useful on its own and exercises everything except the part with the
sharpest risk.

## Decisions needed

1. Hosted sign-in at all (option A), or keep the server keyless and point
   people at the explorer for members-only spaces.
2. If A: is the BFF live in production, or does turning it on come first?
3. If A: CIMD only, or DCR as well for older clients.
4. Consent for step 2: browser click-through only, or MCP elicitation as a
   second path.
5. Whether `list_groups` should keep opensocial.fyi as its default host, or
   require a host. It is a third-party service; the default favours the one
   host known to serve groups today.
