/* eslint-env node */
import {
  afterEach, beforeEach, describe, it, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let ready;
let sequence = 0;

mock.module('../../../scripts/scripts.js', {
  exports: { registerToolReady: (promise) => { ready = promise; } },
});
mock.module('../../../utils/config/config.js', {
  exports: { initConfigField: async () => {}, updateConfig: () => {} },
});
mock.module('../../../blocks/profile/profile.js', {
  exports: { ensureLogin: async () => true },
});

// diff.js imports its markdown converter from da-nx over https, which Node can't load.
const CONVERTERS_STUB = `data:text/javascript,${encodeURIComponent(
  "export const mdToDocDom = (md) => new window.DOMParser().parseFromString(md, 'text/html');",
)}`;
registerHooks({
  resolve: (specifier, context, nextResolve) => (
    specifier === 'https://main--da-nx--adobe.aem.live/nx/utils/converters.js'
      ? { url: CONVERTERS_STUB, shortCircuit: true }
      : nextResolve(specifier, context)
  ),
});

const hosts = (site) => ({
  preview: { url: `https://main--${site}--acme.aem.page/` },
  live: { url: `https://main--${site}--acme.aem.live/` },
});

// The spec-routed fake serves Helix 6 only; exact routes cover the Helix 5 requests.
const H5_ROUTES = {
  '/status/acme/docs/main': hosts('docs'),
  '/job/acme/docs/main/status/job-1': { state: 'completed' },
  '/job/acme/docs/main/status/job-1/details': { data: { resources: [] } },
  '/preview/acme/docs/main/page.md': '# Page',
  '/live/acme/docs/main/page.md': '# Page',
};

async function load(search) {
  window.history.replaceState(null, '', `/tools/page-status/diff.html?${search}`);
  sequence += 1;
  await import(`../../../tools/page-status/diff.js?test=${sequence}`);
  await ready;
}

async function waitFor(check, tries = 200) {
  if (check()) return;
  if (!tries) throw new Error('timed out waiting for the tool');
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await waitFor(check, tries - 1);
}

async function assertDiffRendered() {
  await waitFor(() => !document.querySelector('.diff-panel-loading'));
  assert.equal(document.querySelector('.diff-identical')?.textContent, 'No differences found in content.');
}

const visible = (name) => document.querySelector(`.diff-${name}`).getAttribute('aria-hidden') === 'false';
const errorText = () => document.querySelector('.diff-error p:last-of-type').textContent;

describe('page status diff', () => {
  const api = createMockAemApi();
  let h5Paths;
  let unexpected;
  let mocks;

  beforeEach(async () => {
    document.documentElement.innerHTML = await readFile(
      new URL('../../../tools/page-status/diff.html', import.meta.url),
      'utf8',
    );
    window.localStorage.clear();
    h5Paths = [];
    unexpected = [];
    api.install();
    const specFetch = global.fetch;
    mocks = [
      mock.method(console, 'error', () => {}),
      mock.method(global, 'fetch', async (url, init) => {
        const { origin, pathname } = new URL(url);
        if (origin !== 'https://admin.hlx.page') return specFetch(url, init);
        if (pathname.startsWith('/sidekick/')) {
          if (pathname.includes('/unavailable/')) return new Response('', { status: 404 });
          return new Response('{}', {
            headers: { 'x-api-upgrade-available': String(pathname.includes('/docs-h6/')) },
          });
        }
        h5Paths.push(pathname);
        const body = H5_ROUTES[pathname];
        if (body === undefined) {
          unexpected.push(pathname);
          return new Response('', { status: 404 });
        }
        return new Response(typeof body === 'string' ? body : JSON.stringify(body));
      }),
    ];
  });

  afterEach(() => {
    const { violations } = api;
    mocks.reverse().forEach((item) => item.mock.restore());
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
    assert.deepEqual(unexpected, []);
  });

  it('shows an error when the backend of the site cannot be detected', async () => {
    await load('org=acme&site=unavailable&path=/page');
    assert.equal(visible('loading'), false);
    assert.equal(visible('error'), true);
    assert.match(errorText(), /Admin backend detection failed for acme\/unavailable\/main: HTTP 404/);
  });

  describe('on a Helix 5 site', () => {
    it('reads the status job and shows that no page has pending changes', async () => {
      await load('org=acme&site=docs&job=job-1');
      assert.equal(visible('error'), false, errorText());
      assert.equal(visible('no-results'), true);
      assert.deepEqual(h5Paths.filter((path) => path.startsWith('/job/')), [
        '/job/acme/docs/main/status/job-1',
        '/job/acme/docs/main/status/job-1/details',
      ]);
    });

    it('reads the preview and live markdown of a single page', async () => {
      await load('org=acme&site=docs&path=/page');
      await assertDiffRendered();
      assert.deepEqual(h5Paths.filter((path) => path.endsWith('.md')).sort(), [
        '/live/acme/docs/main/page.md',
        '/preview/acme/docs/main/page.md',
      ]);
    });
  });

  describe('on a Helix 6 site', () => {
    const OLD = '2026-01-01T00:00:00.000Z';
    const NEW = '2026-02-01T00:00:00.000Z';
    const listing = (partition, files) => ({
      body: {
        children: Object.entries(files).map(([name, lastModified]) => ({
          path: `/acme/sites/docs-h6/${partition}/blog/${name}`, type: 'file', lastModified,
        })),
      },
    });

    beforeEach(() => {
      api.respond('status', { body: hosts('docs-h6') });
      api.respond('previewStatus', { body: '# Page' });
      api.respond('getLiveStatus', { body: '# Page' });
      api.respond('listPreviewFolder', listing('preview', { 'changed.md': NEW, 'current.md': OLD, 'new.md': NEW }));
      api.respond('listLiveFolder', listing('live', { 'changed.md': OLD, 'current.md': NEW }));
    });

    it('lists the folder, shows only the pages with pending changes and reads the first', async () => {
      await load('org=acme&site=docs-h6&folder=/blog/');
      await assertDiffRendered();
      assert.equal(visible('error'), false, errorText());
      assert.equal(visible('results'), true);
      const pages = [...document.querySelectorAll('.diff-page-list button')];
      assert.deepEqual(pages.map((button) => button.firstChild.textContent), ['/blog/changed']);
      assert.equal(document.querySelector('.diff-count').textContent, '1 page with pending changes');
      assert.deepEqual(api.calls.map((call) => call.pathname).filter((path) => !path.includes('/status/')).sort(), [
        '/acme/sites/docs-h6/live/blog/',
        '/acme/sites/docs-h6/live/blog/changed.md',
        '/acme/sites/docs-h6/preview/blog/',
        '/acme/sites/docs-h6/preview/blog/changed.md',
      ]);
    });

    it('shows a permissions error when live cannot be listed', async () => {
      api.respond('listLiveFolder', { status: 403 });
      await load('org=acme&site=docs-h6&folder=/blog/');
      assert.equal(visible('error'), true);
      assert.match(errorText(), /insufficient permissions to list published content/);
    });
  });
});
