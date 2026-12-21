import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  aclError, buildAclConfig, normalizeRuleName, parseAclPaths,
} from '../../../tools/permission-admin/acl.js';
import { parseUsersFromAccessConfig } from '../../../utils/users/users.js';

const users = [
  { email: '*@example.com', roles: ['author'] },
  { email: '0123456789ABCDEF01234567/publishers', roles: ['publish'] },
  { email: '*', roles: ['view'] },
];
const entry = { paths: ['/jp/**', '**/jp'], users };

describe('permission-admin ACL configuration', () => {
  it('normalizes rule names into supported API keys', () => {
    assert.equal(normalizeRuleName('Helix Team'), 'helix-team');
    assert.equal(normalizeRuleName('HELIX_2-Team'), 'helix_2-team');
    assert.equal(normalizeRuleName('Helix \t Team!'), 'helix-team');
    assert.equal(normalizeRuleName('helix/team.$'), 'helixteam');
    assert.equal(normalizeRuleName(''), '');
    assert.equal(normalizeRuleName('!@#'), '');
  });

  it('parses multiline paths without duplicates or blank lines', () => {
    assert.deepEqual(parseAclPaths(' /jp/** \r\n\n**/jp\r\n/jp/**\n'), entry.paths);
    assert.deepEqual(parseAclPaths(' \n'), []);
  });

  it('validates names, uniqueness, paths and empty grants', () => {
    const valid = { name: 'publishers_japan-1', ...entry };
    assert.equal(aclError(valid, {}), null);
    ['BAD', '', 'with space', 'a/b'].forEach((name) => {
      assert.match(aclError({ ...valid, name }, {}), /lowercase/);
    });
    const acls = { [valid.name]: {} };
    assert.match(aclError(valid, acls), /already exists/);
    assert.equal(aclError(valid, acls, valid.name), null);
    [[], ['jp/**'], ['/jp/**', 'relative']].forEach((paths) => {
      assert.match(aclError({ ...valid, paths }, {}), /path or pattern/);
    });
    assert.match(aclError({ ...valid, users: [] }, {}), /at least one user/);
  });

  it('adds and round-trips ACL grants without changing site-wide access or other ACLs', () => {
    const original = {
      admin: {
        role: { view: ['*@example.com'] },
        defaultRole: ['view'],
        requireAuth: true,
        acl: { existing: { paths: ['/en/**'], role: { author: ['other@example.com'] } } },
      },
      live: { allow: ['*@example.com'] },
    };
    const snapshot = structuredClone(original);
    const result = buildAclConfig(original, 'publishers_japan', entry);
    assert.deepEqual(original, snapshot);
    assert.deepEqual(result.admin.role, original.admin.role);
    assert.deepEqual(result.admin.defaultRole, ['view']);
    assert.equal(result.admin.requireAuth, true);
    assert.deepEqual(result.live, original.live);
    assert.deepEqual(result.admin.acl.existing, original.admin.acl.existing);
    assert.deepEqual(result.admin.acl.publishers_japan.paths, entry.paths);
    assert.deepEqual(
      parseUsersFromAccessConfig({ admin: result.admin.acl.publishers_japan }),
      users,
    );
  });

  it('renames and deletes an ACL without modifying other ACLs', () => {
    const original = buildAclConfig(buildAclConfig({}, 'one', entry), 'two', entry);
    const renamed = buildAclConfig(original, 'renamed', { ...entry, paths: ['/new/**'] }, 'one');
    assert.equal(Object.hasOwn(renamed.admin.acl, 'one'), false);
    assert.deepEqual(renamed.admin.acl.renamed.paths, ['/new/**']);
    assert.deepEqual(renamed.admin.acl.two, original.admin.acl.two);
    const deleted = buildAclConfig(renamed, 'renamed', null);
    assert.deepEqual(Object.keys(deleted.admin.acl), ['two']);
    assert.ok(original.admin.acl.one);
  });

  it('appends new rules after existing rules regardless of alphabetical order', () => {
    const original = buildAclConfig(buildAclConfig({}, 'zulu', entry), 'bravo', entry);
    const result = buildAclConfig(original, 'alpha', entry);
    assert.deepEqual(Object.keys(result.admin.acl), ['zulu', 'bravo', 'alpha']);
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(result)).admin.acl), ['zulu', 'bravo', 'alpha']);
  });

  it('preserves ACL-only configuration without creating site-wide roles', () => {
    const config = buildAclConfig(null, 'only', entry);
    assert.equal(Object.hasOwn(config.admin, 'role'), false);
    assert.deepEqual(parseUsersFromAccessConfig(config), []);
    assert.deepEqual(buildAclConfig(config, 'only', null), { admin: { acl: {} } });
  });

  it('treats object-property names as ordinary ACL names', () => {
    const config = buildAclConfig({}, '__proto__', entry);
    assert.ok(Object.hasOwn(config.admin.acl, '__proto__'));
    assert.deepEqual(Object.getOwnPropertyDescriptor(config.admin.acl, '__proto__').value.paths, entry.paths);
    assert.equal(Object.getPrototypeOf(config.admin.acl), Object.prototype);
    assert.deepEqual(buildAclConfig(config, '__proto__', null).admin.acl, {});
  });
});
