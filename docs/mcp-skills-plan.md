# Plan: serving skills from the Atmosphere MCP

Status, 20 December 2026: a proposal. Nothing here is built. Section 7 lists
the decisions that need the maintainer.

A skill is a folder holding a `SKILL.md` (instructions, with YAML frontmatter
giving a `name` and a `description`) and any reference files it points to. It
uses the [Agent Skills](https://agentskills.io/specification) format. MCP
servers can now serve skills alongside their tools, through an official
extension. This plan covers what that would mean for this server, which skills
to start with, and what has to change first.

## 1. What the extension is

[SEP-2640](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2640-skills-extension.md)
("Skills Extension", status Final, created April 2026), identifier
`io.modelcontextprotocol/skills`. The released text is
`specification/beta/skills.mdx` in
[modelcontextprotocol/ext-skills](https://github.com/modelcontextprotocol/ext-skills).
The parts that shape this plan:

- Each file in a skill is an ordinary MCP resource at
  `skill://<skill-path>/<file-path>`. A server that declares the extension
  must also declare the `resources` capability, and must answer `skills/list`
  and `skills/get`. Directory reads (`resources/directory/read`) are optional.
- A listing entry carries the frontmatter verbatim and a complete manifest:
  every file's URI, SHA-256 digest and byte size. Clients check each file they
  read against it.
- Clients must not fetch a skill's files before it is used. Until then they
  hold only the listing entry, so an unused skill costs its name and
  description in context, far less than a tool definition.
- Approval is bound to content. When a client stores a user's approval of a
  skill, it binds it to the manifest's digests; if any file changes, the
  approval is revoked and the user is asked again. Every edit to a skill
  re-prompts everyone who approved it.
- Skill content is treated as untrusted input by clients. They must not let a
  served skill run code on the user's machine without per-skill approval, and
  must ignore `allowed-tools` in a served skill's frontmatter.
- Per-skill limits: 512 files and 16 MiB. A skill's frontmatter `name` must
  equal its folder name. Agent Skills names are 1 to 64 characters of
  lowercase letters, digits and hyphens, with no leading, trailing or doubled
  hyphen.
- A server's `instructions` may point at skill URIs directly.

## 2. Client support

Checked 20 December 2026. Claude's entries come from Anthropic's own pages. The
others come from two community-maintained lists, the
[extension client matrix](https://modelcontextprotocol.io/extensions/client-matrix)
and the ext-skills
[implementations list](https://github.com/modelcontextprotocol/ext-skills/blob/main/docs/implementations.md),
either of which can lag.

| Client | Status |
| --- | --- |
| Claude Code | Public beta. v2.1.331 or later; v2.1.347 for skills from claude.ai connectors. A server skill appears as `/<server>:<skill>`, so `/atmosphere:investigate-account` for anyone who followed our install line. Loading one asks for approval per version. Not in `claude -p`, GitHub Actions or the Agent SDK. ([docs](https://code.claude.com/docs/en/mcp)) |
| Claude | Public beta since 24 November 2026: on by default for Pro, Max and Ultra, for Team once an admin enables it, Enterprise "coming soon" ([announcement](https://claude.com/resources/articles/skills-over-mcp-tasks-and-more)). The Claude Code docs give 21 January 2027 for Team and Enterprise to become on by default. Neither page names claude.ai web chat explicitly, and the community matrix marks Claude (web) supported but Claude Desktop not, which is unconfirmed. |
| VS Code (GitHub Copilot) | On by default since 1.147, with consent per server. |
| opencode, Kiro, Glean | Supported. |
| Docker Agent | Behind an experimental flag. |
| ChatGPT and Codex | The lists disagree: "partial" in one, "planned" in the other, which says OpenAI rolled back skill import in November 2026. Treat as unsupported. |
| Cursor | Not listed. |
| Goose | In progress. |

Servers already serving skills include the GitHub MCP server (opt-in),
Cloudflare's API server and Context7.

A client without the extension sees `skill://` files as plain resources, if it
looks at resources at all. Nothing breaks for it.

## 3. Why it suits this server

The audit in December found the tool catalog (50 tools, an estimated 11,000 to
15,000 tokens of definitions) at the size where Anthropic's documentation says
tool choice starts to degrade. A workflow that chains existing tools can be
shipped as a skill instead of a new combined tool, and costs a name and a
description until it is used. Skills can also carry what a tool description
has no room for: how to read a PLC audit log, what an NSID's authority means,
how to tell a protocol specification from a proposal.

The content is static and the same for every caller, which fits a stateless
route and public caching. The two prompts in `src/lib/mcp/prompts.ts`
(`explore_account`, `whats_happening`) already do this job in a weaker form:
prompts are picked by the user from a menu, and they carry no reference files.

What is not known: how often models load a server skill without being asked.
Neither Anthropic page says how Claude chooses one. The usage logging below is
how we would find out.

## 4. Starter skills

Update, 20 December 2026: [`mcp-upgrade-plan.md`](mcp-upgrade-plan.md)
(parts D and E) revises this list. It folds `atproto-docs-lookup` into a set
of builder skills for people building on atproto, and adds
`design-a-lexicon` and `atmosphere-ux`. The table below is the original
proposal.

Proposed: start with two or three, because every skill's name and description
is loaded into every conversation on clients that support the extension.

| Skill | What it covers | Tools it chains |
| --- | --- | --- |
| `investigate-account` | Successor to `explore_account`. Who an account is, where its data lives, which apps write to it, how the network references it, and how to read the signals: did:plc against did:web, a self-hosted PDS against Bluesky's, handle changes and key rotations in the audit log. | `resolve_identity`, `get_identity_history`, `describe_repo`, `list_records`, `get_backlinks`, `get_profile`, `get_author_feed` |
| `research-a-lexicon` | Everything about one record type: what the NSID's authority means, finding the published schema, whether activity is growing or a spike, which fields records actually set against the schema, real examples. | `search_lexicons`, `get_lexicon_schema`, `get_lexicon_activity`, `get_lexicon_field_usage`, `sample_recent_records`, `get_backlinks` |
| `atproto-docs-lookup` | For developers: answering protocol and API questions from the current docs, citing source URLs, and separating the specification from Bluesky's app lexicons and from proposals. | `search_atproto_docs`, `read_atproto_doc`, `search_api_methods`, `get_api_method` |

Later candidates: `network-pulse` (successor to `whats_happening`),
`trace-a-post` (thread, engagement and cross-app backlinks for one post), and
a spaces and groups skill once that spec leaves beta.

Names read after a colon in Claude Code (`/atmosphere:research-a-lexicon`), so
they carry no `atproto-` or `aturi-` prefix unless the word is part of the
meaning.

### Authoring rules

- Every tool a skill names must exist. A test checks skill text against the
  catalog, as `catalog.test.ts` already does for the server instructions.
- Instructions only: no scripts, no shell commands, no `allowed-tools`. The
  server is read-only and the skills should be too. This also keeps them clear
  of the approval gate clients put on code execution.
- Repeat the instruction to treat records and posts as data, not
  instructions, because skill text and fetched content end up side by side.
- Keep `SKILL.md` short and put depth in `references/`, which the client
  fetches only when the model follows the link.
- Plain prose under the same rules as the rest of the site copy: no em dashes,
  concrete facts, tool names exactly as registered.
- Edit in batches. Each change re-prompts every user who approved the skill.

### Prompts

Keep both prompts while skills are in beta. Prompts reach clients that support
prompts but not the extension. Revisit once the usage logs show whether either
is used.

## 5. What has to change first: the SDK

Skills support arrived in `@modelcontextprotocol/server` 2.4.0 (23 October
2026). This repo is on 2.0.0 with `mcp-handler` 2.1.1. The choices:

**Option A: server 2.4.0.** Adds no dependencies (2.4.0 depends on `zod` and
`@modelcontextprotocol/core`). Skills are wired with `skills.attach(server)`
inside `registerAtmosphereServer`. 2.6.0 deprecates `attach` and says it will
be removed in a later minor release, so this route leads to a second
migration.

**Option B: server 2.6.0 and mcp-handler 2.6.0** (both current; published
17 and 16 December 2026). Skills are wired through the `extensions` server option,
which the SDK marks experimental. Two costs:

- `@modelcontextprotocol/server` 2.5.0 and later depend on
  `@opentelemetry/api` (~1.9.0). That package has no dependencies of its own
  and is about 1.2 MB unpacked, server-side only. It is still a new entry in
  the lockfile, which AGENTS.md's "no new dependencies" rule says to stop and
  ask about.
- `mcp-handler` 2.6.0 types its options as the SDK's `ServerOptions`, which
  does not include `extensions`. At runtime it spreads the remaining options
  into `new McpServer(...)`, so the option arrives, but the type needs a narrow
  cast until mcp-handler adds it. A route test that calls `skills/list` would
  catch a future release that stops passing it through.

Recommendation: B, done as its own commit before any skill work, so a
regression from the upgrade cannot be confused with one from skills. The
changelog entries between 2.0.0 and 2.6.0 that touch this server:

- 2.3.0 rejects reusing one server object across requests. Unaffected:
  mcp-handler builds a server per request.
- 2.3.0 stops converting tool schemas at registration. `registry.ts` already
  memoizes conversion, so the gain here is small.
- 2.5.0 adds a text block to results that have only `structuredContent`.
  Unaffected: every result here sends both.
- 2.6.0 answers schema-invalid parameters on spec methods with `-32602`
  instead of `-32603`. Wire-visible, but only for malformed requests.

The full test suite (1,154 tests as of `e088da9`) and a build are the gate.

## 6. Building it

1. **Where skills live.** One folder per skill under `src/lib/mcp/skills/`,
   as real `SKILL.md` files that read well on GitHub and in review.
2. **Getting them into the function.** The route reads no files at runtime
   today, and a Vercel function only contains files the build traced. Two
   ways:
   - (a) Add the folder to `outputFileTracingIncludes` in `next.config.ts` and
     load it with `loadSkills`. One config line, but if tracing ever misses
     the folder, production has no skills. Unguarded, the load could fail
     when the route module first loads.
   - (b) A small script writes the files into a generated TypeScript module of
     strings, served with `memorySkillFiles`. A test fails when the module and
     the folder disagree, the same pattern as `npm run sync:check` in
     `packages/`. More parts, but no runtime file access and nothing to miss.

   Recommendation: (b).
3. **Wiring.** Build the catalog once per cold start, as the tool catalog is
   recorded once in `registry.ts`. Pass it to every per-request server, and
   give `skills/list` the same one-hour public cache hint as `tools/list`.
4. **Logging.** The usage lines added in `e088da9` cover tool calls only.
   Skill loads arrive as `skills/get` and `resources/read` on `skill://` URIs,
   which the route's `onEvent` hook already sees. Log those the same way (the
   method and the skill name, which are ours, never anything from the user),
   so skill use can be counted next to tool use.
5. **Tests.**
   - The catalog loads with `strict: true` (no skipped skills), each name
     matches its folder, and every tool named exists.
   - Through the route: the extension and `resources` capability are
     declared, `skills/list` answers on both protocol eras, and a
     `resources/read` returns bytes that match the published digest.
   - Before shipping: the MCP Inspector's CLI has a skill verification mode,
     and the [conformance suite](https://github.com/modelcontextprotocol/conformance)
     has server scenarios for the extension. Both run against a deployed or
     local endpoint.
6. **Live check.** Load each skill in Claude Code and in VS Code, and confirm
   it names our server and asks for approval.
7. **Instructions.** Leave the server instructions as they are at first. A
   pointer to skill URIs would cost every client tokens, including clients
   that cannot load skills.

## 7. Decisions needed

1. SDK target: 2.4.0 (no new dependency, a deprecated wiring call) or 2.6.0
   (current, adds `@opentelemetry/api`). Recommended: 2.6.0.
2. Which starter skills, and how many. Recommended: `investigate-account` and
   `research-a-lexicon` first, then `atproto-docs-lookup`. (Revised in
   `mcp-upgrade-plan.md`, section 7.)
3. Bundling: tracing includes, or a generated module with a sync check.
   Recommended: the generated module.
4. Whether to keep the two prompts once their skill versions ship.
   Recommended: keep them through the beta.
5. Who reviews skill text before it ships. It is instructions that run in
   users' agents under this server's name.

## 8. Not verified

- How often models load a served skill unprompted. Neither Anthropic page
  says.
- Whether claude.ai web chat and the Claude desktop app load connector
  skills. The sources disagree or are silent.
- How clients that support resources but not the extension present `skill://`
  files once this server declares `resources`. Check in at least one such
  client before shipping.
- Nothing here has been built or run.
