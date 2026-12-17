import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from '../../helpers/mock-aem-api.js';

mock.module('../../../scripts/scripts.js', { exports: { registerToolReady: () => {} } });
mock.module('../../../scripts/aem.js', { exports: { loadCSS: async () => {} } });
mock.module('../../../blocks/modal/modal.js', {
  exports: {
    createModal: async () => {
      const block = document.createElement('div');
      block.innerHTML = '<dialog><div class="modal-content"></div></dialog>';
      block.querySelector('dialog').close = () => {};
      document.body.append(block);
      return { block, showModal: () => {} };
    },
  },
});

let n = 0;

describe('site-admin:modals.js save/delete (H6)', () => {
  const api = createMockAemApi();
  let saveSiteAndRefresh;
  let deleteSiteAndRefresh;
  let events;
  let org;
  let site;
  const onRefresh = (e) => events.push(e.detail);

  before(async () => {
    global.localStorage = window.localStorage;
    global.CustomEvent = window.CustomEvent;
    ({ saveSiteAndRefresh, deleteSiteAndRefresh } = await import('../../../tools/site-admin/helpers/modals.js'));
  });

  beforeEach(() => {
    n += 1;
    org = `org${n}`;
    site = `site${n}`;
    events = [];
    api.install();
    const specFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        return new Response(null, { status: 401, headers: { 'x-api-upgrade-available': 'true' } });
      }
      return specFetch(url, init);
    };
    window.addEventListener('sites-refresh', onRefresh);
  });

  afterEach(() => {
    const { violations } = api;
    window.removeEventListener('sites-refresh', onRefresh);
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
  });

  const ops = () => api.calls.map((c) => [c.method, c.operationId]);
  const existing = { version: 1, code: { source: { url: 'https://github.com/a/b' } } };

  it('updates an existing site with POST and refreshes the list', async () => {
    api.respond('updateConfigSite', { status: 200, body: {} });
    let closed = false;
    const ok = await saveSiteAndRefresh(
      org,
      site,
      'https://github.com/a/b',
      'https://example.com/content',
      existing,
      () => { closed = true; },
    );
    assert.equal(ok, true);
    assert.equal(closed, true);
    assert.deepEqual(ops(), [['POST', 'updateConfigSite']]);
    assert.deepEqual(events, [{ orgValue: org, action: 'update', siteName: site }]);
  });

  it('writes code.json after the site config for byogit', async () => {
    api.respond('updateConfigSite', { status: 200, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    const ok = await saveSiteAndRefresh(
      org,
      site,
      'https://github.com/a/b',
      'https://example.com/content',
      existing,
      () => {},
      null,
      'update',
      { owner: 'a', repo: 'b' },
    );
    assert.equal(ok, true);
    assert.deepEqual(ops(), [['POST', 'updateConfigSite'], ['POST', 'updateConfigSiteSub']]);
    assert.equal(api.calls[1].pathParams.path, 'code.json');
    assert.equal(api.calls[1].body.source.type, 'byogit');
    assert.equal(api.calls[1].body.owner, 'a');
    assert.equal(api.calls[1].body.repo, 'b');
  });

  it('skips code.json and the refresh when the site update fails', async () => {
    api.respond('updateConfigSite', { status: 400, body: {} });
    const ok = await saveSiteAndRefresh(
      org,
      site,
      'https://github.com/a/b',
      'https://example.com/content',
      existing,
      () => {},
      null,
      'update',
      { owner: 'a', repo: 'b' },
    );
    assert.equal(ok, false);
    assert.deepEqual(ops(), [['POST', 'updateConfigSite']]);
    assert.deepEqual(events, []);
  });

  it('creates a new site with PUT for the add action', async () => {
    api.respond('createConfigSite', { status: 201, body: {} });
    const ok = await saveSiteAndRefresh(
      org,
      site,
      'https://github.com/a/b',
      'https://example.com/content',
      {},
      () => {},
      null,
      'add',
      null,
      'sourcebus',
    );
    assert.equal(ok, true);
    assert.deepEqual(ops(), [['PUT', 'createConfigSite']]);
    assert.deepEqual(events, [{ orgValue: org, action: 'add', siteName: site }]);
  });

  it('deletes a site with DELETE and refreshes the list', async () => {
    api.respond('deleteConfigSite', { status: 204 });
    let closed = false;
    const ok = await deleteSiteAndRefresh(org, site, () => { closed = true; });
    assert.equal(ok, true);
    assert.equal(closed, true);
    assert.deepEqual(ops(), [['DELETE', 'deleteConfigSite']]);
    assert.deepEqual(events, [{ orgValue: org, action: 'delete', siteName: site }]);
  });

  it('does not refresh when the delete fails', async () => {
    api.respond('deleteConfigSite', { status: 403, body: {} });
    const ok = await deleteSiteAndRefresh(org, site, () => {});
    assert.equal(ok, false);
    assert.deepEqual(events, []);
  });
});

describe('site-admin:modals.js secrets and API keys (H6)', () => {
  const api = createMockAemApi();
  let openSecretModal;
  let openApiKeyModal;
  let org;
  let site;

  before(async () => {
    global.localStorage = window.localStorage;
    global.CustomEvent = window.CustomEvent;
    ({ openSecretModal, openApiKeyModal } = await import('../../../tools/site-admin/helpers/modals.js'));
  });

  beforeEach(() => {
    n += 1;
    org = `org${n}`;
    site = `site${n}`;
    document.body.innerHTML = '';
    global.confirm = () => true;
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
    assert.deepEqual(violations, []);
  });

  const until = async (cond) => {
    for (let i = 0; i < 100 && !cond(); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => { setTimeout(r, 5); });
    }
    assert.ok(cond(), 'condition not met in time');
  };
  const rows = () => [...document.querySelectorAll('.item-row')].map((r) => r.dataset.id);
  const ops = () => api.calls.map((c) => [c.method, c.operationId]);

  it('lists the secrets of a site', async () => {
    api.respond('getConfigSiteSub', { status: 200, body: { s1: { id: 's1' }, s2: { id: 's2' } } });
    api.respond('getConfigSite', { status: 200, body: {} });
    await openSecretModal(site, org);
    await until(() => rows().length === 2);
    assert.deepEqual(rows(), ['s1', 's2']);
    assert.equal(api.calls.find((c) => c.operationId === 'getConfigSiteSub').pathParams.path, 'secrets.json');
  });

  it('shows an empty list when the secrets are not found', async () => {
    api.respond('getConfigSiteSub', { status: 404, body: {} });
    api.respond('getConfigSite', { status: 200, body: {} });
    await openSecretModal(site, org);
    await until(() => document.querySelector('.empty-state'));
    assert.match(document.querySelector('.empty-state').textContent, /No secrets configured/);
  });

  it('creates a named secret', async () => {
    api.respond('getConfigSiteSub', { status: 200, body: {} });
    api.respond('getConfigSite', { status: 200, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: { id: 'my-secret', value: 'shh' } });
    await openSecretModal(site, org);
    await until(() => document.querySelector('.empty-state'));
    document.querySelector('#secret-name').value = 'my-secret';
    document.querySelector('.create-btn').click();
    await until(() => document.querySelector('.new-item-result.visible'));
    const create = api.calls.find((c) => c.operationId === 'updateConfigSiteSub');
    assert.equal(create.pathParams.path, 'secrets/my-secret.json');
    assert.equal(document.querySelector('.item-value').value, 'shh');
  });

  it('deletes a secret that is not used for site access', async () => {
    api.respond('getConfigSiteSub', { status: 200, body: { s1: { id: 's1' } } });
    api.respond('getConfigSite', { status: 200, body: {} });
    api.respond('deleteConfigSiteSub', { status: 204 });
    await openSecretModal(site, org);
    await until(() => rows().length === 1);
    document.querySelector('.delete-btn').click();
    await until(() => api.calls.some((c) => c.operationId === 'deleteConfigSiteSub'));
    assert.equal(
      api.calls.find((c) => c.operationId === 'deleteConfigSiteSub').pathParams.path,
      'secrets/s1.json',
    );
    assert.ok(!ops().some(([m, id]) => m === 'POST' && id === 'updateConfigSite'));
  });

  it('removes a site-access secret from the access config before deleting it', async () => {
    api.respond('getConfigSiteSub', { status: 200, body: { s1: { id: 's1' } } });
    api.respond('getConfigSite', {
      status: 200,
      body: { access: { site: { allow: ['*@adobe.com'], secretId: ['s1'] } } },
    });
    api.respond('updateConfigSite', { status: 200, body: {} });
    api.respond('deleteConfigSiteSub', { status: 204 });
    await openSecretModal(site, org);
    await until(() => rows().length === 1);
    document.querySelector('.delete-btn').click();
    await until(() => api.calls.some((c) => c.operationId === 'deleteConfigSiteSub'));
    const order = api.calls.map((c) => c.operationId);
    assert.ok(order.indexOf('updateConfigSite') < order.indexOf('deleteConfigSiteSub'));
    const update = api.calls.find((c) => c.operationId === 'updateConfigSite');
    assert.ok(!JSON.stringify(update.body.access).includes('"s1"'));
  });

  it('lists API keys', async () => {
    api.respond('listSiteApiKeys', {
      status: 200,
      body: { k1: { description: 'ci', roles: ['admin'] } },
    });
    await openApiKeyModal(site, org);
    await until(() => rows().length === 1);
    assert.deepEqual(rows(), ['k1']);
  });

  it('creates an API key with the chosen role and description', async () => {
    api.respond('listSiteApiKeys', { status: 200, body: {} });
    api.respond('createSiteApiKey', { status: 200, body: { id: 'k2', value: 'tok' } });
    await openApiKeyModal(site, org);
    await until(() => document.querySelector('.empty-state'));
    document.querySelector('#apikey-role').value = 'publish';
    document.querySelector('#apikey-description').value = 'ci key';
    document.querySelector('.create-btn').click();
    await until(() => document.querySelector('.new-item-result.visible'));
    const create = api.calls.find((c) => c.operationId === 'createSiteApiKey');
    assert.deepEqual(create.body, { roles: ['publish'], description: 'ci key' });
  });

  it('deletes an API key', async () => {
    api.respond('listSiteApiKeys', { status: 200, body: { k1: { roles: ['admin'] } } });
    api.respond('deleteConfigSiteSub', { status: 204 });
    await openApiKeyModal(site, org);
    await until(() => rows().length === 1);
    document.querySelector('.delete-btn').click();
    await until(() => api.calls.some((c) => c.operationId === 'deleteConfigSiteSub'));
    assert.equal(
      api.calls.find((c) => c.operationId === 'deleteConfigSiteSub').pathParams.path,
      'apiKeys/k1.json',
    );
  });
});

describe('site-admin:modals.js edit source (H6)', () => {
  const api = createMockAemApi();
  let openEditSourceModal;
  let org;
  let site;
  let events;
  const onRefresh = (e) => events.push(e.detail);

  before(async () => {
    global.localStorage = window.localStorage;
    global.CustomEvent = window.CustomEvent;
    ({ openEditSourceModal } = await import('../../../tools/site-admin/helpers/modals.js'));
  });

  beforeEach(() => {
    n += 1;
    org = `org${n}`;
    site = `site${n}`;
    events = [];
    document.body.innerHTML = '';
    api.install();
    const specFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        return new Response(null, { status: 401, headers: { 'x-api-upgrade-available': 'true' } });
      }
      return specFetch(url, init);
    };
    window.addEventListener('sites-refresh', onRefresh);
  });

  afterEach(() => {
    const { violations } = api;
    window.removeEventListener('sites-refresh', onRefresh);
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
  });

  const until = async (cond) => {
    for (let i = 0; i < 100 && !cond(); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => { setTimeout(r, 5); });
    }
    assert.ok(cond(), 'condition not met in time');
  };
  const submit = () => document.querySelector('.edit-source-form')
    .dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
  const ops = () => api.calls.map((c) => [c.method, c.operationId]);
  const current = { version: 1, code: { source: { url: 'https://github.com/a/b' } } };

  it('reads the site config, then saves the new source URLs', async () => {
    api.respond('getConfigSite', { status: 200, body: current });
    api.respond('updateConfigSite', { status: 200, body: {} });
    await openEditSourceModal(org, site, 'https://github.com/a/b', 'https://example.com/old');
    document.querySelector('#edit-code').value = 'https://github.com/x/y';
    document.querySelector('#edit-content').value = 'https://example.com/new';
    submit();
    await until(() => events.length === 1);
    assert.deepEqual(ops(), [['GET', 'getConfigSite'], ['POST', 'updateConfigSite']]);
    const { body } = api.calls[1];
    assert.equal(body.code.source.url, 'https://github.com/x/y');
    assert.equal(body.content.source.url, 'https://example.com/new');
    assert.deepEqual(events, [{ orgValue: org, action: 'update', siteName: site }]);
  });

  it('writes owner and repo to code.json for bring-your-own-git', async () => {
    api.respond('getConfigSite', { status: 200, body: current });
    api.respond('updateConfigSite', { status: 200, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await openEditSourceModal(
      org,
      site,
      '',
      'https://example.com/c',
      null,
      { owner: '1234', repo: 'my-repo' },
    );
    submit();
    await until(() => events.length === 1);
    const sub = api.calls.find((c) => c.operationId === 'updateConfigSiteSub');
    assert.equal(sub.pathParams.path, 'code.json');
    assert.equal(sub.body.owner, '1234');
    assert.equal(sub.body.repo, 'my-repo');
  });

  it('does not save when the current site config cannot be read', async () => {
    api.respond('getConfigSite', { status: 500, body: {} });
    await openEditSourceModal(org, site, 'https://github.com/a/b', 'https://example.com/c');
    submit();
    await until(() => document.querySelector('.save-btn').textContent === 'Save Changes'
      && api.calls.length === 1);
    assert.deepEqual(ops(), [['GET', 'getConfigSite']]);
    assert.deepEqual(events, []);
  });
});

describe('site-admin:modals.js authentication and delete (H6)', () => {
  const api = createMockAemApi();
  let openAuthModal;
  let openDeleteSiteModal;
  let org;
  let site;
  let events;
  const onRefresh = (e) => events.push(e.detail);

  before(async () => {
    global.localStorage = window.localStorage;
    global.CustomEvent = window.CustomEvent;
    ({ openAuthModal, openDeleteSiteModal } = await import('../../../tools/site-admin/helpers/modals.js'));
  });

  beforeEach(() => {
    n += 1;
    org = `org${n}`;
    site = `site${n}`;
    events = [];
    document.body.innerHTML = '';
    global.confirm = () => true;
    api.install();
    const specFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        return new Response(null, { status: 401, headers: { 'x-api-upgrade-available': 'true' } });
      }
      return specFetch(url, init);
    };
    window.addEventListener('sites-refresh', onRefresh);
  });

  afterEach(() => {
    const { violations } = api;
    window.removeEventListener('sites-refresh', onRefresh);
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
  });

  const until = async (cond) => {
    for (let i = 0; i < 100 && !cond(); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => { setTimeout(r, 5); });
    }
    assert.ok(cond(), 'condition not met in time');
  };
  const rows = () => [...document.querySelectorAll('.auth-tokens .item-row')].map((r) => r.dataset.id);
  const ops = () => api.calls.map((c) => [c.method, c.operationId]);
  const protectedConfig = {
    access: { site: { allow: ['*@adobe.com'], secretId: ['tok1'] } },
  };

  it('protects a public site: creates a secret, then saves the access config', async () => {
    api.respond('getConfigSite', { status: 200, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: { id: 'gen1', value: 'shh' } });
    api.respond('updateConfigSite', { status: 200, body: {} });
    await openAuthModal(site, org);
    document.querySelector('#auth-scope').value = 'site';
    document.querySelector('#auth-scope').dispatchEvent(new window.Event('change', { bubbles: true }));
    document.querySelector('#auth-users').value = '*@adobe.com, bob@example.com';
    document.querySelector('.save-auth-btn').click();
    await until(() => !document.querySelector('.auth-token-result').hasAttribute('aria-hidden'));
    assert.deepEqual(ops(), [
      ['GET', 'getConfigSite'],
      ['POST', 'updateConfigSiteSub'],
      ['GET', 'getConfigSite'],
      ['POST', 'updateConfigSite'],
    ]);
    assert.equal(api.calls[1].pathParams.path, 'secrets.json');
    assert.deepEqual(api.calls[3].body.access, {
      site: { allow: ['*@adobe.com', 'bob@example.com'], secretId: ['gen1'] },
    });
    assert.equal(document.querySelector('.auth-token-value').value, 'shh');
  });

  it('does not save a protected scope without allowed users', async () => {
    api.respond('getConfigSite', { status: 200, body: {} });
    await openAuthModal(site, org);
    document.querySelector('#auth-scope').value = 'site';
    document.querySelector('.save-auth-btn').click();
    await until(() => document.querySelector('.field-error.visible'));
    assert.deepEqual(ops(), [['GET', 'getConfigSite']]);
  });

  it('removes the access config when switching to public', async () => {
    api.respond('getConfigSite', { status: 200, body: protectedConfig });
    api.respond('getConfigSiteSub', { status: 200, body: { tok1: { id: 'tok1' } } });
    api.respond('updateConfigSite', { status: 200, body: {} });
    await openAuthModal(site, org);
    document.querySelector('#auth-scope').value = 'none';
    document.querySelector('#auth-scope').dispatchEvent(new window.Event('change', { bubbles: true }));
    document.querySelector('.save-auth-btn').click();
    await until(() => api.calls.some((c) => c.operationId === 'updateConfigSite'));
    assert.deepEqual(api.calls.find((c) => c.operationId === 'updateConfigSite').body.access, {});
  });

  it('lists the access tokens of a protected site', async () => {
    api.respond('getConfigSite', { status: 200, body: protectedConfig });
    api.respond('getConfigSiteSub', { status: 200, body: { tok1: { id: 'tok1' } } });
    await openAuthModal(site, org);
    await until(() => rows().length === 1);
    assert.deepEqual(rows(), ['tok1']);
    assert.equal(api.calls.find((c) => c.operationId === 'getConfigSiteSub').pathParams.path, 'secrets.json');
  });

  it('adds a named token: creates the secret, then adds it to the access config', async () => {
    api.respond('getConfigSite', { status: 200, body: protectedConfig });
    api.respond('getConfigSiteSub', { status: 200, body: { tok1: { id: 'tok1' } } });
    api.respond('updateConfigSiteSub', { status: 200, body: { id: 'qa', value: 'shh' } });
    api.respond('updateConfigSite', { status: 200, body: {} });
    await openAuthModal(site, org);
    await until(() => rows().length === 1);
    document.querySelector('#token-name').value = 'qa';
    document.querySelector('.add-token-btn').click();
    await until(() => api.calls.some((c) => c.operationId === 'updateConfigSite'));
    assert.equal(api.calls.find((c) => c.operationId === 'updateConfigSiteSub').pathParams.path, 'secrets/qa.json');
    assert.deepEqual(
      api.calls.find((c) => c.operationId === 'updateConfigSite').body.access.site.secretId,
      ['tok1', 'qa'],
    );
  });

  it('rejects an invalid token name without calling the API', async () => {
    api.respond('getConfigSite', { status: 200, body: protectedConfig });
    api.respond('getConfigSiteSub', { status: 200, body: { tok1: { id: 'tok1' } } });
    await openAuthModal(site, org);
    await until(() => rows().length === 1);
    document.querySelector('#token-name').value = 'Bad Name';
    document.querySelector('.add-token-btn').click();
    await until(() => document.querySelector('.token-name-error.visible'));
    assert.ok(!ops().some(([m]) => m === 'POST'));
  });

  it('revokes a token: updates access first, then deletes the secret', async () => {
    api.respond('getConfigSite', { status: 200, body: protectedConfig });
    api.respond('getConfigSiteSub', { status: 200, body: { tok1: { id: 'tok1' } } });
    api.respond('updateConfigSite', { status: 200, body: {} });
    api.respond('deleteConfigSiteSub', { status: 204 });
    await openAuthModal(site, org);
    await until(() => rows().length === 1);
    document.querySelector('.revoke-btn').click();
    await until(() => api.calls.some((c) => c.operationId === 'deleteConfigSiteSub'));
    const order = api.calls.map((c) => c.operationId);
    assert.ok(order.indexOf('updateConfigSite') < order.indexOf('deleteConfigSiteSub'));
    assert.equal(api.calls.find((c) => c.operationId === 'deleteConfigSiteSub').pathParams.path, 'secrets/tok1.json');
    assert.ok(!JSON.stringify(api.calls.find((c) => c.operationId === 'updateConfigSite').body.access).includes('tok1'));
  });

  it('deletes a site only after the name is typed, then refreshes the list', async () => {
    api.respond('deleteConfigSite', { status: 204 });
    await openDeleteSiteModal(org, site);
    const input = document.querySelector('#delete-confirm-input');
    const btn = document.querySelector('.delete-btn');
    assert.equal(btn.disabled, true);
    input.value = 'wrong';
    input.dispatchEvent(new window.Event('input'));
    assert.equal(btn.disabled, true);
    input.value = site;
    input.dispatchEvent(new window.Event('input'));
    assert.equal(btn.disabled, false);
    document.querySelector('.delete-site-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
    await until(() => events.length === 1);
    assert.deepEqual(ops(), [['DELETE', 'deleteConfigSite']]);
    assert.deepEqual(events, [{ orgValue: org, action: 'delete', siteName: site }]);
  });

  it('keeps the site and re-enables the button when the delete fails', async () => {
    api.respond('deleteConfigSite', { status: 403, body: {} });
    await openDeleteSiteModal(org, site);
    const input = document.querySelector('#delete-confirm-input');
    input.value = site;
    input.dispatchEvent(new window.Event('input'));
    document.querySelector('.delete-site-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));
    await until(() => document.querySelector('.delete-btn').textContent === 'Delete Site'
      && api.calls.length === 1);
    assert.equal(document.querySelector('.delete-btn').disabled, false);
    assert.deepEqual(events, []);
  });
});

// Only built-in content sites are created through H6; other sites go to H5, which has no mock.
describe('site-admin:modals.js add site (H6)', () => {
  const api = createMockAemApi();
  let openAddSiteModal;
  let events;
  let org;
  let site;
  const onRefresh = (e) => events.push(e.detail);

  before(async () => {
    global.localStorage = window.localStorage;
    global.CustomEvent = window.CustomEvent;
    global.CSS = { escape: (s) => String(s) };
    ({ openAddSiteModal } = await import('../../../tools/site-admin/helpers/modals.js'));
  });

  beforeEach(() => {
    n += 1;
    org = `org${n}`;
    site = `site${n}`;
    events = [];
    document.body.innerHTML = '';
    api.install();
    const specFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        return new Response(null, { status: 401, headers: { 'x-api-upgrade-available': 'true' } });
      }
      return specFetch(url, init);
    };
    window.addEventListener('sites-refresh', onRefresh);
  });

  afterEach(() => {
    const { violations } = api;
    window.removeEventListener('sites-refresh', onRefresh);
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
  });

  const until = async (cond) => {
    for (let i = 0; i < 100 && !cond(); i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => { setTimeout(r, 5); });
    }
  };
  const ops = () => api.calls.map((c) => [c.method, c.operationId]);
  const q = (sel) => document.querySelector(sel);
  const typeName = (value) => {
    const input = q('#new-site-name');
    input.value = value;
    input.dispatchEvent(new window.Event('input'));
  };
  const submit = () => q('.add-site-form')
    .dispatchEvent(new window.Event('submit', { cancelable: true, bubbles: true }));

  it('creates a built-in site and refreshes the list', async () => {
    api.respond('createConfigSite', { status: 201, body: {} });
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName(site);
    submit();
    await until(() => events.length === 1);
    assert.deepEqual(ops(), [['PUT', 'createConfigSite']]);
    assert.deepEqual(events, [{ orgValue: org, action: 'add', siteName: site }]);
    assert.equal(api.calls[0].pathParams.site, site);
  });

  it('disables Create until a valid name is entered', async () => {
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    assert.equal(q('.create-btn').disabled, true);
    typeName('Bad_Name');
    assert.equal(q('.create-btn').disabled, true);
    assert.equal(q('.field-error').getAttribute('aria-hidden'), 'false');
    typeName('good-name');
    assert.equal(q('.create-btn').disabled, false);
    assert.equal(q('.field-error').getAttribute('aria-hidden'), 'true');
    assert.deepEqual(api.calls, []);
  });

  it('rejects a name that exceeds the domain label limit', async () => {
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName('a'.repeat(64));
    assert.equal(q('.create-btn').disabled, true);
    assert.match(q('.field-error').textContent, /exceeds the domain label limit/);
  });

  it('warns when the name leaves little room for branch names', async () => {
    await openAddSiteModal('o', 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName('a'.repeat(50));
    assert.equal(q('.field-warning').getAttribute('aria-hidden'), 'false');
    assert.match(q('.field-warning').textContent, /characters for branch names/);
    assert.equal(q('.create-btn').disabled, false);
  });

  it('shows the label preview for the typed name', async () => {
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName(site);
    assert.equal(q('.label-domain').textContent, `main--${site}--${org}`);
  });

  it('refuses a name that already exists on the page', async () => {
    document.body.insertAdjacentHTML('beforeend', `<div class="site-card" data-site="${site}"></div>`);
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName(site);
    submit();
    await until(() => q('.field-error').getAttribute('aria-hidden') === 'false');
    assert.match(q('.field-error').textContent, /already exists/);
    assert.deepEqual(api.calls, []);
    assert.deepEqual(events, []);
  });

  it('refuses a name ending in a hyphen', async () => {
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName(`${site}-`);
    submit();
    await until(() => q('.field-error').getAttribute('aria-hidden') === 'false');
    assert.match(q('.field-error').textContent, /cannot end with a hyphen/);
    assert.deepEqual(api.calls, []);
  });

  it('keeps the form open and re-enables Create when creation fails', async () => {
    api.respond('createConfigSite', { status: 403, body: {} });
    await openAddSiteModal(org, 'https://github.com/a/b', '', null, null, 'sourcebus');
    typeName(site);
    submit();
    await until(() => api.calls.length === 1 && q('.create-btn').textContent === 'Create Site');
    assert.equal(q('.create-btn').disabled, false);
    assert.deepEqual(events, []);
  });

  it('writes code.json and shows the secret step for byogit', async () => {
    api.respond('createConfigSite', { status: 201, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await openAddSiteModal(org, '', '', null, { owner: 'prog', repo: 'repo1' }, 'sourcebus');
    typeName(site);
    submit();
    await until(() => q('.byogit-secret-step').getAttribute('aria-hidden') === null);
    assert.deepEqual(ops(), [['PUT', 'createConfigSite'], ['POST', 'updateConfigSiteSub']]);
    assert.equal(api.calls[1].pathParams.path, 'code.json');
    assert.equal(api.calls[1].body.owner, 'prog');
    assert.equal(api.calls[1].body.source.type, 'byogit');
    assert.equal(q('.byogit-secret-step .site-name').textContent, site);
    assert.equal(q('.add-site-form').getAttribute('aria-hidden'), 'true');
  });

  it('saves the cm-byog secret after a byogit create', async () => {
    api.respond('createConfigSite', { status: 201, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: { id: 'cm-byog', value: 'shh' } });
    await openAddSiteModal(org, '', '', null, { owner: 'prog', repo: 'repo1' }, 'sourcebus');
    typeName(site);
    submit();
    await until(() => q('.byogit-secret-step').getAttribute('aria-hidden') === null);
    q('#byogit-secret-value').value = 'shh';
    q('.save-secret-btn').click();
    await until(() => api.calls.length === 3);
    assert.deepEqual(ops()[2], ['POST', 'updateConfigSiteSub']);
    assert.equal(api.calls[2].pathParams.path, 'secrets/cm-byog.json');
    assert.deepEqual(api.calls[2].body, { value: 'shh' });
    await until(() => q('.save-secret-btn').textContent === 'Saved!');
    assert.equal(q('.save-secret-btn').textContent, 'Saved!');
  });

  it('does not call the API when the secret is empty', async () => {
    api.respond('createConfigSite', { status: 201, body: {} });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await openAddSiteModal(org, '', '', null, { owner: 'prog', repo: 'repo1' }, 'sourcebus');
    typeName(site);
    submit();
    await until(() => q('.byogit-secret-step').getAttribute('aria-hidden') === null);
    q('.save-secret-btn').click();
    await new Promise((r) => { setTimeout(r, 30); });
    assert.equal(api.calls.length, 2);
  });
});
