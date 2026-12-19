/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let loginCalls = [];
let legacyConfig = null;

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

const userAdminApi = await import('../../../tools/user-admin/api.js');
mock.module('../../../tools/user-admin/api.js', {
  namedExports: {
    ...userAdminApi,
    readSiteAccess: (...args) => (legacyConfig
      ? Promise.resolve(legacyConfig.access) : userAdminApi.readSiteAccess(...args)),
    readSiteContent: (...args) => (legacyConfig
      ? Promise.resolve({ source: { type: 'sourcebus' } }) : userAdminApi.readSiteContent(...args)),
    readSiteAggregated: (...args) => (legacyConfig
      ? Promise.resolve(legacyConfig.aggregated) : userAdminApi.readSiteAggregated(...args)),
  },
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
const SITE_ACL = {
  admin: {
    ...SITE_ACCESS.admin,
    acl: { japan: { paths: ['/jp/**'], role: { publish: ['bob@example.com'] } } },
  },
};

describe('user-admin:user-admin.js', () => {
  const api = createMockAemApi();
  let probes;
  let probeStatus;

  before(async () => {
    document.body.innerHTML = `
      <form id="admin-form">
        <input id="org" /><input id="site" />
        <div class="button-wrapper card-ui">
          <button type="submit" id="fetch">Fetch Access</button>
        </div>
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
    legacyConfig = null;
    const specFetch = global.fetch;
    // Backend detection hits the legacy host, which the spec-routed fake does not serve.
    global.fetch = async (url, init) => {
      if (String(url).startsWith('https://admin.hlx.page/sidekick/')) {
        probes.push(String(url));
        return new Response(null, {
          status: probeStatus,
          headers: { 'x-api-upgrade-available': legacyConfig ? 'false' : 'true' },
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
    api.respond('getConfigProfileSub', { status: 200, body: {} });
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
    && document.querySelector('#users-container .user-card, #users-container .path-acls, #users-container .error');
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

  it('keeps search and view controls beside Fetch Access across reloads', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    await load();
    const toolbar = document.getElementById('fetch').parentElement;
    const search = toolbar.querySelector('.search-input');
    assert.equal(search.placeholder, 'Search...');
    assert.equal(document.querySelectorAll('.card-actions').length, 1);
    assert.equal(document.querySelector('#users-container .card-actions'), null);
    search.value = 'missing';
    search.dispatchEvent(new window.Event('input'));
    assert.equal(document.querySelector('.user-card').getAttribute('aria-hidden'), 'true');
    search.value = 'a@example.com';
    search.dispatchEvent(new window.Event('input'));
    assert.equal(document.querySelector('.user-card').getAttribute('aria-hidden'), null);
    toolbar.querySelector('[data-view="list"]').click();
    assert.ok(document.querySelector('.card-grid').classList.contains('list-view'));
    toolbar.querySelector('[data-view="grid"]').click();
    assert.ok(!document.querySelector('.card-grid').classList.contains('list-view'));
    assert.ok(!toolbar.querySelector('[data-view="list"]').classList.contains('active'));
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

  it('omits path rules on H5 while retaining site and inherited users', async () => {
    document.getElementById('org').value = 'legacy-org';
    document.getElementById('site').value = 'legacy-site';
    legacyConfig = {
      access: SITE_ACL,
      aggregated: {
        extends: { profile: 'shared' },
        access: {
          admin: {
            role: { author: ['a@example.com', 'profile@example.com'] },
            acl: SITE_ACL.admin.acl,
          },
        },
      },
    };
    await load();
    assert.deepEqual(probes, ['https://admin.hlx.page/sidekick/legacy-org/legacy-site/main/config.json']);
    assert.deepEqual(cards(), ['a@example.com']);
    assert.equal(document.querySelector('.user-card.read-only').dataset.email, 'profile@example.com');
    assert.equal(document.querySelector('.path-acls'), null);
    assert.equal(document.querySelector('.acl-entry'), null);
    assert.ok(!api.calls.some((call) => call.operationId === 'getConfigProfileSub'));
    legacyConfig = null;
    document.getElementById('org').value = 'myorg';
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    assert.ok(document.querySelector('.path-acls .acl-entry'));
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
      assert.ok(document.querySelector('.path-acls'));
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

  it('offers ACL editing only for site access, not organization users', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    assert.equal(document.querySelector('.path-acls'), null);
    assert.ok(document.querySelector('.add-user-btn').previousElementSibling.classList.contains('card-grid'));
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    await load();
    assert.doesNotMatch(document.querySelector('.path-acls').textContent, /No site rules/);
    assert.equal(document.querySelector('.acl-list').childElementCount, 0);
    assert.equal(document.querySelector('.rule-count'), null);
    assert.ok(document.querySelector('.add-acl-btn').previousElementSibling.classList.contains('acl-list'));
  });

  it('omits the site user and rule counts when both lists are empty', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: {} });
    await load();
    assert.equal(document.querySelector('.card-count'), null);
    assert.ok(document.querySelector('.add-user-btn'));
    assert.ok(document.querySelector('.add-acl-btn'));
  });

  it('creates a named ACL with multiple paths and wildcard users, preserving base roles', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.add-acl-btn').click();
    const examples = document.querySelector('#acl-paths-hint details');
    assert.equal(document.getElementById('acl-name').value, 'rule-1');
    assert.equal(document.activeElement, document.getElementById('acl-paths'));
    assert.ok(!examples.open);
    assert.equal(examples.querySelector('summary').textContent, 'Show examples');
    examples.open = true;
    examples.dispatchEvent(new window.Event('toggle'));
    assert.equal(examples.querySelector('summary').textContent, 'Hide examples');
    examples.open = false;
    examples.dispatchEvent(new window.Event('toggle'));
    assert.equal(examples.querySelector('summary').textContent, 'Show examples');
    document.getElementById('acl-name').value = 'japan';
    document.getElementById('acl-paths').value = ' /jp/** \n/foo/jp/**';
    document.querySelector('dialog .user-row-email').value = '*';
    pick('author');
    document.querySelector('dialog .add-another-btn').click();
    document.querySelectorAll('dialog .user-row-email')[1].value = '*@example.com';
    document.querySelectorAll('dialog .roles-field')[1].querySelector('input[value="publish"]').click();
    await saveModal();
    assert.deepEqual(writes(), [[
      'POST',
      '/myorg/sites/mysite/config/access.json',
      {
        admin: {
          ...SITE_ACCESS.admin,
          acl: {
            japan: {
              paths: ['/jp/**', '/foo/jp/**'],
              role: { author: ['*'], publish: ['*@example.com'] },
            },
          },
        },
      },
    ]]);
  });

  it('offers the same role choices and labels for site users and path rules', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    await load();
    const choices = () => [...document.querySelectorAll('dialog .role-pill')].map((pill) => ({
      role: pill.querySelector('input').value,
      label: pill.querySelector('span').textContent,
      description: pill.title,
    }));
    document.querySelector('.add-user-btn').click();
    const userChoices = choices();
    document.querySelector('dialog').remove();
    document.querySelector('.add-acl-btn').click();
    assert.deepEqual(choices(), userChoices);
  });

  it('keeps newly saved rules below existing rules after reloading access', async () => {
    document.getElementById('site').value = 'mysite';
    let access = {
      admin: {
        ...SITE_ACCESS.admin,
        acl: {
          zulu: SITE_ACL.admin.acl.japan,
          bravo: SITE_ACL.admin.acl.japan,
        },
      },
    };
    api.respond('getConfigSiteSub', { status: 200, body: access });
    api.respond('updateConfigSiteSub', ({ body }) => {
      access = body;
      api.respond('getConfigSiteSub', { status: 200, body: access });
      return { status: 200, body: {} };
    });
    await load();
    document.querySelector('.add-acl-btn').click();
    assert.equal(document.getElementById('acl-name').value, 'rule-3');
    document.getElementById('acl-name').value = 'alpha';
    document.getElementById('acl-paths').value = '/new/**';
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    await saveModal();
    assert.deepEqual(Object.keys(writes()[0][2].admin.acl), ['zulu', 'bravo', 'alpha']);
    assert.deepEqual(
      [...document.querySelectorAll('.path-acls .acl-entry h3')].map((heading) => heading.textContent),
      ['zulu', 'bravo', 'alpha'],
    );
  });

  it('closes user and rule dialogs on Cancel without refetching access or writing', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    const calls = api.calls.length;
    await ['.add-user-btn', '.add-acl-btn', '.edit-acl-btn'].reduce(async (previous, selector) => {
      await previous;
      document.querySelector(selector).click();
      const dialog = document.querySelector('dialog');
      dialog.querySelector('.cancel-btn').click();
      await waitFor(() => !dialog.isConnected);
      assert.equal(api.calls.length, calls);
      assert.deepEqual(writes(), []);
    }, Promise.resolve());
  });

  it('keeps path rules in the shared grid/list view and opens one editor per edit click', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    window.localStorage.setItem('user-admin-view', 'list');
    try {
      await load();
      const grid = document.querySelector('.acl-list.card-grid');
      assert.ok(grid.classList.contains('list-view'));
      document.querySelector('.view-btn[data-view="grid"]').click();
      assert.equal(grid.classList.contains('list-view'), false);
      document.querySelector('.view-btn[data-view="list"]').click();
      assert.ok(grid.classList.contains('list-view'));
      document.querySelector('.edit-acl-btn').click();
      assert.equal(document.querySelectorAll('dialog').length, 1);
      assert.equal(document.getElementById('acl-name').value, 'japan');
    } finally {
      window.localStorage.removeItem('user-admin-view');
    }
  });

  it('loads ACL-only users separately and edits and renames their ACL without global grants', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', {
      status: 200, body: { admin: { acl: SITE_ACL.admin.acl } },
    });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    assert.deepEqual(cards(), []);
    assert.match(document.querySelector('.acl-entry').textContent, /bob@example.com publish/);
    assert.equal(document.querySelector('.rule-count').textContent, '1 site rule');
    document.querySelector('.edit-acl-btn').click();
    assert.equal(document.getElementById('acl-name').value, 'japan');
    assert.equal(document.getElementById('acl-paths').value, '/jp/**');
    assert.equal(document.activeElement, document.getElementById('acl-name'));
    document.getElementById('acl-name').value = 'regional';
    document.getElementById('acl-paths').value = '/jp/**\n/kr/**';
    pick('author');
    await saveModal();
    assert.deepEqual(writes()[0][2], {
      admin: {
        acl: {
          regional: {
            paths: ['/jp/**', '/kr/**'],
            role: { author: ['bob@example.com'] },
          },
        },
      },
    });
  });

  it('deletes only the selected ACL and preserves site-wide roles', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.edit-acl-btn').click();
    global.prompt = () => 'japan';
    await deleteUser();
    assert.deepEqual(writes()[0][2], { admin: { ...SITE_ACCESS.admin, acl: {} } });
  });

  it('preserves ACLs when editing site-wide user roles', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.user-card .edit-btn').click();
    pick('publish');
    await saveModal();
    assert.deepEqual(writes()[0][2].admin, {
      role: { publish: ['a@example.com'] }, acl: SITE_ACL.admin.acl, requireAuth: 'auto',
    });
  });

  it('rejects duplicate names and invalid paths before writing', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    document.querySelector('.add-acl-btn').click();
    document.getElementById('acl-name').value = 'japan';
    document.getElementById('acl-paths').value = '/jp/**';
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    const submitAcl = () => document.getElementById('user-admin-modal-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    submitAcl();
    assert.match(document.querySelector('.modal-error').textContent, /already exists/);
    document.getElementById('acl-name').value = 'korea';
    document.getElementById('acl-paths').value = 'relative/**';
    submitAcl();
    assert.match(document.querySelector('.modal-error').textContent, /path or pattern/);
    assert.deepEqual(writes(), []);
  });

  it('normalizes rule names while typing, preserves the cursor and saves the normalized key', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.edit-acl-btn').click();
    const name = document.getElementById('acl-name');
    name.value = 'Helix Team';
    name.setSelectionRange(6, 6);
    name.dispatchEvent(new window.Event('input'));
    assert.equal(name.value, 'helix-team');
    assert.equal(name.selectionStart, 6);
    assert.equal(document.querySelector('.modal-error'), null);
    await saveModal();
    assert.deepEqual(Object.keys(writes()[0][2].admin.acl), ['helix-team']);
  });

  it('keeps failed ACL edits open for retry without changing other ACLs', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', [{ status: 403 }, { status: 200, body: {} }]);
    await load();
    document.querySelector('.edit-acl-btn').click();
    document.getElementById('acl-name').value = 'regional';
    await saveModal();
    assert.match(document.querySelector('dialog .modal-error').textContent, /Failed to save/);
    assert.equal(document.getElementById('acl-name').value, 'regional');
    assert.equal(document.querySelector('dialog .save-btn').disabled, false);
    await saveModal();
    assert.equal(document.querySelector('dialog'), null);
    assert.deepEqual(writes()[0], writes()[1]);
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

  it('shows profile path rules read-only without confusing same-named site rules or writing them', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('getConfigSite', {
      status: 200,
      body: {
        extends: { profile: 'shared' },
        access: {
          admin: {
            acl: {
              japan: {
                paths: ['/jp/**', '/profile/**'],
                role: { publish: ['bob@example.com', 'profile@example.com'] },
              },
            },
          },
        },
      },
    });
    api.respond('getConfigProfileSub', {
      status: 200,
      body: {
        admin: {
          acl: { japan: { paths: ['/profile/**'], role: { publish: ['profile@example.com'] } } },
        },
      },
    });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    const inherited = document.querySelector('.inherited-access');
    assert.equal(inherited.querySelector('.inherited-rule-count').textContent, '1 profile rule');
    assert.deepEqual(
      [...inherited.querySelectorAll('.inherited-count')].map((count) => count.textContent),
      ['1 profile rule'],
    );
    const card = inherited.querySelector('.acl-entry.read-only');
    assert.equal(card.querySelector('h4').textContent, 'japan');
    assert.equal(card.querySelector('.acl-paths').textContent, '/profile/**');
    assert.match(card.querySelector('.acl-grants').textContent, /profile@example.com publish/);
    assert.doesNotMatch(card.textContent, /bob@example.com/);
    assert.equal(card.querySelector('button'), null);
    card.click();
    assert.equal(document.querySelector('dialog'), null);
    document.querySelector('.view-btn[data-view="list"]').click();
    assert.ok(card.parentElement.classList.contains('list-view'));
    window.localStorage.removeItem('user-admin-view');
    assert.equal(
      api.calls.find((call) => call.operationId === 'getConfigProfileSub').pathname,
      '/myorg/profiles/shared/config/access.json',
    );
    document.querySelector('.user-card:not(.read-only) .edit-btn').click();
    pick('publish');
    await saveModal();
    assert.deepEqual(writes()[0][2].admin.acl, SITE_ACL.admin.acl);
  });

  it('reads the default profile rules and omits them when profile access is unavailable', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('getConfigProfileSub', {
      status: 200,
      body: {
        admin: {
          acl: { default_rule: { paths: ['/shared(/**)?'], role: { author: ['group@example.com'] } } },
        },
      },
    });
    await load();
    assert.equal(document.querySelector('.inherited-group h3').textContent, 'Profile: default');
    assert.ok(api.calls.some((call) => call.pathname === '/myorg/profiles/default/config/access.json'));
    api.respond('getConfigProfileSub', { status: 403 });
    await load();
    assert.equal(document.querySelector('.inherited-access'), null);
    assert.ok(document.querySelector('.add-acl-btn'));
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
