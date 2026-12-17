import {
  describe, it, beforeEach, afterEach,
} from 'node:test';
import assert from 'node:assert/strict';
import { createSite } from '../../../tools/site-admin/helpers/create-site.js';
import createMockAemApi from '../../helpers/mock-aem-api.js';

const siteConfig = { version: 1 };
const byogit = { owner: 'a', repo: 'b' };

describe('site-admin:create-site.js (H6)', () => {
  const api = createMockAemApi();

  beforeEach(() => {
    api.install();
    api.respond('createConfigSite', { status: 201, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
  });

  afterEach(() => {
    const { violations } = api;
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
  });

  it('creates a built-in site with PUT and no site probe', async () => {
    const { success } = await createSite({
      org: 'o', site: 's', siteConfig, byogit: null, builtIn: true,
    });
    assert.equal(success, true);
    assert.deepEqual(api.calls.map((c) => [c.method, c.operationId]), [['PUT', 'createConfigSite']]);
  });

  it('writes code.json with POST for byogit sites', async () => {
    const { success, results } = await createSite({
      org: 'o', site: 's', siteConfig, byogit, builtIn: true,
    });
    assert.equal(success, true);
    assert.equal(results.length, 2);
    assert.deepEqual(
      api.calls.map((c) => [c.method, c.operationId]),
      [['PUT', 'createConfigSite'], ['POST', 'updateConfigSiteSub']],
    );
    assert.equal(api.calls[1].pathParams.path, 'code.json');
  });

  it('stops after a failed site create', async () => {
    api.respond('createConfigSite', { status: 400, body: {} });
    const { success, results } = await createSite({
      org: 'o', site: 's', siteConfig, byogit, builtIn: true,
    });
    assert.equal(success, false);
    assert.equal(results.length, 1);
    assert.equal(api.calls.length, 1);
  });
});

describe('site-admin:create-site.js (H5)', () => {
  const originalFetch = global.fetch;
  let calls;

  beforeEach(() => {
    calls = [];
    global.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method });
      return new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } });
    };
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('creates a non-built-in site on the H5 API with PUT and no site probe', async () => {
    const { success } = await createSite({
      org: 'o', site: 's', siteConfig, byogit: null, builtIn: false,
    });
    assert.equal(success, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'PUT');
    assert.match(calls[0].url, /admin\.hlx\.page\/config\/o\/sites\/s\.json/);
  });
});
