import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import h5Admin from '../../../scripts/helix-admin.js';
import h6Admin from '../../../scripts/aem-admin.js';
import adminForURL from '../../../tools/admin-edit/utils.js';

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
});
