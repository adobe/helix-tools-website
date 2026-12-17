/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let toolReady;
let observers = [];
let loggedIn = true;

mock.module('../../../scripts/scripts.js', {
  exports: { registerToolReady: (ready) => { toolReady = ready; } },
});
mock.module('../../../scripts/aem.js', {
  exports: { loadCSS: async () => {} },
});
mock.module('../../../blocks/profile/profile.js', {
  exports: { ensureLogin: async () => loggedIn },
});
mock.module('../../../blocks/modal/modal.js', {
  exports: { createModal: async () => ({ block: document.createElement('div'), showModal: () => {} }) },
});

class FakeIntersectionObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
    observers.push(this);
  }

  observe(target) { this.targets.push(target); }

  unobserve(target) { this.targets = this.targets.filter((t) => t !== target); }

  disconnect() { this.targets = []; }
}

async function waitFor(check, tries = 200) {
  if (check()) return;
  if (!tries) throw new Error('timed out waiting for the tool');
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await waitFor(check, tries - 1);
}

let n = 0;

describe('site-admin:site-admin.js (H6)', () => {
  const api = createMockAemApi();
  let org;
  const sitesElem = () => document.querySelector('div#sites');
  const names = () => [...sitesElem().querySelectorAll('.site-card')].map((c) => c.dataset.site);
  const card = (name) => sitesElem().querySelector(`.site-card[data-site="${name}"]`);
  const message = () => sitesElem().querySelector('.access-message')?.textContent;
  const observer = () => observers.at(-1);
  const intersect = (name) => observer().callback([{ isIntersecting: true, target: card(name) }]);
  const list = async (siteName = '') => {
    document.getElementById('org').value = org;
    document.getElementById('site').value = siteName;
    document.getElementById('site-admin-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    await waitFor(() => sitesElem().getAttribute('aria-hidden') === null && sitesElem().children.length > 0);
  };
  const refresh = (detail) => window
    .dispatchEvent(new window.CustomEvent('sites-refresh', { detail: { orgValue: org, ...detail } }));

  before(async () => {
    const html = await readFile(new URL('../../../tools/site-admin/index.html', import.meta.url), 'utf8');
    [document.body.innerHTML] = html.match(/<main>[\s\S]*<\/main>/);
    document.querySelector('.console').innerHTML = '<table><tbody></tbody></table>';
    global.localStorage = window.localStorage;
    global.CustomEvent = window.CustomEvent;
    global.IntersectionObserver = FakeIntersectionObserver;
    global.CSS = { escape: (s) => s };
    await import('../../../tools/site-admin/site-admin.js');
    await toolReady;
  });

  beforeEach(() => {
    n += 1;
    org = `org${n}`;
    observers = [];
    loggedIn = true;
    api.install();
    const specFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        return new Response(null, { status: 401, headers: { 'x-api-upgrade-available': 'true' } });
      }
      return specFetch(url, init);
    };
  });

  afterEach(() => {
    const { violations } = api;
    api.uninstall();
    api.reset();
    sitesElem().replaceChildren();
    document.querySelector('.console tbody').innerHTML = '';
    window.localStorage.clear();
    window.history.replaceState({}, '', '/tools/site-admin/index.html');
    assert.deepEqual(violations, []);
  });

  it('lists the sites of an org with a count and an add button', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'beta' }, { name: 'alpha' }] } });
    await list();

    assert.deepEqual(names(), ['alpha', 'beta']);
    assert.equal(sitesElem().querySelector('.sites-count').textContent, '2 sites');
    assert.ok(sitesElem().querySelector('.add-site-btn'));
    assert.deepEqual(api.calls.map((c) => [c.method, c.operationId]), [['GET', 'getConfigSites']]);
    assert.equal(api.calls[0].pathParams.org, org);
  });

  it('puts favorites first and marks the site from the URL as selected', async () => {
    window.localStorage.setItem(`site-admin-favorites-${org}`, JSON.stringify(['zed']));
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'zed' }, { name: 'beta' }] } });
    await list('beta');

    assert.deepEqual(names()[0], 'beta');
    assert.ok(card('beta').classList.contains('selected'));
    assert.ok(card('zed').classList.contains('favorited'));
  });

  it('shows a hint when the requested site is not in the list', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }] } });
    await list('missing');

    const hint = document.querySelector('.site-not-found-hint');
    assert.equal(hint.hidden, false);
    assert.match(hint.textContent, /missing/);
  });

  it('loads site details lazily when a card scrolls into view', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'beta' }] } });
    await list();
    assert.equal(api.calls.length, 1);
    assert.equal(observer().targets.length, 2);

    api.respond('getConfigSite', {
      body: {
        version: 1,
        code: {
          source: {
            type: 'byogit', url: 'https://git.example/a', owner: 'o', repo: 'r',
          },
        },
        content: { source: { url: 'https://content.da.live/o/r/', type: 'markup' }, overlay: { url: 'https://overlay.example' } },
        cdn: { prod: { host: 'www.example.com' } },
        access: { preview: { allow: ['*@example.com'] } },
      },
    });
    intersect('alpha');
    await waitFor(() => card('alpha').dataset.codeUrl);

    const a = card('alpha');
    assert.equal(a.dataset.codeUrl, 'https://git.example/a');
    assert.equal(a.dataset.contentUrl, 'https://content.da.live/o/r/');
    assert.equal(a.dataset.overlayUrl, 'https://overlay.example');
    assert.equal(a.dataset.byogitOwner, 'o');
    assert.equal(a.dataset.byogitRepo, 'r');
    assert.equal(a.dataset.hasAuth, 'true');
    assert.equal(a.querySelector('.auth-icon.auth-preview').hasAttribute('aria-hidden'), false);
    assert.equal(a.querySelector('.auth-icon.auth-live').getAttribute('aria-hidden'), 'true');
    assert.equal(a.querySelector('.site-card-cdn').href, 'https://www.example.com/');
    assert.ok(a.querySelector('.site-card-cdn').classList.contains('visible'));
    assert.equal(a.querySelector('.site-card-source[data-type="code"]').href, 'https://git.example/a');

    const detailCalls = api.calls.filter((c) => c.operationId === 'getConfigSite');
    assert.deepEqual(detailCalls.map((c) => c.pathParams.site), ['alpha']);
    assert.equal(card('beta').dataset.codeUrl, undefined);
  });

  it('shows only the requested site with limited access on a 403 for the org', async () => {
    api.respond('getConfigSites', { status: 403, body: {} });
    api.respond('getConfigSite', { body: { version: 1, code: { source: { url: 'https://github.com/a/b' } } } });
    await list('mine');

    assert.deepEqual(names(), ['mine']);
    assert.equal(sitesElem().querySelector('.add-site-btn'), null);
    assert.ok(card('mine').querySelector('.menu-item[data-action="delete"]').disabled);
    assert.ok(card('mine').querySelector('.menu-item[data-action="clone"]').disabled);
    assert.equal(card('mine').dataset.codeUrl, 'https://github.com/a/b');
  });

  it('explains an unavailable site on a 403 for the org and a 404 for the site', async () => {
    api.respond('getConfigSites', { status: 403, body: {} });
    api.respond('getConfigSite', { status: 404, body: {} });
    await list('gone');

    assert.match(message(), new RegExp(`Site "gone" isn't available in org "${org}"`));
  });

  it('reports other failures when reading the requested site', async () => {
    api.respond('getConfigSites', { status: 403, body: {} });
    api.respond('getConfigSite', { status: 500, body: {} });
    await list('broken');

    assert.equal(message(), 'Failed to load site "broken" (HTTP 500).');
  });

  it('tells a non-admin to enter a site name on a 403 without a site', async () => {
    api.respond('getConfigSites', { status: 403, body: {} });
    await list();

    assert.match(message(), /not an admin of this org/);
  });

  it('asks the user to sign in when login is cancelled, without calling the API', async () => {
    loggedIn = false;
    document.getElementById('org').value = org;
    document.getElementById('site').value = '';
    document.getElementById('site-admin-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    await waitFor(() => {
      window.dispatchEvent(new window.Event('profile-cancelled'));
      return !!message();
    });

    assert.equal(message(), 'Sign-in required. Click List to try again.');
    assert.deepEqual(names(), []);
    assert.deepEqual(api.calls, []);
  });

  it('removes a deleted card and updates the count', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'beta' }] } });
    await list();
    refresh({ action: 'delete', siteName: 'alpha' });

    assert.deepEqual(names(), ['beta']);
    assert.equal(sitesElem().querySelector('.sites-count').textContent, '1 site');
  });

  it('re-reads the config of an updated card', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }] } });
    await list();
    api.respond('getConfigSite', { body: { version: 1, code: { source: { url: 'https://github.com/new/repo' } } } });
    refresh({ action: 'update', siteName: 'alpha' });
    await waitFor(() => card('alpha').dataset.codeUrl);

    assert.equal(card('alpha').dataset.codeUrl, 'https://github.com/new/repo');
  });

  it('inserts an added site in sorted order and reads its config', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'gamma' }] } });
    await list();
    api.respond('getConfigSite', { body: { version: 1, code: { source: { url: 'https://github.com/a/b' } } } });
    refresh({ action: 'add', siteName: 'beta' });
    await waitFor(() => card('beta')?.dataset.codeUrl);

    assert.deepEqual(names(), ['alpha', 'beta', 'gamma']);
    assert.equal(sitesElem().querySelector('.sites-count').textContent, '3 sites');
  });

  it('reloads the list for any other refresh action', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }] } });
    await list();
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'beta' }] } });
    refresh({ action: 'reload' });
    await waitFor(() => names().length === 2);

    assert.deepEqual(names(), ['alpha', 'beta']);
  });

  it('filters cards by the search text', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'beta' }] } });
    await list();
    const input = sitesElem().querySelector('.search-input');
    input.value = 'BE';
    input.dispatchEvent(new window.Event('input'));

    assert.equal(card('alpha').getAttribute('aria-hidden'), 'true');
    assert.equal(card('beta').getAttribute('aria-hidden'), 'false');
  });

  it('switches to list view and remembers the choice', async () => {
    api.respond('getConfigSites', { body: { sites: [{ name: 'alpha' }, { name: 'beta' }] } });
    await list();
    sitesElem().querySelector('.view-btn[data-view="list"]').click();

    assert.ok(sitesElem().querySelector('.sites-grid').classList.contains('list-view'));
    assert.equal(window.localStorage.getItem('site-admin-view'), 'list');
  });
});
