import { describe, it, expect } from 'vitest';
import {
  COMPAT_FAMILIES,
  WAYPOINT_DESTINATIONS_DATA,
  type RedirectCompatFamily,
  type WaypointType,
} from '@aturi/waypoints.data';
import { buildRules, type RedirectRule } from '../rules';
import {
  DEFAULT_PREFS,
  REDIRECT_OFF,
  areRedirectCompatible,
  getRedirectCompatFor,
  resolveRedirectFor,
  type CustomWaypoint,
  type Prefs,
} from '../prefs';
import { safariRegexStatus } from '../safariRegex';

function prefs(partial: Partial<Prefs>): Prefs {
  return { ...DEFAULT_PREFS, ...partial };
}

describe('buildRules', () => {
  it('returns no rules when autoRedirect is off', () => {
    const rules = buildRules(prefs({ autoRedirect: false, defaults: { bluesky: { post: 'blacksky' } } }));
    expect(rules).toEqual([]);
  });

  it('generates a bsky -> blacksky post rule (same compat family)', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { post: 'blacksky' } },
    }));
    expect(rules.length).toBe(1);
    const rule = rules[0];
    expect(rule.action.type).toBe('redirect');
    expect(rule.action.redirect?.regexSubstitution).toContain('blacksky.community');
    expect(rule.condition.regexFilter).toContain('bsky\\.app');
  });

  it('skips hidden destination waypoints', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { post: 'blacksky' } },
      // Hide blacksky by removing it from every group.
      waypointGroups: DEFAULT_PREFS.waypointGroups.map(g => ({
        ...g,
        waypointIds: g.waypointIds.filter(id => id !== 'blacksky'),
      })),
    }));
    expect(rules).toEqual([]);
  });

  it('skips DID-required destinations', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { post: 'pdsls' } },
    }));
    expect(rules).toEqual([]);
  });

  it('skips self-redirects', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { post: 'bluesky' } },
    }));
    expect(rules).toEqual([]);
  });

  it('generates profile-level rules', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { profile: 'anisota' } },
    }));
    expect(rules.length).toBe(1);
    expect(rules[0].action.redirect?.regexSubstitution).toContain('anisota.net');
  });

  it('uses per-family favorite for sources in that family', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'anisota' },
    }));
    const bskyRules = rules.filter(r =>
      r.condition.regexFilter?.includes('bsky\\.app')
    );
    expect(bskyRules.length).toBeGreaterThan(0);
    expect(bskyRules.every(r =>
      r.action.redirect?.regexSubstitution?.includes('anisota.net')
    )).toBe(true);
  });

  it('per-cell overrides win over family favorite', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'anisota' },
      defaults: { bluesky: { post: 'blacksky' } },
    }));
    const bskyPost = rules.find(r =>
      r.condition.regexFilter?.includes('bsky\\.app') &&
      r.condition.regexFilter?.includes('post')
    );
    expect(bskyPost?.action.redirect?.regexSubstitution).toContain('blacksky.community');
  });

  it('REDIRECT_OFF disables a single source/type even when a family favorite is set', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'anisota' },
      defaults: { bluesky: { profile: REDIRECT_OFF } },
    }));
    const bskyProfile = rules.find(r =>
      r.condition.regexFilter?.includes('bsky\\.app') &&
      r.condition.regexFilter?.endsWith('/?$')
    );
    expect(bskyProfile).toBeUndefined();
  });

  it('does not emit a self-redirect when family favorite matches the source', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    const bskyToBsky = rules.find(r =>
      r.condition.regexFilter?.includes('bsky\\.app') &&
      r.action.redirect?.regexSubstitution?.includes('bsky.app')
    );
    expect(bskyToBsky).toBeUndefined();
  });

  it('skips family favorites whose templates need a DID', () => {
    // Within the explorer family atp.tools is a valid *source* but a DID-only
    // *destination*, so a pdsls -> atp.tools favorite must not emit any rule.
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'atproto-explorer': 'atptools' },
    }));
    expect(rules).toEqual([]);
  });

  it('never cross-redirects between incompatible apps (e.g. bsky -> semble)', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { profile: 'semble' } },
    }));
    expect(rules).toEqual([]);
  });

  it('never cross-redirects from a standalone to a bluesky client', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { semble: { profile: 'bluesky' } },
    }));
    expect(rules).toEqual([]);
  });

  it('allows redirects inside the standard-site family', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { leaflet: { profile: 'anisotaReader' } },
    }));
    const leafletRule = rules.find(r =>
      r.condition.regexFilter?.includes('leaflet\\.pub')
    );
    expect(leafletRule).toBeDefined();
    expect(leafletRule?.action.redirect?.regexSubstitution).toContain('anisota.net');
  });

  // Regression: a list rule used to inherit the destination's profile URL when
  // that destination's getUrl had no `app.bsky.graph.list` branch, so
  // `bsky.app/profile/alice/lists/xyz` redirected to alice's profile instead of
  // to her list.
  it('carries the list rkey through to the destination', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'blacksky' },
    }));
    const listRule = rules.find(r =>
      r.condition.regexFilter?.includes('bsky\\.app') &&
      r.condition.regexFilter?.includes('lists')
    );
    expect(listRule?.action.redirect?.regexSubstitution).toBe(
      'https://blacksky.community/profile/\\1/lists/\\2'
    );
  });

  it('emits no rule at all rather than one that drops the record', () => {
    // Red Dwarf has no list route, so a bsky list must stay on bsky.app.
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'reddwarf' },
    }));
    const toProfile = rules.find(r =>
      r.condition.regexFilter?.includes('lists') &&
      r.action.redirect?.regexSubstitution === 'https://reddwarf.app/profile/\\1'
    );
    expect(toProfile).toBeUndefined();
    // The post rules for the same favorite are unaffected.
    expect(rules.some(r => r.condition.regexFilter?.includes('post'))).toBe(true);
  });

  it('drops a custom-waypoint rule whose template ignores the rkey', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      defaults: { bluesky: { list: 'custom:x' } },
      customWaypoints: [{
        id: 'custom:x',
        name: 'Example',
        domain: 'example.app',
        category: 'custom',
        supportedTypes: ['list'],
        // No `{rkey}`: the destination can't address the list itself.
        templates: { list: '/u/{handle}' },
        redirectCompat: ['bluesky-social'],
      }],
    }));
    expect(rules).toEqual([]);
  });

  it('family favorite for standard-site does not leak into bluesky-social sources', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'standard-site': 'offprint' },
    }));
    const leaked = rules.find(r =>
      r.condition.regexFilter?.includes('bsky\\.app') &&
      r.action.redirect?.regexSubstitution?.includes('offprint.app')
    );
    expect(leaked).toBeUndefined();
  });
});

describe('parfait redirects', () => {
  /** The rule a URL would trip, and where it would land: DNR's behavior, in JS. */
  function redirect(rules: ReturnType<typeof buildRules>, url: string): string | null {
    for (const rule of rules) {
      const filter = new RegExp(rule.condition.regexFilter!);
      if (!filter.test(url)) continue;
      const substitution = rule.action.redirect!.regexSubstitution!;
      return url.replace(filter, substitution.replace(/\\(\d)/g, '$$$1'));
    }
    return null;
  }

  it('sends bsky.app links to parfait without the /profile/ prefix', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'parfait' },
    }));
    expect(redirect(rules, 'https://bsky.app/profile/alice.bsky.social/post/abc')).toBe(
      'https://parfait.social/alice.bsky.social/post/abc'
    );
    expect(redirect(rules, 'https://bsky.app/profile/alice.bsky.social/lists/abc')).toBe(
      'https://parfait.social/alice.bsky.social/lists/abc'
    );
    expect(redirect(rules, 'https://bsky.app/profile/did:plc:xyz')).toBe(
      'https://parfait.social/did:plc:xyz'
    );
  });

  it('sends parfait links to the favorite client', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    expect(redirect(rules, 'https://parfait.social/alice.bsky.social/post/abc/read')).toBe(
      'https://bsky.app/profile/alice.bsky.social/post/abc'
    );
    expect(redirect(rules, 'https://parfait.social/did:plc:xyz/lists/abc')).toBe(
      'https://bsky.app/profile/did:plc:xyz/lists/abc'
    );
    expect(redirect(rules, 'https://parfait.social/alice.bsky.social')).toBe(
      'https://bsky.app/profile/alice.bsky.social'
    );
  });

  it('leaves parfait\'s own pages alone', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    for (const path of ['', 'settings', 'notifications', 'search?q=hi', 'saved', 'chat/abc', 'settings/moderation']) {
      expect(redirect(rules, `https://parfait.social/${path}`)).toBeNull();
    }
  });

  it('sends a did:web account, dots and all, through one rule', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    const url = 'https://parfait.social/did:web:alice.example.com/post/abc';
    const matching = rules.filter(r => new RegExp(r.condition.regexFilter!).test(url));
    expect(matching.length).toBe(1);
    expect(redirect(rules, url)).toBe('https://bsky.app/profile/did:web:alice.example.com/post/abc');
  });

  it('keeps alternation out of its filters, which Safari cannot compile', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    const parfait = rules.filter(r => r.condition.regexFilter!.includes('parfait'));
    expect(parfait.length).toBe(6);
    for (const rule of parfait) expect(rule.condition.regexFilter).not.toContain('|');
  });

  // Only posts, lists and profiles have redirect recipes. A feed or a starter
  // pack stays where it was opened rather than landing on its creator.
  it('leaves feed and starter-pack pages where they are', () => {
    const toParfait = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'parfait' },
    }));
    expect(redirect(toParfait, 'https://bsky.app/profile/alice.bsky.social/feed/abc')).toBeNull();
    expect(redirect(toParfait, 'https://bsky.app/starter-pack/alice.bsky.social/abc')).toBeNull();
    const fromParfait = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    expect(redirect(fromParfait, 'https://parfait.social/alice.bsky.social/feed/abc')).toBeNull();
    expect(redirect(fromParfait, 'https://parfait.social/starter-pack/alice.bsky.social/abc')).toBeNull();
  });

  it('leaves the spelled-out DID form alone rather than passing it on encoded', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'bluesky-social': 'bluesky' },
    }));
    expect(redirect(rules, 'https://parfait.social/did%3Aplc%3Axyz/post/abc')).toBeNull();
  });
});

describe('explorer redirects (pdsls / atp.tools -> Aturi Explore)', () => {
  it('rewrites a pdsls record and profile to the aturi explorer', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'atproto-explorer': 'aturiExplore' },
    }));
    const pdslsRules = rules.filter(r =>
      r.condition.regexFilter?.includes('pdsls\\.dev')
    );
    // One record rule (identifier/collection/rkey) + one profile rule.
    expect(pdslsRules.length).toBe(2);

    const record = pdslsRules.find(r =>
      r.action.redirect?.regexSubstitution?.endsWith('/\\1/\\2/\\3')
    );
    const profile = pdslsRules.find(r =>
      r.action.redirect?.regexSubstitution?.endsWith('/explore/\\1')
    );

    expect(record?.action.redirect?.regexSubstitution).toBe(
      'https://aturi.to/explore/\\1/\\2/\\3'
    );
    // The record recipe accepts `at://` (double slash) or `at:/` (single).
    expect(record?.condition.regexFilter).toBe(
      '^https://pdsls\\.dev/at:/+([^/?#]+)/([^/?#]+)/([^/?#]+).*'
    );
    expect(profile?.action.redirect?.regexSubstitution).toBe(
      'https://aturi.to/explore/\\1'
    );
    expect(profile?.condition.regexFilter).toBe(
      '^https://pdsls\\.dev/at:/+([^/?#]+)/?$'
    );
  });

  it('also rewrites atp.tools under the same explorer favorite', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'atproto-explorer': 'aturiExplore' },
    }));
    const atpRules = rules.filter(r =>
      r.condition.regexFilter?.includes('atp\\.tools')
    );
    expect(atpRules.length).toBe(2);
    expect(
      atpRules.every(r =>
        r.action.redirect?.regexSubstitution?.includes('aturi.to/explore')
      )
    ).toBe(true);
  });

  it('emits no explorer rules until an explorer favorite is chosen', () => {
    const rules = buildRules(prefs({ autoRedirect: true }));
    const explorerRules = rules.filter(r =>
      r.condition.regexFilter?.includes('pdsls\\.dev') ||
      r.condition.regexFilter?.includes('atp\\.tools')
    );
    expect(explorerRules).toEqual([]);
  });

  it('never turns the destination explorer into a source (no aturi.to rules)', () => {
    const rules = buildRules(prefs({
      autoRedirect: true,
      favoriteByFamily: { 'atproto-explorer': 'aturiExplore' },
    }));
    const fromAturi = rules.filter(r =>
      r.condition.regexFilter?.includes('aturi\\.to')
    );
    expect(fromAturi).toEqual([]);
  });
});

describe('compat helpers', () => {
  it('bluesky and anisota are redirect-compatible', () => {
    expect(areRedirectCompatible('bluesky', 'anisota', [])).toBe(true);
  });

  it('bluesky and semble are not redirect-compatible', () => {
    expect(areRedirectCompatible('bluesky', 'semble', [])).toBe(false);
  });

  it('record explorers share the explorer compat family', () => {
    expect(getRedirectCompatFor('pdsls', [])).toEqual(['atproto-explorer']);
    expect(getRedirectCompatFor('atptools', [])).toEqual(['atproto-explorer']);
    expect(getRedirectCompatFor('aturiExplore', [])).toEqual(['atproto-explorer']);
    expect(areRedirectCompatible('pdsls', 'aturiExplore', [])).toBe(true);
    // pdsls stays incompatible with bluesky clients — different families.
    expect(areRedirectCompatible('pdsls', 'bluesky', [])).toBe(false);
  });

  it('pinksky is in its own family (not bluesky-social)', () => {
    expect(areRedirectCompatible('pinksky', 'bluesky', [])).toBe(false);
    expect(getRedirectCompatFor('pinksky', [])).toEqual(['pinksky']);
  });

  it('resolveRedirectFor walks families in order and picks the first match', () => {
    const p = prefs({
      favoriteByFamily: {
        'bluesky-social': 'anisota',
        'standard-site': 'offprint',
      },
    });
    expect(resolveRedirectFor(p, 'bluesky', 'post')).toBe('anisota');
    expect(resolveRedirectFor(p, 'leaflet', 'profile')).toBe('offprint');
    expect(resolveRedirectFor(p, 'semble', 'profile')).toBe(null);
  });
});

describe('Safari regex subset', () => {
  // Safari rejects a whole `updateDynamicRules` call if any one rule's
  // `regexFilter` falls outside WebKit's content-blocker dialect, so every
  // filter the builder can emit has to fit it. Walk every family favorite and
  // every per-source default for every waypoint, plus custom destinations.
  const waypointIds = Object.keys(WAYPOINT_DESTINATIONS_DATA);
  const families = Object.keys(COMPAT_FAMILIES) as RedirectCompatFamily[];
  const types: WaypointType[] = ['post', 'profile', 'list', 'record'];

  const custom: CustomWaypoint[] = [
    {
      id: 'custom:social',
      name: 'Social',
      domain: 'social.example',
      category: 'custom',
      supportedTypes: ['post', 'profile', 'list'],
      templates: {
        post: '/u/{handle}/p/{rkey}?via=aturi',
        profile: '/u/{handle}',
        list: '/u/{handle}/lists/{rkey}#top',
      },
      redirectCompat: ['bluesky-social'],
    },
    {
      id: 'custom:reader',
      name: 'Reader',
      domain: 'reader.example:8443',
      category: 'custom',
      supportedTypes: ['profile'],
      templates: { profile: '/@{handle}/$feed (all)' },
      redirectCompat: ['standard-site'],
    },
    {
      id: 'custom:explorer',
      name: 'Explorer',
      domain: 'explorer.example',
      category: 'custom',
      supportedTypes: ['record', 'profile'],
      templates: { record: '/r/{handle}/{collection}/{rkey}', profile: '/r/{handle}' },
      redirectCompat: ['atproto-explorer'],
    },
  ];

  // Everything visible, so hidden-by-default waypoints are walked too.
  const destinations = [...waypointIds, ...custom.map(c => c.id)];
  const base: Partial<Prefs> = {
    autoRedirect: true,
    customWaypoints: custom,
    waypointGroups: [{ ...DEFAULT_PREFS.waypointGroups[0], waypointIds: destinations }],
  };

  function allRules(): RedirectRule[] {
    const rules: RedirectRule[] = [];
    for (const family of families) {
      for (const destination of destinations) {
        rules.push(...buildRules(prefs({ ...base, favoriteByFamily: { [family]: destination } })));
      }
    }
    for (const source of waypointIds) {
      for (const type of types) {
        for (const destination of destinations) {
          rules.push(...buildRules(prefs({
            ...base,
            defaults: { [source]: { [type]: destination } },
          })));
        }
      }
    }
    return rules;
  }

  const rules = allRules();
  const filters = [...new Set(rules.map(r => r.condition.regexFilter!))];

  it('covers a real set of rules', () => {
    // Guards against the walk silently producing nothing. There are 38
    // distinct source patterns at the time of writing.
    expect(filters.length).toBeGreaterThanOrEqual(30);
    expect(rules.some(r => r.action.redirect?.regexSubstitution?.includes('social.example'))).toBe(true);
    expect(rules.some(r => r.action.redirect?.regexSubstitution?.includes('explorer.example'))).toBe(true);
  });

  it('emits only filters WebKit accepts', () => {
    const rejected = filters
      .map(filter => ({ filter, status: safariRegexStatus(filter) }))
      .filter(r => r.status !== 'Ok');
    expect(rejected).toEqual([]);
  });

  it('uses at most nine capture groups, the most a substitution can name', () => {
    // WebKit fills `\0`..`\9` in `regexSubstitution`; a group past that
    // couldn't be referenced. Count unescaped `(` that don't start `(?`.
    for (const filter of filters) {
      const groups = filter.match(/(?<!\\)\((?!\?)/g) ?? [];
      expect(groups.length).toBeLessThanOrEqual(9);
    }
  });
});
