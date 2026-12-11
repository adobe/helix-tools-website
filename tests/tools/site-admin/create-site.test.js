import {
  describe, it, beforeEach, afterEach,
} from 'node:test';
import assert from 'node:assert/strict';
import { createSite } from '../../../tools/site-admin/helpers/create-site.js';

describe('site-admin:create-site.js', () => {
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

  const siteConfig = { version: 1 };

  it('creates a built-in site on the H6 API with PUT and no site probe', async () => {
    const { success } = await createSite({
      org: 'o', site: 's', siteConfig, byogit: null, builtIn: true,
    });
    assert.equal(success, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'PUT');
    assert.match(calls[0].url, /api\.aem\.live\/o\/sites\/s\/config\.json/);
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

  it('writes code.json on the same backend for byogit sites', async () => {
    const { success, results } = await createSite({
      org: 'o', site: 's', siteConfig, byogit: { owner: 'a', repo: 'b' }, builtIn: true,
    });
    assert.equal(success, true);
    assert.equal(results.length, 2);
    assert.equal(calls[1].method, 'PUT');
    assert.match(calls[1].url, /api\.aem\.live\/o\/sites\/s\/config\/code\.json/);
  });

  it('stops after a failed site create', async () => {
    global.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method });
      return new Response('{}', { status: 400 });
    };
    const { success, results } = await createSite({
      org: 'o', site: 's', siteConfig, byogit: { owner: 'a', repo: 'b' }, builtIn: false,
    });
    assert.equal(success, false);
    assert.equal(results.length, 1);
    assert.equal(calls.length, 1);
  });
});
