/* eslint-env node */
import {
  afterEach, beforeEach, describe, it, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

let ready;
let sequence = 0;
let requests;
let mocks;
const HOSTS = {
  preview: { url: 'https://main--docs--acme.aem.page/' },
  live: { url: 'https://main--docs--acme.aem.live/' },
};

mock.module('../../../scripts/scripts.js', {
  exports: { registerToolReady: (promise) => { ready = promise; } },
});
mock.module('../../../utils/config/config.js', {
  exports: { initConfigField: async () => {}, updateConfig: () => {} },
});
mock.module('../../../blocks/profile/profile.js', {
  exports: { ensureLogin: async () => true },
});

function answer(pathname) {
  if (pathname.startsWith('/status/acme/docs/main')) return HOSTS;
  if (pathname.endsWith('/status/job-1')) return { state: 'completed' };
  if (pathname.endsWith('/status/job-1/details')) return { data: { resources: [] } };
  if (pathname.endsWith('/page.md')) return '# Page';
  return undefined;
}

async function load(search) {
  window.history.replaceState(null, '', `/tools/page-status/diff.html?${search}`);
  sequence += 1;
  await import(`../../../tools/page-status/diff.js?test=${sequence}`);
  await ready;
}

const visible = (name) => document.querySelector(`.diff-${name}`).getAttribute('aria-hidden') === 'false';
const paths = () => requests.map((url) => new URL(url).pathname);

describe('page status diff on a Helix 5 site', () => {
  beforeEach(async () => {
    document.documentElement.innerHTML = await readFile(
      new URL('../../../tools/page-status/diff.html', import.meta.url),
      'utf8',
    );
    window.localStorage.clear();
    requests = [];
    mocks = [
      mock.method(console, 'error', () => {}),
      mock.method(global, 'fetch', async (url, init = {}) => {
        const { pathname } = new URL(url);
        if (pathname.startsWith('/sidekick/') && init.cache === 'no-store') {
          return new Response('{}', { headers: { 'x-api-upgrade-available': 'false' } });
        }
        requests.push(String(url));
        const body = answer(pathname);
        if (body === undefined) return new Response('', { status: 404 });
        return new Response(typeof body === 'string' ? body : JSON.stringify(body));
      }),
    ];
  });

  afterEach(() => {
    mocks.reverse().forEach((item) => item.mock.restore());
  });

  it('reads the status job and shows that no page has pending changes', async () => {
    await load('org=acme&site=docs&job=job-1');
    assert.equal(visible('error'), false, document.querySelector('.diff-error').textContent);
    assert.equal(visible('no-results'), true);
    assert.deepEqual(paths().filter((path) => path.startsWith('/job/')), [
      '/job/acme/docs/main/status/job-1',
      '/job/acme/docs/main/status/job-1/details',
    ]);
  });

  it('reads the preview and live markdown of a single page', async () => {
    await load('org=acme&site=docs&path=/page');
    assert.deepEqual(paths().filter((path) => path.endsWith('.md')).sort(), [
      '/live/acme/docs/main/page.md',
      '/preview/acme/docs/main/page.md',
    ]);
  });
});
