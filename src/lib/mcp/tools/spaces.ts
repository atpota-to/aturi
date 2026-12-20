/**
 * Spaces and groups: permissioned spaces as far as anyone may read them, and
 * groups built on them under the Atmosphere Groups standard.
 *
 * Everything here reads without a session. A space is readable when its
 * authority issues an anonymous credential, which the spaces beta does for a
 * space whose policy grants public read; see ../spaceRead for how that
 * exchange is bounded on a server. A members-only space answers that it is not
 * public, and the tools return that as a result rather than an error, because
 * it is the answer.
 *
 * Groups (atmospheregroups.org) are a DID with spaces under it. Two lexicon
 * sets are live at once and both are read: the standard's own `org.atgrp.*`,
 * and the reference host's `fyi.opensocial.*` from an earlier draft, which is
 * what the groups running today on opensocial.fyi publish. The reference
 * host's unauthenticated `listGroups` is that host's extension, not part of
 * the standard, and the tools say so wherever they use it.
 *
 * Host discipline is the repo tools': every host fetched is the `pds` of a
 * resolveGuardedIdentity bundle or a caller-named host passed through
 * assertPublicServiceBase. The dependencies are injectable so the tests can
 * exercise the whole path against a stubbed network without DNS.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import {
  canonicalSpaceUri,
  formatSpaceAtUri,
  formatSpaceRef,
  isSpaceRefParts,
  isValidNsid,
  parseSpaceAtUri,
  type SpaceAtUriParts,
} from '@/utils/atproto/spaceUri';
import {
  classifySpaceError,
  getSpaceRecord,
  listSpaceRecords,
  listSpaceWriters,
  spaceErrorCode,
  SPACE_REPO_REMOVED,
  type SpaceRecordRow,
} from '@/utils/atproto/spaceClient';
import { parseSpaceTypeDeclaration } from '@/utils/atproto/spaceLexicon';
import { getRecord as getPdsRecord } from '@/utils/atproto/pdsClient';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { spaceExplorePath } from '@/utils/atproto/urls';
import { upstreamFetch } from '@/utils/upstreamFetch';
import { readCappedJson } from '@/utils/cappedJson';
import { McpToolError } from '@/lib/mcp/errors';
import { assertPublicServiceBase } from '@/lib/mcp/guard';
import { resolveGuardedIdentity, type GuardedIdentity } from '@/lib/mcp/identityResolve';
import { describeRefusal, openPublicSpace } from '@/lib/mcp/spaceRead';
import { findPublishedSchema } from '@/lib/mcp/tools/lexicons';
import { toolHandler, profileLink, siteLink, READ_ONLY } from '@/lib/mcp/respond';

/* -------------------------------------------------------------------------- *
 * Atmosphere Groups names
 * -------------------------------------------------------------------------- */

/** The standard's lexicons, as the spec names them and lex.atgrp.org publishes them. */
export const ATGRP = {
  declaration: 'org.atgrp.declaration',
  meta: 'org.atgrp.meta',
  members: 'org.atgrp.members',
  about: 'org.atgrp.about',
  config: 'org.atgrp.config',
} as const;

/**
 * The reference host's lexicons. They predate the standard's names and differ
 * in places (its `profile` is the standard's `about`, and its rules live in
 * `meta` where the standard keeps them in `members`), but they are what the
 * groups on opensocial.fyi publish today.
 */
export const OPENSOCIAL = {
  declaration: 'fyi.opensocial.declaration',
  meta: 'fyi.opensocial.meta',
  members: 'fyi.opensocial.members',
  profile: 'fyi.opensocial.profile',
  rule: 'fyi.opensocial.rule',
  listGroups: 'fyi.opensocial.listGroups',
} as const;

/**
 * The reference group host, list_groups' default. Named here rather than in
 * src/utils/atproto/config.ts because nothing outside this file talks to it,
 * and it is still put through the guard like any caller-named host.
 */
export const REFERENCE_GROUP_HOST = 'https://opensocial.fyi';

/** The well-known spaces under a group all use this key. */
const SELF = 'self';

/* -------------------------------------------------------------------------- *
 * Dependencies
 * -------------------------------------------------------------------------- */

export type SpaceToolDeps = {
  resolveIdentity: (identifier: string) => Promise<GuardedIdentity>;
  guardHost: (input: string, what: string) => Promise<string>;
  findSchema: typeof findPublishedSchema;
};

const DEFAULT_DEPS: SpaceToolDeps = {
  resolveIdentity: resolveGuardedIdentity,
  guardHost: assertPublicServiceBase,
  findSchema: findPublishedSchema,
};

/* -------------------------------------------------------------------------- *
 * Input parsing
 * -------------------------------------------------------------------------- */

const spaceRefSchema = z
  .string()
  .min(1)
  .max(2048)
  .describe(
    'A space address: at:space/{authorityDid}/{spaceType}/{skey}. The alpha spelling ' +
      'at://{did}/space/{type}/{skey} is accepted too.',
  );

const collectionSchema = z
  .string()
  .min(1)
  .max(512)
  .describe('Only records in this collection NSID.');

function parseSpaceInput(input: string): SpaceAtUriParts {
  const parts = parseSpaceAtUri(input.trim());
  if (!parts) {
    throw new McpToolError(
      'invalid_parameter',
      `"${input}" is not a space address`,
      'Expected at:space/{authorityDid}/{spaceType}/{skey}. The authority must be a DID, not a handle; ' +
        'for a group by handle, use get_group, which returns its space addresses.',
    );
  }
  return parts;
}

function parseSpaceRefInput(input: string): SpaceAtUriParts {
  const parts = parseSpaceInput(input);
  if (!isSpaceRefParts(parts)) {
    throw new McpToolError(
      'invalid_parameter',
      'That address names a record inside a space, not the space itself',
      'Pass the first three segments for the space, or use get_space_record for the record.',
    );
  }
  return parts;
}

function hasStatus(err: unknown, ...statuses: number[]): boolean {
  const status = err instanceof Error ? (err as Error & { status?: number }).status : undefined;
  return typeof status === 'number' && statuses.includes(status);
}

function spaceLinks(parts: SpaceAtUriParts) {
  return { explore: siteLink(spaceExplorePath(parts)) };
}

/** A record row as a tool hands it back: with the full space address it lives at. */
function recordView(parts: SpaceAtUriParts, author: string, row: SpaceRecordRow, collection?: string) {
  const coll = row.collection ?? collection ?? '';
  return {
    uri: formatSpaceAtUri({ ...parts, author, collection: coll, rkey: row.rkey }),
    collection: coll,
    rkey: row.rkey,
    cid: row.cid,
    value: row.value ?? null,
  };
}

/* -------------------------------------------------------------------------- *
 * Group helpers
 * -------------------------------------------------------------------------- */

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** A blob ref's CID, or a bare CID string as listGroups sends it. */
function blobCid(value: unknown): string | null {
  if (typeof value === 'string') return value || null;
  const link = asObject(asObject(value)?.ref)?.$link;
  return typeof link === 'string' ? link : null;
}

type GroupProfile = {
  displayName: string | null;
  description: string | null;
  website: string | null;
  avatarCid: string | null;
  joinPolicy: string | null;
};

type GroupRule = { title: string | null; text: string | null };

function rulesFrom(values: unknown[]): GroupRule[] {
  return values
    .map((v) => asObject(v))
    .filter((v): v is Record<string, unknown> => v !== null)
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    .map((v) => ({ title: str(v.title), text: str(v.text) }));
}

/** The reference host's own listing. Null when the host does not offer one. */
async function fetchHostGroups(base: string): Promise<Array<Record<string, unknown>> | null> {
  const res = await upstreamFetch(`${base}/xrpc/${OPENSOCIAL.listGroups}`, { redirect: 'error' });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    if ([400, 404, 405, 501].includes(res.status)) return null;
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${base}/xrpc/${OPENSOCIAL.listGroups}`);
  }
  const body = await readCappedJson<{ groups?: unknown }>(res);
  return Array.isArray(body?.groups)
    ? body.groups.map(asObject).filter((g): g is Record<string, unknown> => g !== null)
    : [];
}

function groupSummary(g: Record<string, unknown>) {
  return {
    did: str(g.did),
    handle: str(g.handle),
    displayName: str(g.displayName),
    description: str(g.description),
    joinPolicy: str(g.joinPolicy),
    website: str(g.url),
    deactivated: g.deactivated === true,
    spaces: {
      meta: canonicalSpaceUri(str(g.meta)),
      members: canonicalSpaceUri(str(g.members)),
    },
  };
}

/* -------------------------------------------------------------------------- *
 * Tools
 * -------------------------------------------------------------------------- */

export function registerSpaceTools(server: McpServer, deps: SpaceToolDeps = DEFAULT_DEPS): void {
  server.registerTool(
    'get_space',
    {
      title: 'Describe a permissioned space',
      description:
        'You have a space address (at:space/…) and want to know what it is: its type and the ' +
        'collections that type declares, who its authority is and where it is hosted, whether ' +
        'anyone may read it, and if so who has written to it. Spaces are atproto’s non-public ' +
        'data; this server reads only the publicly readable ones, and says so plainly for the ' +
        'rest. Follow up with list_space_records.',
      inputSchema: z.object({
        space: spaceRefSchema,
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Writers to list when the space is readable, default 50.'),
        cursor: z.string().min(1).max(512).optional().describe('Page on through the writer set.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ space, limit, cursor }) => {
      const parts = parseSpaceRefInput(space);
      const ref = formatSpaceRef(parts);

      const [authority, schema] = await Promise.all([
        deps.resolveIdentity(parts.authority),
        deps.findSchema(parts.spaceType).catch(() => null),
      ]);

      // The type declaration is the one part of a space that is never
      // permissioned, so it answers even when nothing else does.
      let declaration: Record<string, unknown> | null = null;
      let declarationStatus: string = schema?.status ?? 'unavailable';
      if (schema?.status === 'found') {
        const parsed = parseSpaceTypeDeclaration(parts.spaceType, schema.record.value);
        if (parsed) {
          declaration = {
            name: parsed.name,
            description: parsed.description ?? null,
            key: parsed.key,
            collections: parsed.collections,
            schemaUri: schema.record.uri,
          };
        } else {
          declarationStatus = 'not_a_space_type';
        }
      }

      const base = {
        space: ref,
        spaceType: parts.spaceType,
        skey: parts.skey,
        authority: {
          did: authority.did,
          handle: authority.handle,
          host: pdsHostname(authority.pds),
        },
        declaration,
        declarationStatus,
        links: spaceLinks(parts),
      };

      const access = await openPublicSpace(ref, authority.pds);
      if (access.status === 'refused') {
        return {
          ...base,
          readable: false,
          refusal: { code: access.code, reason: describeRefusal(access.failure, access.code) },
          writers: null,
          writersCursor: null,
        };
      }

      const page = await listSpaceWriters(access.transport, authority.pds, {
        space: ref,
        authority: authority.did,
        limit: limit ?? 50,
        cursor,
      });
      return {
        ...base,
        readable: true,
        refusal: null,
        // The writer set is the sync boundary, not a member list: it names
        // accounts that wrote, never the ones that only read.
        writers: page.repos.map((entry) => ({
          did: entry.repo,
          removed: entry.$type === SPACE_REPO_REMOVED,
          spaceRev: entry.spaceRev,
        })),
        writersCursor: page.cursor ?? null,
      };
    }),
  );

  server.registerTool(
    'list_space_records',
    {
      title: 'Page through a space',
      description:
        'You have a publicly readable space (from get_space or get_group) and want its records. ' +
        'Records live with whoever wrote them, so this reads one writer at a time: the space’s ' +
        'authority by default, or any writer get_space listed. Each record comes back with its ' +
        'full at:space address. A space that is not public answers readable: false.',
      inputSchema: z.object({
        space: spaceRefSchema,
        repo: z
          .string()
          .min(1)
          .max(2048)
          .optional()
          .describe('The writer whose records to read: a DID or handle. Default: the space authority.'),
        collection: collectionSchema.optional(),
        limit: z.number().int().min(1).max(100).optional().describe('Records per page, default 50.'),
        cursor: z.string().min(1).max(512).optional(),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ space, repo, collection, limit, cursor }) => {
      const parts = parseSpaceRefInput(space);
      if (collection && !isValidNsid(collection)) {
        throw new McpToolError('invalid_parameter', `"${collection}" is not a valid collection NSID`);
      }
      const ref = formatSpaceRef(parts);

      const authority = await deps.resolveIdentity(parts.authority);
      const writer = repo ? await deps.resolveIdentity(repo) : authority;

      const base = {
        space: ref,
        repo: writer.did,
        handle: writer.handle,
        collection: collection ?? null,
        links: spaceLinks(parts),
      };

      const access = await openPublicSpace(ref, authority.pds);
      if (access.status === 'refused') {
        return {
          ...base,
          readable: false,
          refusal: { code: access.code, reason: describeRefusal(access.failure, access.code) },
          count: 0,
          cursor: null,
          records: [],
        };
      }

      try {
        const page = await listSpaceRecords(access.transport, writer.pds, {
          space: ref,
          repo: writer.did,
          collection,
          limit: limit ?? 50,
          cursor,
        });
        return {
          ...base,
          readable: true,
          refusal: null,
          count: page.records.length,
          cursor: page.cursor ?? null,
          records: page.records.map((row) => recordView(parts, writer.did, row, collection)),
        };
      } catch (err) {
        // RepoNotFound is overloaded like SpaceNotFound: an account that never
        // wrote here and a repo this reader may not see are the same answer.
        if (classifySpaceError(err).kind === 'repo-not-found') {
          return {
            ...base,
            readable: true,
            refusal: null,
            count: 0,
            cursor: null,
            records: [],
            note:
              'The writer’s host answered RepoNotFound. That means this account has not written to the ' +
              'space, or its records here are not readable anonymously; it does not mean the account is empty.',
          };
        }
        throw err;
      }
    }),
  );

  server.registerTool(
    'get_space_record',
    {
      title: 'Fetch one record in a space',
      description:
        'You have the full address of a record inside a space, at:space/{authority}/{type}/{skey}/' +
        '{author}/{collection}/{rkey}, and want its JSON. Works for publicly readable spaces. The ' +
        'result says whether the author’s host authenticated the response with a MAC this server ' +
        'could check. For a public record (at://…) use get_record instead.',
      inputSchema: z.object({
        uri: z.string().min(1).max(2048).describe('The record’s full at:space address.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ uri }) => {
      const parts = parseSpaceInput(uri);
      if (!parts.author || !parts.collection || !parts.rkey) {
        throw new McpToolError(
          'invalid_parameter',
          'That address names a space, not a record in it',
          'Use get_space for the space, or list_space_records to find a record’s full address.',
        );
      }
      const ref = formatSpaceRef(parts);

      // Resolving the author through the guard also clears a did:web host
      // before the MAC check's KEM-key lookup fetches the same document.
      const [authority, author] = await Promise.all([
        deps.resolveIdentity(parts.authority),
        deps.resolveIdentity(parts.author),
      ]);

      const access = await openPublicSpace(ref, authority.pds);
      if (access.status === 'refused') {
        return {
          uri: formatSpaceAtUri(parts),
          readable: false,
          refusal: { code: access.code, reason: describeRefusal(access.failure, access.code) },
          links: spaceLinks(parts),
        };
      }

      let record;
      try {
        record = await getSpaceRecord(access.transport, author.pds, {
          space: ref,
          repo: author.did,
          collection: parts.collection,
          rkey: parts.rkey,
        });
      } catch (err) {
        const failure = classifySpaceError(err);
        if (failure.kind === 'record-not-found' || failure.kind === 'repo-not-found') {
          throw new McpToolError(
            'not_found',
            `No readable record at ${formatSpaceAtUri(parts)}`,
            'list_space_records shows what this author has written to the space.',
          );
        }
        if (failure.kind === 'verification-failed') {
          throw new McpToolError(
            'upstream_error',
            'The author’s host answered with a MAC that does not verify',
            'The response was not shown because it could not be authenticated. Retry later.',
          );
        }
        if (spaceErrorCode(err)) {
          throw new McpToolError('upstream_error', `The author’s host refused the read with ${spaceErrorCode(err)}`);
        }
        throw err;
      }

      return {
        uri: formatSpaceAtUri(parts),
        readable: true,
        cid: record.cid,
        value: record.value,
        // true: checked. false: asked for, but the author publishes no KEM key
        // yet, so there was nothing to check it against.
        macVerified: record.verified,
        links: spaceLinks(parts),
      };
    }),
  );

  server.registerTool(
    'get_group',
    {
      title: 'Read a group',
      description:
        'You have a handle or DID that might be a group (Atmosphere Groups, atmospheregroups.org) and ' +
        'want to know: is it one, what is it called and about, how do people join, what are its ' +
        'rules, and where are its meta and members spaces. Reads the public declaration and, when ' +
        'the group made it public, its meta space; falls back to its host’s own listing.',
      inputSchema: z.object({
        identifier: z
          .string()
          .min(1)
          .max(2048)
          .describe('The group’s handle (e.g. name.opensocial.fyi) or DID.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ identifier }) => {
      const group = await deps.resolveIdentity(identifier);
      const did = group.did;

      const readDeclaration = async (collection: string) => {
        try {
          return await getPdsRecord(group.pds, { repo: did, collection, rkey: SELF });
        } catch (err) {
          if (hasStatus(err, 400, 404)) return null;
          throw err;
        }
      };
      const [standardDecl, hostDecl] = await Promise.all([
        readDeclaration(ATGRP.declaration),
        readDeclaration(OPENSOCIAL.declaration),
      ]);

      // A reference-host declaration names its meta space. Trust it only when
      // it names a space under this same DID; a declaration pointing elsewhere
      // is not a group's own meta and is ignored in favour of the convention.
      const declaredMeta = canonicalSpaceUri(str(asObject(hostDecl?.value)?.meta));
      const hostMeta =
        declaredMeta && parseSpaceAtUri(declaredMeta)?.authority === did
          ? declaredMeta
          : formatSpaceRef({ authority: did, spaceType: OPENSOCIAL.meta, skey: SELF });

      const spaces: { meta: string | null; members: string | null } = standardDecl
        ? {
            meta: formatSpaceRef({ authority: did, spaceType: ATGRP.meta, skey: SELF }),
            members: formatSpaceRef({ authority: did, spaceType: ATGRP.members, skey: SELF }),
          }
        : hostDecl
          ? {
              meta: hostMeta,
              members: formatSpaceRef({ authority: did, spaceType: OPENSOCIAL.members, skey: SELF }),
            }
          : { meta: null, members: null };

      let profile: GroupProfile | null = null;
      let rules: GroupRule[] = [];
      let profileSource: 'meta_space' | 'host_listing' | null = null;
      let metaRefusal: { code: string | null; reason: string } | null = null;

      // The meta space first, since that is where the standard keeps the
      // profile. Its records are all the group's own, so one listing of the
      // authority's repo there carries everything.
      if (spaces.meta) {
        const access = await openPublicSpace(spaces.meta, group.pds);
        if (access.status === 'public') {
          try {
            const page = await listSpaceRecords(access.transport, group.pds, {
              space: spaces.meta,
              repo: did,
              limit: 100,
            });
            const byCollection = (c: string) =>
              page.records.filter((r) => r.collection === c).map((r) => r.value ?? {});
            const about = asObject(byCollection(ATGRP.about)[0] ?? byCollection(OPENSOCIAL.profile)[0]);
            const config = asObject(byCollection(ATGRP.config)[0]);
            if (about) {
              profile = {
                displayName: str(about.displayName),
                description: str(about.description),
                website: str(about.website) ?? str(about.url),
                avatarCid: blobCid(about.avatar),
                joinPolicy: str(config?.joinPolicy) ?? str(about.joinPolicy),
              };
              profileSource = 'meta_space';
            }
            rules = rulesFrom(byCollection(OPENSOCIAL.rule));
          } catch (err) {
            if (!spaceErrorCode(err)) throw err;
            // A refusal at the read rather than the exchange: leave the profile
            // to the host listing below.
          }
        } else {
          metaRefusal = { code: access.code, reason: describeRefusal(access.failure, access.code) };
        }
      }

      // The reference host lists its groups for signed-out visitors. Not part
      // of the standard, so it is the fallback, and a host without it is fine.
      let listed: Record<string, unknown> | null = null;
      if (!profile) {
        try {
          listed = (await fetchHostGroups(group.pds))?.find((g) => g.did === did) ?? null;
        } catch {
          listed = null;
        }
        if (listed) {
          profile = {
            displayName: str(listed.displayName),
            description: str(listed.description),
            website: str(listed.url),
            avatarCid: blobCid(listed.avatar),
            joinPolicy: str(listed.joinPolicy),
          };
          profileSource = profile.displayName || profile.description ? 'host_listing' : null;
          if (!profileSource) profile = null;
          if (Array.isArray(listed.rules)) rules = rulesFrom(listed.rules);
          if (!spaces.meta) {
            spaces.meta = canonicalSpaceUri(str(listed.meta));
            spaces.members = canonicalSpaceUri(str(listed.members));
          }
        }
      }

      const isGroup = Boolean(standardDecl || hostDecl || listed);
      const metaParts = spaces.meta ? parseSpaceAtUri(spaces.meta) : null;
      return {
        did,
        handle: group.handle,
        host: pdsHostname(group.pds),
        isGroup,
        declarations: {
          standard: Boolean(standardDecl),
          referenceHost: Boolean(hostDecl),
        },
        deactivated: listed?.deactivated === true,
        spaces,
        profile,
        profileSource,
        rules,
        metaRefusal,
        ...(isGroup
          ? {}
          : {
              note:
                'No group declaration in this account’s public repo, and its host does not list it as a ' +
                'group. A group whose meta space is members-only publishes no declaration, so this is not ' +
                'proof that it is not one.',
            }),
        links: {
          profile: profileLink(group.handle ?? did),
          ...(metaParts ? { meta: siteLink(spaceExplorePath(metaParts)) } : {}),
        },
      };
    }),
  );

  server.registerTool(
    'list_groups',
    {
      title: 'Groups a host lists',
      description:
        'You want to browse groups rather than look one up: the groups a group host lists publicly, ' +
        'with name, description, join policy and space addresses, filtered by a search term. ' +
        'Defaults to opensocial.fyi, the reference host. This listing is that host’s own extension, ' +
        'not part of the standard, so another host may not offer one; get_group works on any group.',
      inputSchema: z.object({
        host: z
          .string()
          .min(1)
          .max(256)
          .optional()
          .describe('Group host hostname or URL. Default: opensocial.fyi.'),
        query: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Only groups whose name, handle or description contains this, case-insensitive.'),
        limit: z.number().int().min(1).max(100).optional().describe('Groups to return, default 50.'),
      }),
      annotations: READ_ONLY,
    },
    toolHandler(async ({ host, query, limit }) => {
      const base = await deps.guardHost(host ?? REFERENCE_GROUP_HOST, 'The host');
      const groups = await fetchHostGroups(base);
      if (groups === null) {
        throw new McpToolError(
          'not_found',
          `${pdsHostname(base)} does not answer ${OPENSOCIAL.listGroups}`,
          'That listing is the reference host’s own extension, and other hosts may not offer one. ' +
            'get_group reads any group by handle or DID.',
        );
      }

      const needle = query?.toLowerCase();
      const matched = groups.map(groupSummary).filter((g) => {
        if (!needle) return true;
        return [g.displayName, g.handle, g.description].some((v) => v?.toLowerCase().includes(needle));
      });
      const shown = matched.slice(0, limit ?? 50);
      return {
        host: pdsHostname(base),
        source: OPENSOCIAL.listGroups,
        total: matched.length,
        count: shown.length,
        groups: shown,
      };
    }),
  );
}
