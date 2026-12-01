import {
  describe, it, beforeEach, afterEach,
} from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from '../../helpers/mock-aem-api.js';
import h5Admin from '../../../scripts/helix-admin.js';
import h6Admin from '../../../scripts/aem-admin.js';
import adminForURL, { movedToH6 } from '../../../tools/admin-edit/utils.js';

describe('admin-edit:utils.js', () => {
  describe('adminForURL', () => {
    it('returns the H5 client for admin.hlx.page URLs', () => {
      assert.equal(adminForURL('https://admin.hlx.page/config/adobe/sites/foo.json'), h5Admin);
    });

    it('returns the H6 client for api.aem.live URLs', () => {
      assert.equal(adminForURL('https://api.aem.live/adobe/sites/foo/config.json'), h6Admin);
    });

    it('defaults to the H6 client for other hosts', () => {
      assert.equal(adminForURL('https://example.com/adobe/sites/foo/config.json'), h6Admin);
    });

    it('defaults to the H6 client for unparseable input', () => {
      assert.equal(adminForURL('not a url'), h6Admin);
    });
  });

  describe('movedToH6', () => {
    const api = createMockAemApi();

    beforeEach(() => {
      api.install();
      global.localStorage = window.localStorage;
      window.localStorage.removeItem('use-h6-api');
    });
    afterEach(() => { api.uninstall(); });

    // Any request would hit the fake's non-H6-origin guard or its call log.
    it('is false without detection for an H5 org-only URL', async () => {
      assert.equal(await movedToH6('https://admin.hlx.page/config/myorg.json'), false);
      assert.deepEqual(api.violations, []);
    });

    it('is false without detection for an H6 URL', async () => {
      assert.equal(await movedToH6('https://api.aem.live/myorg/sites/mysite/status/index'), false);
      assert.deepEqual(api.calls, []);
      assert.deepEqual(api.violations, []);
    });
  });
});
