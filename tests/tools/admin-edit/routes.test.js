import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { documentedMethods, methodNames } from '../../../tools/admin-edit/routes.js';

const base = 'https://admin.hlx.page';

describe('admin-edit:routes.js', () => {
  describe('documentedMethods', () => {
    it('prefers the bulk route over the single-resource route', () => {
      assert.deepEqual(documentedMethods(`${base}/preview/o/s/main/*`), { POST: 'body' });
      assert.deepEqual(
        documentedMethods(`${base}/preview/o/s/main/foo/bar`),
        { GET: 'none', POST: 'none', DELETE: 'none' },
      );
    });

    it('distinguishes the org, site and profile config scopes', () => {
      assert.deepEqual(methodNames(documentedMethods(`${base}/config/o.json`)), ['GET', 'POST', 'PUT', 'DELETE']);
      assert.deepEqual(methodNames(documentedMethods(`${base}/config/o/sites.json`)), ['GET']);
      assert.deepEqual(methodNames(documentedMethods(`${base}/config/o/users.json`)), ['GET', 'POST']);
      assert.deepEqual(methodNames(documentedMethods(`${base}/config/o/sites/s/robots.txt`)), ['GET', 'POST']);
      assert.equal(documentedMethods(`${base}/config/o/robots.txt`), undefined);
      assert.equal(documentedMethods(`${base}/config/o/profiles/p/content/query.yaml`), undefined);
    });

    it('turns an update into a payload-less action for action query parameters', () => {
      assert.equal(documentedMethods(`${base}/config/o/sites/s.json`).POST, 'body');
      assert.equal(documentedMethods(`${base}/config/o/sites/s.json?restoreVersion=2`).POST, 'none');
      assert.equal(documentedMethods(`${base}/snapshot/o/s/main/id`).POST, 'body');
      assert.equal(documentedMethods(`${base}/snapshot/o/s/main/id?publish=true`).POST, 'none');
      assert.equal(documentedMethods(`${base}/snapshot/o/s/main/id?publish=false`).POST, 'body');
      assert.equal(documentedMethods(`${base}/snapshot/o/s/main/id?review=approve`).POST, 'none');
    });

    it('only knows documented routes on the documented host', () => {
      assert.equal(documentedMethods(`${base}/unknown/o/s/main`), undefined);
      assert.equal(documentedMethods('https://api.aem.live/o/sites/s/preview/foo'), undefined);
      assert.equal(documentedMethods('not a url'), undefined);
    });
  });
});
