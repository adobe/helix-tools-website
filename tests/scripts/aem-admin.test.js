/* eslint-env node */
import {
  describe, it, beforeEach, afterEach,
} from 'node:test';
import assert from 'node:assert/strict';
import admin from '../../scripts/aem-admin.js';
import runSharedBehaviorTests from './admin-shared-behaviors.js';

// ─── Shared behavioral contract ──────────────────────────────────────────────
describe('aem-admin.js', () => {
  runSharedBehaviorTests(admin, 'aem-api-version');
});

// ─── H6-specific functional tests ────────────────────────────────────────────
describe('aem-admin.js — H6 URL contract', () => {
  const realFetch = global.fetch;
  let calls;
  let respond;

  beforeEach(() => {
    calls = [];
    respond = () => new Response('', { status: 200 });
    global.fetch = async (url, init) => {
      calls.push({ url, init: init || {} });
      return respond();
    };
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  describe('admin.config(coords) URLs', () => {
    it('site-scoped URL is /{org}/sites/{site}/config.json', () => {
      assert.equal(
        admin.config({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/config.json',
      );
    });

    it('org-only URL is /{org}/config.json', () => {
      assert.equal(
        admin.config({ org: 'adobe' }).url,
        'https://api.aem.live/adobe/config.json',
      );
    });

    it('profile-scoped URL is /{org}/profiles/{profile}/config.json', () => {
      assert.equal(
        admin.config({ org: 'adobe', profile: 'p' }).url,
        'https://api.aem.live/adobe/profiles/p/config.json',
      );
    });

    it('select from site root descends into /{org}/sites/{site}/config/', async () => {
      await admin.config({ org: 'adobe', site: 'x' }).select('robots.txt').read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config/robots.txt');
    });

    // H6 rejects raw file content as text/plain or `{ txt }`; it accepts `{ body }` as JSON.
    it('update(text, { text: true }) POSTs { body: text } as JSON', async () => {
      await admin.config({ org: 'adobe', site: 'x' }).select('robots.txt').update('User-agent: *', { text: true });
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config/robots.txt');
      assert.equal(calls[0].init.method, 'POST');
      assert.deepEqual(JSON.parse(calls[0].init.body), { body: 'User-agent: *' });
      assert.equal(calls[0].init.headers.get('content-type'), 'application/json');
    });

    it('robots.txt reads are unchanged GETs', async () => {
      respond = () => new Response('User-agent: *', { status: 200, headers: { 'content-type': 'text/plain' } });
      const res = await admin.config({ org: 'adobe', site: 'x' }).select('robots.txt').read();
      assert.equal(calls[0].init.method, 'GET');
      assert.equal(calls[0].init.body, undefined);
      assert.equal(await res.text(), 'User-agent: *');
    });

    it('select from org root descends into /{org}/config/ — not equivalent to config({org, site})', async () => {
      // Unlike H5 (where /config/{org} is a fixed prefix), H6's config.json IS
      // the org root's leaf, so descending from it does not reach the same
      // path as config({org, site}).url — this is a real scheme difference,
      // not something callers should rely on.
      await admin.config({ org: 'adobe' }).select('sites/x/config.json').read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/config/sites/x/config.json');
    });

    it('.read() at the site root hits /{org}/sites/{site}/config.json', async () => {
      await admin.config({ org: 'adobe', site: 'x' }).read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json');
    });

    it('.read() at the org root hits /{org}/config.json', async () => {
      await admin.config({ org: 'adobe' }).read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/config.json');
    });

    it('.read() at the profile root hits /{org}/profiles/{profile}/config.json', async () => {
      await admin.config({ org: 'adobe', profile: 'p' }).read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/profiles/p/config.json');
    });
  });

  describe('admin.aggregated(coords) URLs', () => {
    it('.url is the site config with aggregated=true', () => {
      assert.equal(
        admin.aggregated({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/config.json?aggregated=true',
      );
    });

    it('.read() GETs the site config with aggregated=true', async () => {
      await admin.aggregated({ org: 'adobe', site: 'x' }).read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json?aggregated=true');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('is read-only', () => {
      const aggregated = admin.aggregated({ org: 'adobe', site: 'x' });
      ['update', 'create', 'remove', 'select'].forEach((method) => {
        assert.equal(aggregated[method], undefined, method);
      });
    });
  });

  describe('query params already in the URL', () => {
    it('win over the same key in params without duplicating it', async () => {
      await admin.aggregated({ org: 'adobe', site: 'x' })
        .read({ params: { aggregated: 'false' } });
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json?aggregated=true');
    });

    it('still append params with new keys', async () => {
      await admin.aggregated({ org: 'adobe', site: 'x' })
        .read({ params: { aggregated: 'false', trace: 'yes' } });
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json?aggregated=true&trace=yes');
    });
  });

  describe('admin.status(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/status', () => {
      assert.equal(
        admin.status({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/status',
      );
    });

    it('.get(path) appends to the base URL', async () => {
      await admin.status({ org: 'adobe', site: 'x' }).get('/en/index');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/status/en/index');
    });

    it('.get(path, { params }) appends query string', async () => {
      await admin.status({ org: 'adobe', site: 'x' }).get('/page', { params: { editUrl: 'auto' } });
      assert.equal(
        calls[0].url,
        'https://api.aem.live/adobe/sites/x/status/page?editUrl=auto',
      );
    });

    it('.update(path) POSTs a trigger', async () => {
      await admin.status({ org: 'adobe', site: 'x' }).update('/en/index');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/status/en/index');
      assert.equal(calls[0].init.method, 'POST');
    });
  });

  describe('admin.preview(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/preview', () => {
      assert.equal(
        admin.preview({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/preview',
      );
    });

    it('.get(path) GETs the preview status', async () => {
      await admin.preview({ org: 'adobe', site: 'x' }).get('/en/index');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/preview/en/index');
    });

    it('.update(path) POSTs a bodyless trigger', async () => {
      await admin.preview({ org: 'adobe', site: 'x' }).update('/en/index');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/preview/en/index');
    });

    it('.remove(path) DELETEs the preview', async () => {
      await admin.preview({ org: 'adobe', site: 'x' }).remove('/en/index');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/preview/en/index');
    });
  });

  describe('admin.live(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/live', () => {
      assert.equal(
        admin.live({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/live',
      );
    });

    it('.get/.update/.remove hit /{org}/sites/{site}/live/{path}', async () => {
      await admin.live({ org: 'adobe', site: 'x' }).get('/en/index');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/live/en/index');
    });
  });

  describe('admin.code(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/code', () => {
      assert.equal(
        admin.code({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/code',
      );
    });

    it('.get/.update/.remove hit /{org}/sites/{site}/code/{path}', async () => {
      await admin.code({ org: 'adobe', site: 'x' }).get('/scripts/scripts.js');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/code/scripts/scripts.js');
    });
  });

  describe('admin.psi(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/psi', () => {
      assert.equal(
        admin.psi({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/psi',
      );
    });

    it('.get() GETs the psi endpoint', async () => {
      await admin.psi({ org: 'adobe', site: 'x' }).get('');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/psi');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('.get("", { params }) appends query params', async () => {
      await admin.psi({ org: 'adobe', site: 'x' })
        .get('', { params: { url: 'https://main--x--adobe.aem.live/' } });
      const u = new URL(calls[0].url);
      assert.equal(u.searchParams.get('url'), 'https://main--x--adobe.aem.live/');
    });
  });

  describe('admin.log(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/log', () => {
      assert.equal(
        admin.log({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/log',
      );
    });

    it('.get(path) GETs logs', async () => {
      await admin.log({ org: 'adobe', site: 'x' }).get('');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/log');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('.update(path) POSTs a log update', async () => {
      await admin.log({ org: 'adobe', site: 'x' }).update('');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/log');
      assert.equal(calls[0].init.method, 'POST');
    });
  });

  describe('admin.index(coords) URLs', () => {
    it('.update("/*", body) hits /{org}/sites/{site}/index/*', async () => {
      await admin.index({ org: 'adobe', site: 'x' }).update('/*', JSON.stringify({ paths: ['/'] }));
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/index/*');
    });
  });

  describe('admin.sitemap(coords) URLs', () => {
    it('.update("/sitemap.xml") hits /{org}/sites/{site}/sitemap/sitemap.xml', async () => {
      await admin.sitemap({ org: 'adobe', site: 'x' }).update('/sitemap.xml');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/sitemap/sitemap.xml');
    });
  });

  describe('admin.job(coords) URLs', () => {
    it('.get("topic/name") hits /{org}/sites/{site}/jobs/topic/name', async () => {
      await admin.job({ org: 'adobe', site: 'x' }).get('index/job-123');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/jobs/index/job-123');
    });
  });

  describe('admin.pinVersion(version)', () => {
    it('pins every subsequent request under aem-api-version', async () => {
      const pinned = admin.pinVersion('1.2.3');
      await pinned.status({ org: 'adobe', site: 'x' }).get('/en/index');
      assert.equal(new URL(calls[0].url).searchParams.get('aem-api-version'), '1.2.3');
    });

    it('does not affect calls through the unpinned client', async () => {
      admin.pinVersion('1.2.3');
      await admin.status({ org: 'adobe', site: 'x' }).get('/en/index');
      assert.equal(new URL(calls[0].url).searchParams.get('aem-api-version'), null);
    });

    it('with no version, behaves like the unpinned client', async () => {
      const pinned = admin.pinVersion(undefined);
      await pinned.status({ org: 'adobe', site: 'x' }).get('/en/index');
      assert.equal(new URL(calls[0].url).searchParams.get('aem-api-version'), null);
    });

    it('per-call params still apply alongside the pinned version', async () => {
      const pinned = admin.pinVersion('1.2.3');
      await pinned.status({ org: 'adobe', site: 'x' }).get('/en/index', { params: { editUrl: 'auto' } });
      const u = new URL(calls[0].url);
      assert.equal(u.searchParams.get('aem-api-version'), '1.2.3');
      assert.equal(u.searchParams.get('editUrl'), 'auto');
    });
  });

  describe('admin.preview/live(coords).bulk(payload, opts)', () => {
    it('POSTs to the /{org}/sites/{site}/preview/ root with forceAsync set', async () => {
      await admin.preview({ org: 'adobe', site: 'x' }).bulk({ paths: ['/a'], forceUpdate: false });
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/preview/');
      assert.equal(calls[0].init.method, 'POST');
      assert.deepEqual(JSON.parse(calls[0].init.body), { paths: ['/a'], forceUpdate: false, forceAsync: true });
    });

    it('live(coords).bulk hits the /{org}/sites/{site}/live/ root', async () => {
      await admin.live({ org: 'adobe', site: 'x' }).bulk({ paths: ['/a'], forceUpdate: true });
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/live/');
    });

    it('a pinned client includes the version on bulk requests too', async () => {
      const pinned = admin.pinVersion('1.2.3');
      await pinned.preview({ org: 'adobe', site: 'x' }).bulk({ paths: ['/a'] });
      assert.equal(new URL(calls[0].url).searchParams.get('aem-api-version'), '1.2.3');
    });
  });

  describe('admin.snapshot(coords) URLs', () => {
    it('.url is /{org}/sites/{site}/snapshot', () => {
      assert.equal(
        admin.snapshot({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/snapshot',
      );
    });

    it('.get("") GETs the snapshot list', async () => {
      await admin.snapshot({ org: 'adobe', site: 'x' }).get('');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/snapshot');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('.get("name") GETs the named snapshot manifest', async () => {
      await admin.snapshot({ org: 'adobe', site: 'x' }).get('my-snapshot');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/snapshot/my-snapshot');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('.update("name", body) POSTs to the snapshot endpoint', async () => {
      await admin.snapshot({ org: 'adobe', site: 'x' }).update('my-snapshot', '{"review":"approved"}');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/snapshot/my-snapshot');
      assert.equal(calls[0].init.method, 'POST');
      assert.equal(calls[0].init.body, '{"review":"approved"}');
    });

    it('.remove("name/*") DELETEs snapshot paths', async () => {
      await admin.snapshot({ org: 'adobe', site: 'x' }).remove('my-snapshot/*');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/snapshot/my-snapshot/*');
      assert.equal(calls[0].init.method, 'DELETE');
    });
  });

  describe('admin.sidekick(coords) URLs', () => {
    it('.url is the aggregated site config', () => {
      assert.equal(
        admin.sidekick({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/config.json?aggregated=true',
      );
    });

    it('.get("config.json") GETs the aggregated site config', async () => {
      await admin.sidekick({ org: 'adobe', site: 'x' }).get('config.json');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json?aggregated=true');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('.read() GETs the aggregated site config', async () => {
      await admin.sidekick({ org: 'adobe', site: 'x' }).read();
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json?aggregated=true');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('rejects paths other than config.json without fetching', async () => {
      await assert.rejects(
        () => admin.sidekick({ org: 'adobe', site: 'x' }).get('other.json'),
        /unsupported sidekick path/,
      );
      assert.equal(calls.length, 0);
    });

    it('normalizes effective Sidekick config and retains request defaults and version pins', async () => {
      respond = () => Response.json({
        content: { source: { type: 'markup', url: 'https://editor.example.com' } },
        sidekick: {
          editUrlPattern: '{{contentSourceUrl}}{{pathname}}?org={{org}}',
          reviewHost: 'reviews.example.com',
        },
      });
      const client = admin.withRequestInit({ credentials: 'include', params: { trace: 'yes' } })
        .pinVersion('test-version');
      const result = await client.sidekick({ org: 'adobe', site: 'x' })
        .get('/config.json', { params: { trace: 'override' } });
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/config.json?aggregated=true&trace=override&aem-api-version=test-version');
      assert.equal(calls[0].init.method, 'GET');
      assert.equal(calls[0].init.credentials, 'include');
      assert.equal(result.ok, true);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), {
        editUrlPattern: '{{contentSourceUrl}}{{pathname}}?org={{org}}',
        editUrl: 'https://editor.example.com{{pathname}}?org={{org}}',
        reviewHost: 'reviews.example.com',
      });
    });

    it('exposes normalized Sidekick config through text as well as JSON', async () => {
      respond = () => Response.json({
        content: { source: { type: 'markup', url: 'https://editor.example.com' } },
        sidekick: { editUrlPattern: '{{contentSourceUrl}}{{pathname}}' },
      });
      const resource = admin.sidekick({ org: 'adobe', site: 'x' });
      const jsonResponse = await resource.get('config.json');
      const textResponse = await resource.get('config.json');
      assert.deepEqual(JSON.parse(await textResponse.text()), await jsonResponse.json());
      await assert.rejects(() => textResponse.json(), TypeError);
    });

    it('preserves Sidekick HTTP failures without trying to normalize the body', async () => {
      respond = () => new Response('Access denied', {
        status: 403,
        headers: { 'x-error': 'Missing config:read' },
      });
      const response = await admin.sidekick({ org: 'adobe', site: 'x' }).get('config.json');
      assert.equal(response.ok, false);
      assert.equal(response.status, 403);
      assert.equal(response.error, 'Missing config:read');
      assert.equal(await response.text(), 'Access denied');
    });

    it('does not expose .update or .remove', () => {
      const s = admin.sidekick({ org: 'adobe', site: 'x' });
      assert.equal(s.update, undefined);
      assert.equal(s.remove, undefined);
    });
  });

  describe('admin.medialog(coords) URLs', () => {
    it('.get("") GETs /{org}/sites/{site}/medialog', async () => {
      await admin.medialog({ org: 'adobe', site: 'x' }).get('');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/medialog');
      assert.equal(calls[0].init.method, 'GET');
    });

    it('does not expose .update or .remove', () => {
      const ml = admin.medialog({ org: 'adobe', site: 'x' });
      assert.equal(ml.update, undefined);
      assert.equal(ml.remove, undefined);
    });

    it('exposes .url equal to the base operation URL', () => {
      assert.equal(
        admin.medialog({ org: 'adobe', site: 'x' }).url,
        'https://api.aem.live/adobe/sites/x/medialog',
      );
    });
  });

  describe('admin.raw() H6 URLs', () => {
    it('/path resolves against https://api.aem.live', async () => {
      await admin.raw('GET', '/adobe/sites/x/status');
      assert.equal(calls[0].url, 'https://api.aem.live/adobe/sites/x/status');
    });
  });

  describe('admin.suggestions(coords) H6 URLs', () => {
    it('org-only includes /{org}/config.json', () => {
      const items = admin.suggestions({ org: 'adobe' });
      assert.ok(items.some(({ url }) => url === 'https://api.aem.live/adobe/config.json'));
    });

    it('org-only includes /{org}/sites.json and /{org}/profiles.json', () => {
      const items = admin.suggestions({ org: 'adobe' });
      assert.ok(items.some(({ url }) => url === 'https://api.aem.live/adobe/sites.json'));
      assert.ok(items.some(({ url }) => url === 'https://api.aem.live/adobe/profiles.json'));
    });

    it('with site includes /{org}/sites/{site}/config.json', () => {
      const items = admin.suggestions({ org: 'adobe', site: 'x' });
      assert.ok(items.some(({ url }) => url === 'https://api.aem.live/adobe/sites/x/config.json'));
    });

    it('with site includes status and preview URLs', () => {
      const items = admin.suggestions({ org: 'adobe', site: 'x' });
      assert.ok(items.some(({ url }) => url === 'https://api.aem.live/adobe/sites/x/status'));
      assert.ok(items.some(({ url }) => url === 'https://api.aem.live/adobe/sites/x/preview'));
    });

    it('org-only does not include site-specific URLs', () => {
      const items = admin.suggestions({ org: 'adobe' });
      assert.ok(items.every(({ url }) => !url.includes('/sites/x')));
    });
  });

  describe('admin.coordsFromURL(url) H6 patterns', () => {
    it('parses org + site from /{org}/sites/{site}/config.json', () => {
      assert.deepEqual(
        admin.coordsFromURL('https://api.aem.live/adobe/sites/x/config.json'),
        { org: 'adobe', site: 'x' },
      );
    });

    it('parses org-only from /{org}/config.json', () => {
      assert.deepEqual(
        admin.coordsFromURL('https://api.aem.live/adobe/config.json'),
        { org: 'adobe', site: null },
      );
    });

    it('treats /{org}/sites.json as org-only (list, not a specific site)', () => {
      assert.deepEqual(
        admin.coordsFromURL('https://api.aem.live/adobe/sites.json'),
        { org: 'adobe', site: null },
      );
    });

    it('parses org + site from an operation URL', () => {
      assert.deepEqual(
        admin.coordsFromURL('https://api.aem.live/adobe/sites/x/status'),
        { org: 'adobe', site: 'x' },
      );
    });

    it('parses org + site from an operation URL with content path', () => {
      assert.deepEqual(
        admin.coordsFromURL('https://api.aem.live/adobe/sites/x/preview/en/index'),
        { org: 'adobe', site: 'x' },
      );
    });

    it('derived client coordsFromURL parses correctly', () => {
      const a = admin.withRequestInit({ credentials: 'include' });
      assert.deepEqual(
        a.coordsFromURL('https://api.aem.live/adobe/sites/x/config.json'),
        { org: 'adobe', site: 'x' },
      );
    });
  });
});
