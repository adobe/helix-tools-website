/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let loginCalls = [];

mock.module('../../../blocks/profile/profile.js', {
  namedExports: {
    ensureLogin: async (org, site) => {
      loginCalls.push([org, site]);
      return true;
    },
  },
});
mock.module('../../../utils/config/config.js', {
  namedExports: { updateConfig: () => {}, initConfigField: async () => {} },
});
mock.module('../../../scripts/scripts.js', {
  namedExports: { registerToolReady: () => {} },
});
mock.module('../../../blocks/console/console.js', {
  namedExports: { logResponse: () => {} },
});
mock.module('../../../utils/card-ui/card-ui.js', {
  namedExports: { loadIcon: async () => {}, icon: () => '', showToast: () => {} },
});

const waitFor = async (predicate, timeoutMs = 3000) => {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the tool');
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
};

const ORG_USERS = { users: [{ email: 'a@example.com', roles: ['author'], id: 'u1' }] };
const SITE_ACCESS = { admin: { role: { author: ['a@example.com'] } } };

describe('user-admin:user-admin.js', () => {
  const api = createMockAemApi();
  let probes;
  let probeStatus;

  before(async () => {
    document.body.innerHTML = `
      <form id="admin-form">
        <input id="org" /><input id="site" />
      </form>
      <div id="users-container"></div>
      <div class="console"></div>`;
    global.localStorage = window.localStorage;
    global.Event = window.Event;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    window.HTMLDialogElement.prototype.close = function close() { this.open = false; };
    await import('../../../tools/user-admin/user-admin.js');
  });

  beforeEach(() => {
    api.install();
    probes = [];
    probeStatus = 200;
    loginCalls = [];
    const specFetch = global.fetch;
    // Backend detection hits the legacy host, which the spec-routed fake does not serve.
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        probes.push(String(url));
        return new Response(null, {
          status: probeStatus,
          headers: { 'x-api-upgrade-available': 'true' },
        });
      }
      return specFetch(url, init);
    };
    window.localStorage.removeItem('use-h6-api');
    document.getElementById('org').value = 'myorg';
    document.getElementById('site').value = '';
    document.getElementById('users-container').innerHTML = '';
    // Site loads also read inherited access; tests override these as needed.
    api.respond('getConfigSite', { status: 200, body: {} });
    api.respond('getConfigOrg', { status: 200, body: { users: [] } });
    api.respond('getSourceDocument', { status: 404 });
    api.respond('createSourceDocument', { status: 201 });
  });

  afterEach(() => {
    const { violations } = api;
    api.uninstall();
    api.reset();
    delete global.prompt;
    document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
    assert.deepEqual(violations, []);
  });

  const submit = () => document.getElementById('admin-form')
    .dispatchEvent(new window.Event('submit', { cancelable: true }));
  const settled = () => !document.querySelector('#users-container .loading')
    && !document.querySelector('#users-container .team-sync[aria-busy="true"]')
    && document.querySelector('#users-container .user-card, #users-container .error');
  const load = async () => {
    submit();
    await waitFor(settled);
  };
  const cards = () => [...document.querySelectorAll('.user-card:not(.read-only)')].map((c) => c.dataset.email);
  const writes = () => api.calls
    .filter(({ method }) => method !== 'GET')
    .map(({ method, pathname, body }) => [method, pathname, body]);
  const finishReload = async (dialog, button) => {
    await waitFor(() => !dialog.isConnected || !button.disabled);
    await waitFor(settled);
  };
  const saveModal = async () => {
    const dialog = document.querySelector('dialog');
    const button = dialog.querySelector('.save-btn');
    const count = api.calls.length;
    document.getElementById('user-admin-modal-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    await waitFor(() => api.calls.length > count);
    await finishReload(dialog, button);
  };
  const deleteUser = async () => {
    const dialog = document.querySelector('dialog');
    const button = dialog.querySelector('.delete-btn');
    const count = api.calls.length;
    button.click();
    await waitFor(() => api.calls.length > count);
    await finishReload(dialog, button);
  };
  const pick = (role) => document.querySelector(`dialog .roles-field input[value="${role}"]`).click();

  it('loads org users from the H6 org config without detecting a backend', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();

    assert.deepEqual(cards(), ['a@example.com']);
    assert.equal(document.querySelector('.card-count').textContent, '1 org user');
    assert.deepEqual(api.calls.map(({ method, url }) => [method, url]), [
      ['GET', 'https://api.aem.live/myorg/config.json'],
    ]);
    assert.deepEqual(probes, []);
    assert.deepEqual(loginCalls, [['myorg', undefined]]);
  });

  it('adds an org user at the org users path', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    api.respond('updateConfigOrgSub', { status: 200, body: {} });
    await load();

    document.querySelector('.add-user-btn').click();
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    await saveModal();

    assert.deepEqual(writes(), [
      ['POST', '/myorg/config/users.json', { email: 'new@example.com', roles: ['author'] }],
    ]);
  });

  it('adds several org users with one create request each, none carrying an id', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    api.respond('updateConfigOrgSub', { status: 200, body: {} });
    await load();

    document.querySelector('.add-user-btn').click();
    document.querySelector('dialog .user-row-email').value = 'one@example.com';
    pick('author');
    document.querySelector('dialog .add-another-btn').click();
    document.querySelectorAll('dialog .user-row-email')[1].value = 'two@example.com';
    await saveModal();
    await waitFor(() => writes().length === 2);

    assert.deepEqual(writes(), [
      ['POST', '/myorg/config/users.json', { email: 'one@example.com', roles: ['author'] }],
      ['POST', '/myorg/config/users.json', { email: 'two@example.com', roles: ['author'] }],
    ]);
  });

  it('stops adding org users at the first rejected create and reports how many were added', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    api.respond('updateConfigOrgSub', [{ status: 200, body: {} }, { status: 400 }]);
    await load();

    document.querySelector('.add-user-btn').click();
    document.querySelector('dialog .user-row-email').value = 'one@example.com';
    pick('author');
    document.querySelector('dialog .add-another-btn').click();
    document.querySelectorAll('dialog .user-row-email')[1].value = 'two@example.com';
    document.querySelector('dialog .add-another-btn').click();
    document.querySelectorAll('dialog .user-row-email')[2].value = 'three@example.com';
    await saveModal();
    await waitFor(() => document.querySelector('dialog .modal-error'));

    assert.equal(writes().length, 2);
    assert.match(document.querySelector('dialog .modal-error').textContent, /1 user\(s\) added, 2 failed/);
  });

  it('updates and deletes an org user by id', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    api.respond('updateConfigOrgSub', { status: 200, body: {} });
    api.respond('deleteConfigOrgSub', { status: 204 });
    await load();

    document.querySelector('.user-card .edit-btn').click();
    pick('publish');
    await saveModal();

    document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
    document.querySelector('.user-card .edit-btn').click();
    global.prompt = () => 'a@example.com';
    await deleteUser();

    assert.deepEqual(writes(), [
      ['POST', '/myorg/config/users/u1.json', { email: 'a@example.com', roles: ['publish'], id: 'u1' }],
      ['DELETE', '/myorg/config/users/u1.json', undefined],
    ]);
  });

  it('keeps writing to the loaded org after the form inputs change', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigOrgSub', { status: 200, body: {} });
    await load();

    document.getElementById('org').value = 'otherorg';
    document.getElementById('site').value = 'othersite';
    document.querySelector('.user-card .edit-btn').click();
    pick('publish');
    await saveModal();

    assert.deepEqual(writes().map(([method, pathname]) => [method, pathname]), [
      ['POST', '/myorg/config/users/u1.json'],
    ]);
  });

  it('detects the backend for a site and reads that site access config', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    await load();

    assert.deepEqual(probes, ['https://admin.hlx.page/sidekick/myorg/mysite/main/config.json']);
    assert.deepEqual(cards(), ['a@example.com']);
    assert.equal(api.calls[0].pathname, '/myorg/sites/mysite/config/access.json');
    assert.equal(api.calls[1].pathname, '/myorg/sites/mysite/config/content.json');
    assert.deepEqual(loginCalls, [['myorg', 'mysite'], ['myorg', 'mysite']]);
  });

  [
    [{ type: 'sourcebus' }, true],
    [{ type: 'markup', url: 'https://api.aem.live/myorg/sites/mysite/source' }, true],
    [{ type: 'markup', url: 'https://content.da.live/myorg/mysite/' }, false],
    [undefined, false],
  ].forEach(([source, expected]) => {
    it(`uses loaded source ${JSON.stringify(source)} for all Add Users rows`, async () => {
      document.getElementById('site').value = 'mysite';
      api.respond('getConfigSiteSub', ({ pathname }) => ({
        status: 200,
        body: pathname.endsWith('/content.json') ? { source } : SITE_ACCESS,
      }));
      document.getElementById('users-container').innerHTML = '';
      await load();
      document.getElementById('site').value = 'not-the-loaded-site';
      document.querySelector('.add-user-btn').click();
      document.querySelector('dialog .add-another-btn').click();
      document.querySelectorAll('dialog .user-row-email').forEach((input) => {
        assert.equal(input.placeholder.includes('IMS_ORG_ID'), expected);
        assert.equal(input.getAttribute('aria-label').includes('IMS group'), expected);
      });
    });
  });

  it('retains IMS-group guidance for organization-only administration', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    document.querySelector('.add-user-btn').click();
    const input = document.querySelector('dialog .user-row-email');
    assert.equal(input.placeholder, 'name@example.com or IMS_ORG_ID/group');
    assert.equal(input.getAttribute('aria-label'), 'Email or IMS group');
  });

  it('reports a content-source read failure instead of guessing support', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', ({ pathname }) => (pathname.endsWith('/content.json')
      ? { status: 403 }
      : { status: 200, body: SITE_ACCESS }));
    await load();
    assert.equal(document.querySelector('.error').textContent, 'Failed to load content source');
    assert.equal(document.querySelector('.add-user-btn'), null);
  });

  it('adds a site user by rewriting access.json', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();

    document.querySelector('.add-user-btn').click();
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    await saveModal();

    const [[method, pathname, body]] = writes();
    assert.equal(method, 'POST');
    assert.equal(pathname, '/myorg/sites/mysite/config/access.json');
    assert.deepEqual(body.admin.role.author, ['a@example.com', 'new@example.com']);
  });

  it('updates a site user role through access.json', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();

    document.querySelector('.user-card .edit-btn').click();
    pick('publish');
    await saveModal();

    const [[method, pathname, body]] = writes();
    assert.equal(method, 'POST');
    assert.equal(pathname, '/myorg/sites/mysite/config/access.json');
    assert.deepEqual(body.admin.role, { publish: ['a@example.com'] });
  });

  it('deletes a site user by removing them from access.json', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();

    document.querySelector('.user-card .edit-btn').click();
    global.prompt = () => 'a@example.com';
    await deleteUser();

    const [[method, pathname, body]] = writes();
    assert.equal(method, 'POST');
    assert.equal(pathname, '/myorg/sites/mysite/config/access.json');
    assert.deepEqual(body.admin.role, {});
  });

  it('keeps writing to the loaded site after the form inputs change', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();

    document.getElementById('org').value = 'otherorg';
    document.getElementById('site').value = 'othersite';
    document.querySelector('.user-card .edit-btn').click();
    pick('publish');
    await saveModal();

    assert.deepEqual(writes().map(([method, pathname]) => [method, pathname]), [
      ['POST', '/myorg/sites/mysite/config/access.json'],
    ]);
  });

  it('shows org and profile roles read-only and keeps them out of site writes', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('getConfigSite', {
      status: 200,
      body: {
        extends: { profile: 'shared' },
        access: { admin: { role: { author: ['a@example.com', 'p@example.com'] } } },
      },
    });
    api.respond('getConfigOrg', { status: 200, body: { users: [{ id: 'o1', email: 'o@example.com', roles: ['admin'] }] } });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();

    const groups = [...document.querySelectorAll('.inherited-group')].map((group) => [
      group.querySelector('h3').textContent,
      [...group.querySelectorAll('.user-card.read-only')].map((c) => c.dataset.email),
    ]);
    assert.deepEqual(groups, [
      ['Organization: myorg', ['o@example.com']],
      ['Profile: shared', ['p@example.com']],
    ]);
    assert.equal(document.querySelector('.inherited-group h3 a').getAttribute('href'), '?org=myorg&site=');
    assert.equal(document.querySelector('.card-count').textContent, '1 site user');
    assert.deepEqual(
      [...document.querySelectorAll('.inherited-count')].map((n) => n.textContent),
      ['1 org user', '1 profile user'],
    );
    assert.equal(document.querySelector('.read-only .edit-btn'), null);
    assert.equal(api.calls.find((c) => c.operationId === 'getConfigSite').query.aggregated, 'true');
    assert.deepEqual(loginCalls, [['myorg', 'mysite'], ['myorg', 'mysite']]);

    document.querySelector('.user-card:not(.read-only) .edit-btn').click();
    pick('publish');
    await saveModal();
    assert.deepEqual(writes()[0][2].admin.role, { publish: ['a@example.com'] });
  });

  describe('mentions team sheet', () => {
    const TEAM_PATH = '/myorg/sites/mysite/source/.da/team.json';
    let siteAccess;
    const sourcebusSite = () => {
      document.getElementById('site').value = 'mysite';
      siteAccess = SITE_ACCESS;
      api.respond('getConfigSiteSub', ({ pathname }) => ({
        status: 200,
        body: pathname.endsWith('/content.json') ? { source: { type: 'sourcebus' } } : siteAccess,
      }));
      api.respond('getConfigOrg', { status: 200, body: { users: [{ id: 'o1', email: 'o@example.com', roles: ['admin'] }] } });
    };
    const teamWrites = () => writes().filter(([, pathname]) => pathname === TEAM_PATH);
    const teamStatus = () => document.querySelector('.team-sync [role="status"]').textContent;
    const sheet = (rows) => ({
      total: rows.length, limit: rows.length, offset: 0, data: rows, ':sheetname': 'data', ':type': 'sheet',
    });

    it('creates the sheet from site and org users when it is missing', async () => {
      sourcebusSite();
      await load();

      assert.deepEqual(teamWrites(), [['POST', TEAM_PATH, sheet([
        { entry: 'a@example.com' },
        { entry: 'o@example.com' },
      ])]]);
      assert.equal(teamStatus(), 'Everyone with access to this site can be mentioned.');
    });

    it('reports drift on load and syncs only when asked, dropping hand-added rows', async () => {
      sourcebusSite();
      api.respond('getSourceDocument', {
        status: 200,
        body: sheet([
          { entry: 'a@example.com' },
          { entry: 'gone@example.com' },
          { entry: 'm@example.com', source: 'manual' },
        ]),
      });
      await load();

      assert.deepEqual(teamWrites(), []);
      const status = document.querySelector('.team-sync [role="status"]');
      assert.deepEqual([...status.children].map((node) => [node.tagName, node.textContent]), [
        ['P', "1 with access can't be mentioned yet:"],
        ['UL', 'o@example.com'],
        ['P', '2 without access can still be mentioned:'],
        ['UL', 'gone@example.comm@example.com'],
      ]);

      const button = document.querySelector('.team-sync button');
      button.click();
      await waitFor(() => teamWrites().length === 1 && button.hidden);
      assert.equal(status.querySelector('ul'), null);
      assert.deepEqual(teamWrites()[0][2].data, [
        { entry: 'a@example.com' },
        { entry: 'o@example.com' },
      ]);
    });

    it('syncs after a site access change', async () => {
      sourcebusSite();
      api.respond('getSourceDocument', {
        status: 200,
        body: sheet([
          { entry: 'a@example.com' },
          { entry: 'o@example.com' },
        ]),
      });
      api.respond('updateConfigSiteSub', ({ body }) => {
        siteAccess = body;
        return { status: 200, body: {} };
      });
      await load();
      assert.deepEqual(teamWrites(), []);

      document.querySelector('.add-user-btn').click();
      document.querySelector('dialog .user-row-email').value = 'new@example.com';
      pick('author');
      await saveModal();

      assert.deepEqual(teamWrites().map(([, , body]) => body.data.map((row) => row.entry)), [
        ['a@example.com', 'new@example.com', 'o@example.com'],
      ]);
    });

    it('does not touch the sheet when org users cannot be read', async () => {
      sourcebusSite();
      api.respond('getConfigOrg', { status: 403 });
      await load();

      assert.equal(api.calls.some(({ pathname }) => pathname === TEAM_PATH), false);
      assert.match(teamStatus(), /could not be read/);
    });

    it('is not shown for sites without a source bus', async () => {
      document.getElementById('site').value = 'mysite';
      api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
      await load();
      assert.equal(document.querySelector('.team-sync'), null);
    });
  });

  it('omits inherited access the user cannot read', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('getConfigSite', { status: 403 });
    api.respond('getConfigOrg', { status: 403 });
    await load();

    assert.deepEqual(cards(), ['a@example.com']);
    assert.ok(document.querySelector('.add-user-btn'));
    assert.equal(document.querySelector('.inherited-access'), null);
  });

  it('omits an inherited group without grants', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('getConfigSite', { status: 200, body: { access: SITE_ACCESS } });
    api.respond('getConfigOrg', { status: 200, body: { users: [{ id: 'o1', email: 'o@example.com', roles: ['admin'] }] } });
    await load();

    assert.deepEqual(
      [...document.querySelectorAll('.inherited-group h3')].map((h) => h.textContent),
      ['Organization: myorg'],
    );
  });

  it('logs org factory failures without making admin calls', async (t) => {
    const errorLog = t.mock.method(console, 'error', () => {});
    document.getElementById('org').value = '';
    await load();

    assert.equal(document.querySelector('.error').textContent, 'Failed to load users');
    assert.deepEqual(api.calls, []);
    // Node warnings also use console.error; inspect diagnostics carrying an actual error.
    const errors = errorLog.mock.calls
      .map(({ arguments: args }) => args)
      .filter(([, error]) => error instanceof Error);
    assert.deepEqual(errors, [
      [
        'Failed to create org admin client:',
        new TypeError('Admin client org must be a non-empty string'),
      ],
    ]);
  });

  it('logs backend detection failures without making admin calls', async (t) => {
    const errorLog = t.mock.method(console, 'error', () => {});
    document.getElementById('site').value = 'detect-fails';
    probeStatus = 404;
    await load();

    assert.equal(document.querySelector('.error').textContent, 'Failed to load users');
    assert.deepEqual(api.calls, []);
    const errors = errorLog.mock.calls
      .map(({ arguments: args }) => args)
      .filter(([, error]) => error instanceof Error);
    assert.deepEqual(errors, [
      [
        'Failed to create site admin client:',
        new Error('Admin backend detection failed for myorg/detect-fails/main: HTTP 404'),
      ],
    ]);
  });
});
