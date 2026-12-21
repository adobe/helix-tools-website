import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectPermissionGrants, consolidatePermissionGrants, matchPermissionGrants,
} from '../../../tools/permission-admin/permissions.js';

const grant = (paths, email = 'a@example.com', roles = ['author']) => ({
  email, roles, paths, source: 'Site rule',
});

describe('permission-admin permission matching', () => {
  it('consolidates equivalent emails and groups, deduplicating roles and sources without mutation', () => {
    const grants = [
      { email: 'A@example.com', roles: ['author'], source: 'site' },
      { email: 'a@example.com', roles: ['author', 'publish'], source: 'site' },
      { email: 'a@example.com', roles: ['view'], source: 'profile' },
      { email: '0123456789ABCDEF01234567/authors', roles: ['author'], source: 'site' },
      { email: '0123456789abcdef01234567@AdobeOrg/authors', roles: ['publish'], source: 'org' },
      { email: '*@example.com', roles: ['view'], source: 'org' },
    ];
    const snapshot = structuredClone(grants);
    assert.deepEqual(consolidatePermissionGrants(grants), [
      { email: 'A@example.com', roles: ['author', 'publish', 'view'], sources: ['site', 'profile'] },
      { email: '0123456789ABCDEF01234567/authors', roles: ['author', 'publish'], sources: ['site', 'org'] },
      { email: '*@example.com', roles: ['view'], sources: ['org'] },
    ]);
    assert.deepEqual(grants, snapshot);
  });

  it('keeps roles from non-matching paths out of consolidated entries', () => {
    const grants = [
      { ...grant(null), source: 'site' },
      { ...grant(['/en/**'], 'a@example.com', ['publish']), source: 'profile' },
      { ...grant(['/fr/**'], 'a@example.com', ['admin']), source: 'org' },
    ];
    const { matches } = matchPermissionGrants(grants, { path: '/en/about' });
    assert.deepEqual(consolidatePermissionGrants(matches), [
      { email: 'a@example.com', roles: ['author', 'publish'], sources: ['site', 'profile'] },
    ]);
  });

  [
    ['/en', ['/en'], ['/en/', '/en/about', '/english']],
    ['/en/*', ['/en/', '/en/about'], ['/en', '/en/about/team']],
    ['/en/**', ['/en/', '/en/about', '/en/about/team'], ['/en', '/english']],
    ['/en(/**)?', ['/en', '/en/', '/en/about/team'], ['/english']],
    ['/en(/*)?', ['/en', '/en/about'], ['/en/about/team']],
    ['/en/a.b', ['/en/a.b'], ['/en/axb']],
    ['/en/**/**', ['/en/about/team'], ['/fr/about']],
    ['/en(/**?)', ['/en', '/en/about/team'], ['/fr']],
  ].forEach(([pattern, included, excluded]) => {
    it(`matches the documented path syntax ${pattern}`, () => {
      included.forEach((path) => {
        assert.equal(matchPermissionGrants([grant([pattern])], { path }).matches.length, 1, path);
      });
      excluded.forEach((path) => {
        assert.equal(matchPermissionGrants([grant([pattern])], { path }).matches.length, 0, path);
      });
    });
  });

  it('combines path and identity filters without filtering roles', () => {
    const grants = [
      grant(null, 'admin@example.com', ['admin']),
      grant(['/en/**'], 'a@example.com', ['publish']),
      grant(['/fr/**'], 'a@example.com', ['publish']),
      grant(['/en/**'], 'b@example.com', ['author']),
    ];
    assert.deepEqual(
      matchPermissionGrants(grants, { path: '/en/about' }).matches,
      [grants[0], grants[1], grants[3]],
    );
    assert.deepEqual(
      matchPermissionGrants(grants, { path: ' /en/about ', userGroup: ' A@example.com ' }).matches,
      [grants[1]],
    );
    assert.deepEqual(matchPermissionGrants(grants).matches, [grants[0]]);
  });

  it('filters identifiers by case-insensitive substring without interpreting email wildcards', () => {
    const grants = [grant(null), grant(null, '*@example.com'), grant(null, '*')];
    assert.deepEqual(matchPermissionGrants(grants, { userGroup: ' EXAMPLE.COM ' }).matches, grants.slice(0, 2));
    assert.deepEqual(matchPermissionGrants(grants, { userGroup: 'a@' }).matches, [grants[0]]);
    assert.deepEqual(matchPermissionGrants(grants, { userGroup: '*' }).matches, grants.slice(1));
    assert.deepEqual(matchPermissionGrants(grants, { userGroup: 'b@example.com' }).matches, []);
    assert.deepEqual(matchPermissionGrants(grants, { userGroup: ' ' }).matches, grants);
  });

  it('treats a blank path as root, including root-matching site and inherited rules', () => {
    const grants = collectPermissionGrants({
      scope: 'site',
      users: [{ email: 'a@example.com', roles: ['author'] }],
      rules: {
        all: { paths: ['/**'], role: { author: ['a@example.com'] } },
        root: { paths: ['/'], role: { author: ['a@example.com'] } },
      },
      inherited: {
        org: [{ email: '*@example.com', roles: ['publish'] }],
        profile: {
          name: 'shared',
          users: [{ email: 'a@example.com', roles: ['author'] }],
          rules: { all: { paths: ['/**'], role: { admin: ['a@example.com'] } } },
        },
      },
    });
    const result = matchPermissionGrants(grants, { path: ' ', userGroup: 'example.com' });
    assert.deepEqual(result.matches.map(({ source }) => source), [
      'site', 'site', 'site', 'profile', 'profile', 'org',
    ]);
    assert.deepEqual(result, matchPermissionGrants(grants, {
      path: '/', userGroup: 'example.com',
    }));
    assert.equal(matchPermissionGrants(grants, { path: '/en/about' }).matches.length, 5);
  });

  it('filters IMS groups by identifier or group name without inferring membership', () => {
    const group = grant(['/en/**'], '0123456789ABCDEF01234567/authors');
    assert.deepEqual(matchPermissionGrants([group], { path: '/en/about' }).matches, [group]);
    assert.deepEqual(matchPermissionGrants([group], { path: '/en/about', userGroup: 'AUTHORS' }).matches, [group]);
    assert.deepEqual(matchPermissionGrants([group], { path: '/en/about', userGroup: 'abcdef' }).matches, [group]);
    assert.deepEqual(matchPermissionGrants([group], { path: '/en/about', userGroup: 'a@example.com' }).matches, []);
    assert.deepEqual(matchPermissionGrants([group], { path: '/fr/about', userGroup: 'authors' }).matches, []);
  });

  it('reports unevaluable globs rather than silently treating them as denied', () => {
    const result = matchPermissionGrants([
      grant(['/a/*/b/*/c/*', '/en(/*)?about']),
    ], { path: '/en/about' });
    assert.deepEqual(result.matches, []);
    assert.deepEqual(result.invalidGlobs, ['/a/*/b/*/c/*', '/en(/*)?about']);
  });

  it('retains the source of site, organization and profile grants and rules', () => {
    const sameUser = { email: 'a@example.com', roles: ['author'] };
    const rule = { paths: ['/en/**'], role: { publish: ['b@example.com'] } };
    const grants = collectPermissionGrants({
      scope: 'site',
      users: [sameUser],
      rules: { english: rule },
      inherited: {
        org: [sameUser],
        profile: { name: 'shared', users: [sameUser], rules: { english: rule } },
      },
    });
    assert.deepEqual(grants.map(({ source }) => source), [
      'site', 'site', 'profile', 'profile', 'org',
    ]);
    assert.deepEqual(matchPermissionGrants(grants, { path: '/en/about' }).matches, grants);
    assert.equal(matchPermissionGrants(grants, { path: '/fr/about' }).matches.length, 3);
    assert.equal(collectPermissionGrants({ scope: 'org', users: [sameUser] })[0].source, 'org');
    assert.doesNotThrow(() => collectPermissionGrants({
      scope: 'site', users: [], inherited: { org: null, profile: { name: 'default', users: null } },
    }));
  });
});
