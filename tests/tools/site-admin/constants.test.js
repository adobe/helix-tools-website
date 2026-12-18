import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { API_KEY_ROLES } from '../../../tools/site-admin/helpers/constants.js';

describe('site-admin:constants.js', () => {
  describe('API_KEY_ROLES', () => {
    it('offers every role of the Admin API', async () => {
      const spec = JSON.parse(await readFile(new URL('../../fixtures/aem-admin-api-spec.json', import.meta.url), 'utf8'));
      const specRoles = spec.components.schemas.user.properties.roles.items.enum;
      assert.deepEqual([...API_KEY_ROLES.map((r) => r.id)].sort(), [...specRoles].sort());
    });

    it('describes every role and lists each one once', () => {
      assert.equal(new Set(API_KEY_ROLES.map((r) => r.id)).size, API_KEY_ROLES.length);
      API_KEY_ROLES.forEach((role) => {
        assert.ok(role.label, `${role.id} has a label`);
        assert.ok(role.description, `${role.id} has a description`);
      });
    });

    it('still includes admin, the default role of the form', () => {
      assert.ok(API_KEY_ROLES.some((r) => r.id === 'admin'));
    });
  });
});
