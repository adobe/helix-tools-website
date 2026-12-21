/* eslint-env node */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import getInheritedUsers from '../../../tools/permission-admin/inherited.js';

const site = [{ email: 'site@example.com', roles: ['author'] }];

describe('permission-admin:inherited.js', () => {
  it('subtracts the site grants from the aggregated profile roles per role', () => {
    const aggregated = {
      extends: { profile: 'shared' },
      access: {
        admin: {
          role: {
            author: ['site@example.com', 'profile@example.com'],
            publish: ['site@example.com'],
          },
        },
      },
    };
    const { profile } = getInheritedUsers({ siteUsers: site, aggregated, orgConfig: null });
    assert.deepEqual(profile, {
      name: 'shared',
      users: [
        { email: 'site@example.com', roles: ['publish'] },
        { email: 'profile@example.com', roles: ['author'] },
      ],
    });
  });

  it('falls back to the default profile when the site extends none', () => {
    const { profile } = getInheritedUsers({ siteUsers: site, aggregated: {}, orgConfig: null });
    assert.deepEqual(profile, { name: 'default', users: [] });
  });

  it('reports unreadable sources as null rather than empty', () => {
    const inherited = getInheritedUsers({ siteUsers: site, aggregated: null, orgConfig: null });
    assert.deepEqual(inherited, { org: null, profile: { name: 'default', users: null } });
  });

  it('lists org users with roles and skips malformed entries', () => {
    const orgConfig = {
      users: [
        { id: 'u1', email: 'org@example.com', roles: ['admin'] },
        { id: 'u2', email: 'none@example.com', roles: [] },
        { id: 'u3', roles: ['author'] },
      ],
    };
    const { org } = getInheritedUsers({ siteUsers: site, aggregated: {}, orgConfig });
    assert.deepEqual(org, [{ email: 'org@example.com', roles: ['admin'] }]);
    assert.deepEqual(getInheritedUsers({ siteUsers: [], aggregated: {}, orgConfig: {} }).org, []);
  });
});
