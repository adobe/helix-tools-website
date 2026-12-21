/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let loginCalls = [];
let legacyConfig = null;
let toastCalls = [];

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
  namedExports: {
    loadIcon: async () => {},
    icon: (name) => `<svg data-icon="${name}"></svg>`,
    showToast: (...args) => { toastCalls.push(args); },
  },
});

const userAdminApi = await import('../../../tools/permission-admin/api.js');
mock.module('../../../tools/permission-admin/api.js', {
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

describe('permission-admin:permission-admin.js', () => {
  const api = createMockAemApi();
  let probes;
  let probeStatus;

  before(async () => {
    document.body.innerHTML = `
      <form id="admin-form">
        <input id="org" /><input id="site" />
        <div class="button-wrapper card-ui">
          <button type="submit" id="fetch">Fetch Access</button>
          <button type="button" id="test-permissions" hidden disabled>Test</button>
        </div>
      </form>
      <div id="permissions-container"></div>
      <div class="console"></div>`;
    global.localStorage = window.localStorage;
    global.Event = window.Event;
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    window.HTMLDialogElement.prototype.close = function close() { this.open = false; };
    window.HTMLElement.prototype.hidePopover = function hidePopover() { this.dataset.closed = 'true'; };
    window.ResizeObserver = class {
      observe(element) { this.element = element; }

      disconnect() { this.element = null; }
    };
    await import('../../../tools/permission-admin/permission-admin.js');
  });

  beforeEach(() => {
    api.install();
    probes = [];
    probeStatus = 200;
    loginCalls = [];
    legacyConfig = null;
    toastCalls = [];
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
    document.getElementById('permissions-container').innerHTML = '';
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
  const settled = () => !document.querySelector('#permissions-container .loading')
    && document.querySelector('#permissions-container .add-user-btn, #permissions-container .error');
  const load = async () => {
    submit();
    await waitFor(settled);
  };
  const cards = () => [...document.querySelectorAll('#permissions-container > .permission-table-wrapper tbody:not(.acl-entry) .permission-row:not(.read-only)')].map((c) => c.dataset.email);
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
    document.getElementById('permission-admin-modal-form')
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
  const openPathAdd = () => {
    document.querySelector('.add-user-btn').click();
    const siteWide = document.getElementById('permission-site-wide');
    siteWide.checked = false;
    siteWide.dispatchEvent(new window.Event('change'));
  };

  it('uses group icons for wildcard identities and IMS groups but user icons for emails', async () => {
    document.getElementById('site').value = 'icon-test-site';
    const identities = [
      'person@example.com', '*', '*@example.com', '0123456789abcdef01234567/Editors',
    ];
    api.respond('getConfigSiteSub', {
      status: 200,
      body: { admin: { role: { author: identities } } },
    });
    await load();
    const icons = new Map(
      [...document.querySelectorAll('.permission-row')].map((row) => [
        row.dataset.email, row.querySelector('.user-icon svg').dataset.icon,
      ]),
    );
    assert.deepEqual(identities.map((identity) => icons.get(identity.toLowerCase())), [
      'user', 'group', 'group', 'group',
    ]);
  });

  it('shows an accessible loading animation until permissions finish loading', async () => {
    submit();
    const loading = document.querySelector('#permissions-container .loading');
    assert.equal(loading.getAttribute('role'), 'status');
    assert.equal(loading.getAttribute('aria-label'), 'Loading permissions');
    assert.ok(loading.querySelector('.symbol-loading[aria-hidden="true"]'));
    await waitFor(settled);
    assert.equal(loading.isConnected, false);
  });

  it('loads org users from the H6 org config without detecting a backend', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    assert.equal(document.querySelector('.permission-header h2').textContent, 'Organization permissions');

    assert.deepEqual(cards(), ['a@example.com']);
    assert.equal(document.querySelector('.permission-count').textContent, '1 org-level permission');
    assert.equal(document.querySelector('.permission-scope').textContent, 'org-wide');
    assert.deepEqual(api.calls.map(({ method, url }) => [method, url]), [
      ['GET', 'https://api.aem.live/myorg/config.json'],
    ]);
    assert.deepEqual(probes, []);
    assert.deepEqual(loginCalls, [['myorg', undefined]]);
  });

  it('keeps search beside Fetch Access across reloads without view controls', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    await load();
    const toolbar = document.getElementById('fetch').parentElement;
    const search = toolbar.querySelector('.search-input');
    assert.equal(search.placeholder, 'Search...');
    assert.equal(document.querySelectorAll('.permission-search-controls').length, 1);
    assert.equal(document.querySelector('#permissions-container .permission-search-controls'), null);
    search.value = 'missing';
    search.dispatchEvent(new window.Event('input'));
    assert.equal(document.querySelector('.permission-row').hidden, true);
    search.value = 'a@example.com';
    search.dispatchEvent(new window.Event('input'));
    assert.equal(document.querySelector('.permission-row').hidden, false);
    assert.equal(document.querySelector('.view-toggle'), null);
    assert.equal(document.querySelector('.card-grid'), null);
  });

  it('pluralizes the add dialog only when it has multiple entries', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    document.querySelector('.add-user-btn').click();
    const dialog = document.querySelector('dialog');
    const assertLabels = (title, button) => {
      assert.equal(dialog.querySelector('.modal-title').textContent, title);
      assert.equal(dialog.getAttribute('aria-label'), title);
      assert.equal(dialog.querySelector('.save-btn').textContent, button);
    };
    assertLabels('Add Permission', 'Add Permission');
    dialog.querySelector('.add-another-btn').click();
    assertLabels('Add Permissions', 'Add 2 Permissions');
    dialog.querySelector('.user-row:last-child .user-row-remove').click();
    assertLabels('Add Permission', 'Add Permission');
    dialog.querySelector('.user-row-remove').click();
    assertLabels('Add Permission', 'Add Permission');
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
    assert.match(document.querySelector('dialog .modal-error').textContent, /1 permission\(s\) added, 2 failed/);
  });

  it('updates and deletes an org user by id', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    api.respond('updateConfigOrgSub', { status: 200, body: {} });
    api.respond('deleteConfigOrgSub', { status: 204 });
    await load();

    document.querySelector('.permission-row .edit-btn').click();
    pick('publish');
    await saveModal();

    document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
    document.querySelector('.permission-row .edit-btn').click();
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
    document.querySelector('.permission-row .edit-btn').click();
    pick('publish');
    await saveModal();

    assert.deepEqual(writes().map(([method, pathname]) => [method, pathname]), [
      ['POST', '/myorg/config/users/u1.json'],
    ]);
  });

  it('detects the backend for a site and reads that site access config', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    submit();
    const loading = document.querySelector('[role="status"]');
    assert.equal(loading.getAttribute('aria-label'), 'Loading permissions');
    assert.ok(loading.querySelector('.symbol-loading[aria-hidden="true"]'));
    await waitFor(settled);
    assert.equal(document.querySelector('.permission-header h2').textContent, 'Site permissions');
    assert.equal(document.querySelector('.permission-scope').textContent, 'site-wide');
    assert.ok(document.querySelector('.permission-table-wrapper').classList.contains('table'));

    assert.deepEqual(probes, ['https://admin.hlx.page/sidekick/myorg/mysite/main/config.json']);
    assert.deepEqual(cards(), ['a@example.com']);
    assert.equal(api.calls[0].pathname, '/myorg/sites/mysite/config/access.json');
    assert.equal(api.calls[1].pathname, '/myorg/sites/mysite/config/content.json');
    assert.deepEqual(loginCalls, [['myorg', 'mysite'], ['myorg', 'mysite']]);
    assert.deepEqual(
      [...document.querySelectorAll('.permission-table thead th')].map((cell) => cell.textContent),
      ['User/Group', 'Scope', 'Role', 'Actions'],
    );
  });

  it('deletes a site permission directly and retains it after a failed delete', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', [{ status: 403 }, { status: 200, body: {} }]);
    await load();
    global.prompt = () => 'a@example.com';
    const button = document.querySelector('#permissions-container > .permission-table-wrapper .delete-permission-btn');
    button.click();
    await waitFor(() => toastCalls.length > 0 && !button.disabled);
    assert.equal(document.querySelector('dialog'), null);
    assert.deepEqual(cards(), ['a@example.com']);
    assert.equal(toastCalls[0][1], 'error');
    document.querySelector('.add-user-btn').click();
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    await saveModal();
    assert.deepEqual(writes()[1][2].admin.role.author, ['a@example.com', 'new@example.com']);
    assert.deepEqual(writes()[1][2].admin.acl, SITE_ACL.admin.acl);
  });

  it('deletes a whole rule from its heading, only after confirmation', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    const button = document.querySelector('.acl-entry .rule-title .delete-permission-btn');
    global.prompt = () => null;
    button.click();
    assert.deepEqual(writes(), []);
    global.prompt = () => 'japan';
    button.click();
    await waitFor(() => writes().length === 1);
    await waitFor(() => !button.isConnected);
    await waitFor(settled);
    assert.equal(document.querySelector('dialog'), null);
    assert.deepEqual(writes()[0][2].admin.acl, {});
    assert.deepEqual(writes()[0][2].admin.role, SITE_ACCESS.admin.role);
  });

  it('exposes working Edit and Delete actions in uniquely targeted mobile menus', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    const toggles = [...document.querySelectorAll('.action-toggle')];
    const targets = toggles.map((toggle) => toggle.getAttribute('popovertarget'));
    assert.equal(new Set(targets).size, targets.length);
    targets.forEach((id) => assert.equal(document.getElementById(id).getAttribute('popover'), 'auto'));
    const ruleMenu = document.querySelector('.acl-entry .mobile-actions');
    assert.equal(document.querySelector('.acl-entry .action-toggle').getAttribute('aria-label'), 'Actions for Rule japan');
    ruleMenu.querySelector('.edit-acl-btn').click();
    assert.equal(ruleMenu.dataset.closed, 'true');
    assert.equal(document.getElementById('acl-name').value, 'japan');
    document.querySelector('dialog').remove();
    global.prompt = () => 'japan';
    ruleMenu.querySelector('.delete-permission-btn').click();
    await waitFor(() => !ruleMenu.isConnected);
    await waitFor(settled);
    assert.deepEqual(writes()[0][2].admin.acl, {});
    const userMenu = document.querySelector('#permissions-container > .permission-table-wrapper .mobile-actions');
    userMenu.querySelector('.edit-btn').click();
    assert.match(document.querySelector('dialog').textContent, /a@example.com/);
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
    assert.equal(document.querySelector('.permission-row.read-only').dataset.email, 'profile@example.com');
    assert.equal(document.querySelector('.path-acls'), null);
    assert.equal(document.querySelector('.acl-entry'), null);
    assert.ok(!api.calls.some((call) => call.operationId === 'getConfigProfileSub'));
    document.querySelector('.add-user-btn').click();
    assert.equal(document.querySelector('.site-wide-toggle'), null);
    assert.equal(document.querySelector('.path-fields').hidden, true);
    assert.equal(document.querySelector('dialog .role-pill input[value="view"]'), null);
    document.querySelector('dialog').remove();
    document.getElementById('test-permissions').click();
    assert.equal(document.querySelector('dialog .role-pill input[value="view"]'), null);
    document.querySelector('dialog').remove();
    legacyConfig = null;
    document.getElementById('org').value = 'myorg';
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    assert.ok(document.querySelector('#permissions-container > .permission-table-wrapper .acl-entry'));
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
      document.getElementById('permissions-container').innerHTML = '';
      await load();
      assert.ok(document.querySelector('.add-user-btn'));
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
    assert.equal(document.querySelector('.site-wide-toggle'), null);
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
    const siteWide = document.getElementById('permission-site-wide');
    siteWide.checked = false;
    siteWide.dispatchEvent(new window.Event('change'));
    document.getElementById('acl-name').value = '';
    document.getElementById('acl-paths').value = 'invalid-path';
    siteWide.checked = true;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelector('.path-fields').hidden, true);
    assert.equal(document.querySelector('dialog .user-row-email').value, 'new@example.com');
    await saveModal();

    const [[method, pathname, body]] = writes();
    assert.equal(method, 'POST');
    assert.equal(pathname, '/myorg/sites/mysite/config/access.json');
    assert.deepEqual(body.admin.role.author, ['a@example.com', 'new@example.com']);
    assert.equal(Object.hasOwn(body.admin, 'acl'), false);
  });

  it('offers ACL editing only for site access, not organization users', async () => {
    api.respond('getConfigOrg', { status: 200, body: ORG_USERS });
    await load();
    assert.equal(document.querySelector('.path-acls'), null);
    assert.ok(document.querySelector('.add-user-btn').previousElementSibling.classList.contains('permission-table-wrapper'));
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    await load();
    assert.equal(document.querySelector('.path-acls'), null);
    assert.equal(document.querySelector('.acl-list'), null);
    assert.equal(document.querySelector('.rule-count'), null);
    document.querySelector('.add-user-btn').click();
    assert.equal(document.getElementById('permission-site-wide').checked, true);
    assert.equal(document.querySelector('.path-fields').hidden, true);
    assert.equal(document.getElementById('acl-name').disabled, true);
    assert.equal(document.getElementById('acl-paths').disabled, true);
  });

  it('omits the site user and rule counts when both lists are empty', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: {} });
    await load();
    assert.equal(document.querySelector('.permission-count'), null);
    assert.ok(document.querySelector('.add-user-btn'));
    assert.equal(document.querySelector('.add-acl-btn'), null);
  });

  it('combines site-wide permissions and path rules in one table with one add action', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    const tables = document.querySelectorAll('#permissions-container > .permission-table-wrapper table');
    assert.equal(document.querySelector('.permission-count').textContent, '1 site-wide permission, 1 path-based permission');
    assert.equal(tables.length, 1);
    assert.deepEqual(
      [...tables[0].querySelectorAll('.permission-row')].map((row) => [
        row.dataset.email, row.querySelector('.permission-scope').textContent,
      ]),
      [['a@example.com', 'site-wide'], ['bob@example.com', '/jp/**']],
    );
    assert.equal(document.querySelectorAll('.add-user-btn').length, 1);
    assert.equal(document.querySelector('.add-user-btn').textContent, '+ Add Permission');
    assert.equal(document.querySelector('.add-acl-btn'), null);
    assert.equal(document.querySelector('.path-acls'), null);
  });

  it('retains entered permissions when switching scope and allows site users in path rules', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.add-user-btn').click();
    const email = document.querySelector('dialog .user-row-email');
    email.value = 'a@example.com';
    pick('author');
    document.getElementById('permission-admin-modal-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    assert.match(document.querySelector('.modal-error').textContent, /already exists/);
    assert.deepEqual(writes(), []);
    const siteWide = document.getElementById('permission-site-wide');
    siteWide.checked = false;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelector('.path-fields').hidden, false);
    assert.equal(document.getElementById('acl-name').disabled, false);
    assert.equal(document.getElementById('acl-paths').disabled, false);
    assert.equal(email.value, 'a@example.com');
    assert.equal(document.querySelector('dialog .roles-field input[value="author"]').checked, true);
    assert.equal(document.activeElement, document.getElementById('acl-paths'));
    siteWide.checked = true;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(document.activeElement, email);
    siteWide.checked = false;
    siteWide.dispatchEvent(new window.Event('change'));
    document.getElementById('acl-name').value = 'drafts';
    document.getElementById('acl-paths').value = '/drafts/**';
    await saveModal();
    const access = writes()[0][2];
    assert.deepEqual(access.admin.role, SITE_ACL.admin.role);
    assert.deepEqual(access.admin.acl.japan, SITE_ACL.admin.acl.japan);
    assert.deepEqual(access.admin.acl.drafts, {
      paths: ['/drafts/**'], role: { author: ['a@example.com'] },
    });
  });

  it('creates a named ACL with multiple paths and wildcard users, preserving base roles', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    openPathAdd();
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

  it('adds multiple independent rules in one write and retains them after a failed save', async () => {
    document.getElementById('site').value = 'mysite';
    const access = { admin: { ...SITE_ACL.admin, requireAuth: 'auto' } };
    api.respond('getConfigSiteSub', { status: 200, body: access });
    api.respond('updateConfigSiteSub', [{ status: 403 }, { status: 200, body: {} }]);
    await load();
    openPathAdd();
    const dialog = document.querySelector('dialog');
    const addRule = dialog.querySelector('.add-another-rule-btn');
    assert.equal(addRule.hidden, false);
    document.getElementById('acl-name').value = 'regional';
    document.getElementById('acl-paths').value = '/kr/**';
    dialog.querySelector('.user-row-email').value = 'a@example.com';
    pick('author');
    addRule.click();
    const second = dialog.querySelectorAll('.permission-rule')[1];
    assert.equal(document.activeElement, second.querySelector('.path-fields input'));
    second.querySelector('.path-fields input').value = 'products';
    second.querySelector('.path-fields textarea').value = '/products/**\n/products/about';
    second.querySelector('.user-row-email').value = 'a@example.com';
    second.querySelector('.roles-field input[value="publish"]').click();
    second.querySelector('.add-another-btn').click();
    second.querySelectorAll('.user-row-email')[1].value = '*';
    second.querySelectorAll('.roles-field')[1].querySelector('input[value="author"]').click();
    const ids = [...dialog.querySelectorAll('[id]')].map((element) => element.id);
    assert.equal(new Set(ids).size, ids.length);
    await saveModal();
    assert.equal(dialog.isConnected, true);
    assert.match(dialog.querySelector('.modal-error').textContent, /Failed to save/);
    assert.equal(dialog.querySelectorAll('.permission-rule').length, 2);
    assert.deepEqual(writes()[0][2], {
      admin: {
        ...access.admin,
        acl: {
          ...access.admin.acl,
          regional: { paths: ['/kr/**'], role: { author: ['a@example.com'] } },
          products: {
            paths: ['/products/**', '/products/about'],
            role: { publish: ['a@example.com'], author: ['*'] },
          },
        },
      },
    });
    await saveModal();
    assert.equal(dialog.isConnected, false);
    assert.equal(writes().length, 2);
    assert.deepEqual(writes()[1], writes()[0]);
  });

  it('validates every rule and rejects duplicate pending names without writing', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    openPathAdd();
    document.querySelector('.add-another-rule-btn').click();
    const rules = [...document.querySelectorAll('dialog .permission-rule')];
    rules.forEach((rule) => {
      rule.querySelector('.path-fields input').value = 'regional';
      rule.querySelector('.path-fields textarea').value = '/region/**';
      rule.querySelector('.user-row-email').value = 'a@example.com';
      rule.querySelector('.roles-field input[value="author"]').click();
    });
    const submitRules = () => document.getElementById('permission-admin-modal-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    submitRules();
    assert.match(document.querySelector('.modal-error').textContent, /already exists/);
    rules[1].querySelector('.path-fields input').value = 'other';
    rules[1].querySelector('.path-fields textarea').value = 'relative/path';
    submitRules();
    assert.match(document.querySelector('.modal-error').textContent, /path or pattern/);
    rules[1].querySelector('.path-fields textarea').value = '/other/**';
    rules[1].querySelector('.roles-field input[value="author"]').click();
    submitRules();
    assert.match(document.querySelector('.modal-error').textContent, /Select at least one role/);
    assert.deepEqual(writes(), []);
  });

  it('preserves additional rules on scope changes but excludes them from site-wide saves', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.add-user-btn').click();
    const addRule = document.querySelector('.add-another-rule-btn');
    assert.equal(addRule.hidden, true);
    assert.equal(document.querySelector('.add-rule-separator').hidden, true);
    const siteWide = document.getElementById('permission-site-wide');
    siteWide.checked = false;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelector('.add-rule-separator').hidden, false);
    addRule.click();
    const second = document.querySelectorAll('dialog .permission-rule')[1];
    second.querySelector('.path-fields textarea').value = '/pending/**';
    siteWide.checked = true;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(addRule.hidden, true);
    assert.equal(document.querySelector('.add-rule-separator').hidden, true);
    assert.equal(second.hidden, true);
    assert.equal(document.querySelector('.modal-title').textContent, 'Add Permission');
    siteWide.checked = false;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(second.hidden, false);
    assert.equal(second.querySelector('.path-fields textarea').value, '/pending/**');
    siteWide.checked = true;
    siteWide.dispatchEvent(new window.Event('change'));
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    await saveModal();
    assert.deepEqual(writes()[0][2], {
      admin: {
        role: { author: ['a@example.com', 'new@example.com'] },
        acl: SITE_ACL.admin.acl,
        requireAuth: 'auto',
      },
    });
  });

  it('removes additional rules and does not offer multi-rule editing for existing rules', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    openPathAdd();
    assert.equal(document.querySelector('.permission-rule .remove-rule-btn'), null);
    const addRule = document.querySelector('.add-another-rule-btn');
    assert.equal(addRule.previousElementSibling.className, 'add-rule-separator');
    document.querySelector('.add-another-rule-btn').click();
    const remove = document.querySelector('.permission-rule + .permission-rule .rule-heading .remove-rule-btn');
    assert.equal(remove.getAttribute('aria-label'), 'Remove rule');
    assert.equal(remove.textContent, '\u00D7');
    remove.click();
    assert.equal(document.querySelectorAll('dialog .permission-rule').length, 1);
    document.querySelector('.add-another-rule-btn').click();
    assert.equal(document.querySelectorAll('dialog .permission-rule').length, 2);
    const ids = [...document.querySelectorAll('dialog [id]')].map((element) => element.id);
    assert.equal(new Set(ids).size, ids.length);
    document.querySelector('dialog').remove();
    document.querySelector('.edit-acl-btn').click();
    assert.equal(document.querySelector('.add-another-rule-btn').hidden, true);
    assert.equal(document.querySelectorAll('dialog .permission-rule').length, 1);
  });

  it('marks empty site-wide user fields without marking hidden path fields', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    document.querySelector('.add-user-btn').click();
    document.getElementById('permission-admin-modal-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    const email = document.querySelector('dialog .user-row-email');
    assert.equal(email.getAttribute('aria-invalid'), 'true');
    assert.equal(
      document.querySelector('.modal-error').textContent,
      'Enter a user email or group identifier and select at least one role.',
    );
    assert.equal(document.querySelector('.path-fields [aria-invalid]'), null);
    email.value = 'new@example.com';
    email.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(email.hasAttribute('aria-invalid'), false);
    assert.deepEqual(writes(), []);
  });

  it('marks missing fields across all rules and clears errors when corrected or hidden', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    openPathAdd();
    document.querySelector('.add-another-rule-btn').click();
    const rules = [...document.querySelectorAll('dialog .permission-rule')];
    rules.forEach((rule) => { rule.querySelector('.path-fields input').value = ''; });
    const submitRules = () => document.getElementById('permission-admin-modal-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    submitRules();
    rules.forEach((rule) => {
      ['.path-fields input', '.path-fields textarea', '.user-row-email'].forEach((selector) => {
        assert.equal(rule.querySelector(selector).getAttribute('aria-invalid'), 'true');
      });
    });
    const secondName = rules[1].querySelector('.path-fields input');
    secondName.value = 'regional';
    secondName.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(secondName.hasAttribute('aria-invalid'), false);
    const siteWide = document.getElementById('permission-site-wide');
    siteWide.checked = true;
    siteWide.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelector('dialog [aria-invalid]'), null);
    const dialog = document.querySelector('dialog');
    const email = dialog.querySelector('.user-row-email');
    email.value = 'new@example.com';
    pick('author');
    document.querySelector('dialog .add-another-btn').click();
    submitRules();
    assert.equal(document.querySelector('dialog [aria-invalid]'), null);
    await finishReload(dialog, dialog.querySelector('.save-btn'));
    assert.equal(writes().length, 1);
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
    openPathAdd();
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
    assert.equal(document.querySelector('.permission-count').textContent, '1 site-wide permission, 2 path-based permissions');
    openPathAdd();
    assert.equal(document.getElementById('acl-name').value, 'rule-3');
    document.getElementById('acl-name').value = 'alpha';
    document.getElementById('acl-paths').value = '/new/**';
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    await saveModal();
    assert.deepEqual(Object.keys(writes()[0][2].admin.acl), ['zulu', 'bravo', 'alpha']);
    assert.deepEqual(
      [...document.querySelectorAll('#permissions-container > .permission-table-wrapper .acl-entry .rule-title th')].map((heading) => heading.textContent),
      ['zulu', 'bravo', 'alpha'],
    );
  });

  it('closes user and rule dialogs on Cancel without refetching access or writing', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACL });
    await load();
    const calls = api.calls.length;
    await [
      () => document.querySelector('.add-user-btn').click(),
      openPathAdd,
      () => document.querySelector('.edit-acl-btn').click(),
    ].reduce(async (previous, open) => {
      await previous;
      open();
      const dialog = document.querySelector('dialog');
      dialog.querySelector('.cancel-btn').click();
      await waitFor(() => !dialog.isConnected);
      assert.equal(api.calls.length, calls);
      assert.deepEqual(writes(), []);
    }, Promise.resolve());
  });

  it('groups path grants by rule with table columns and opens one editor per edit click', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', {
      status: 200,
      body: {
        admin: {
          acl: {
            japan: {
              paths: ['/jp/**', '/jp/about'],
              role: { publish: ['bob@example.com'], author: ['jane@example.com'] },
            },
          },
        },
      },
    });
    await load();
    assert.deepEqual(
      [...document.querySelectorAll('#permissions-container > .permission-table-wrapper thead th')].map((cell) => cell.textContent),
      ['User/Group', 'Scope', 'Role', 'Actions'],
    );
    const group = document.querySelector('.acl-entry');
    assert.equal(group.querySelector('.rule-title th').textContent, 'japan');
    assert.equal(group.querySelector('.rule-title th').colSpan, 3);
    assert.equal(group.querySelectorAll('.rule-title .desktop-actions .edit-btn').length, 1);
    assert.equal(group.querySelectorAll('.rule-title .desktop-actions .delete-permission-btn').length, 1);
    assert.equal(group.querySelectorAll('.rule-title .action-toggle').length, 1);
    assert.equal(group.querySelector('.permission-row button'), null);
    assert.equal(group.querySelectorAll('.action-toggle').length, 1);
    assert.equal(group.querySelector('.permission-scope code').textContent, '/jp/**');
    assert.equal(group.querySelector('.role-badge').textContent, 'Publish');
    assert.deepEqual(
      [...group.querySelectorAll('.permission-row')].map((row) => [
        row.dataset.email,
        row.querySelector('.role-badge').textContent,
        [...row.querySelectorAll('.permission-scope code')].map((path) => path.textContent),
      ]),
      [
        ['bob@example.com', 'Publish', ['/jp/**', '/jp/about']],
        ['jane@example.com', 'Author', ['/jp/**', '/jp/about']],
      ],
    );
    assert.equal(group.querySelector('.delete-permission-btn').textContent, 'Delete');
    document.querySelector('.edit-acl-btn').click();
    assert.equal(document.querySelectorAll('dialog').length, 1);
    assert.equal(document.getElementById('acl-name').value, 'japan');
  });

  it('loads ACL-only users separately and edits and renames their ACL without global grants', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', {
      status: 200, body: { admin: { acl: SITE_ACL.admin.acl } },
    });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    assert.deepEqual(cards(), []);
    assert.deepEqual(
      [...document.querySelector('.acl-entry .permission-row').children]
        .slice(0, 3).map((cell) => cell.textContent),
      ['bob@example.com', '/jp/**', 'Publish'],
    );
    assert.equal(document.querySelector('.permission-count').textContent, '1 path-based permission');
    document.querySelector('.edit-acl-btn').click();
    assert.equal(document.getElementById('acl-name').value, 'japan');
    assert.equal(document.querySelector('.path-fields').hidden, false);
    assert.equal(document.querySelector('.site-wide-toggle'), null);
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
    document.querySelector('.permission-row .edit-btn').click();
    assert.equal(document.querySelector('.path-fields').hidden, true);
    assert.equal(document.querySelector('.site-wide-toggle'), null);
    assert.equal(document.querySelector('dialog .user-row-email').readOnly, true);
    assert.equal(document.querySelector('dialog .add-another-btn'), null);
    assert.ok(document.querySelector('dialog .modal-body > .roles-reference-link'));
    assert.equal(document.querySelector('dialog .modal-footer .roles-reference-link'), null);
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
    openPathAdd();
    document.getElementById('acl-name').value = 'japan';
    document.getElementById('acl-paths').value = '/jp/**';
    document.querySelector('dialog .user-row-email').value = 'new@example.com';
    pick('author');
    const submitAcl = () => document.getElementById('permission-admin-modal-form')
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

    document.querySelector('.permission-row .edit-btn').click();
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

    document.querySelector('.permission-row .edit-btn').click();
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
    document.querySelector('.permission-row .edit-btn').click();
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
      group.querySelector('h4').textContent,
      [...group.querySelectorAll('.permission-row.read-only')].map((c) => c.dataset.email),
    ]);
    assert.deepEqual(groups, [
      ['Profile: shared', ['p@example.com']],
      ['Organization: myorg', ['o@example.com']],
    ]);
    assert.equal(document.querySelector('.inherited-group h4 a').getAttribute('href'), '?org=myorg&site=');
    assert.equal(document.querySelector('.permission-count').textContent, '1 site-wide permission');
    assert.deepEqual(
      [...document.querySelectorAll('.inherited-count')].map((n) => n.textContent),
      ['1 profile permission', '1 org-level permission'],
    );
    assert.equal(document.querySelector('.read-only button'), null);
    assert.deepEqual(
      [...document.querySelectorAll('.inherited-group table')].map((table) => [
        ...table.querySelectorAll('thead th'),
      ].map((cell) => cell.textContent)),
      [['User/Group', 'Scope', 'Role'], ['User/Group', 'Scope', 'Role']],
    );
    assert.equal(api.calls.find((c) => c.operationId === 'getConfigSite').query.aggregated, 'true');
    assert.deepEqual(loginCalls, [['myorg', 'mysite'], ['myorg', 'mysite']]);
    const inherited = document.querySelector('.inherited-access');
    assert.equal(document.querySelector('.permission-header h2').textContent, 'Site permissions');
    assert.equal(inherited.querySelector('summary h3').textContent, 'Inherited permissions');
    assert.equal(inherited.tagName, 'DETAILS');
    assert.equal(inherited.open, false);
    assert.equal(inherited.previousElementSibling.className, 'button outline add-user-btn');
    assert.equal(inherited.nextElementSibling, null);
    assert.equal(inherited.querySelectorAll('.inherited-group')[1].querySelector('.permission-scope').textContent, 'org-wide');

    document.querySelector('.permission-row:not(.read-only) .edit-btn').click();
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
            role: { author: ['a@example.com', 'profile-user@example.com'] },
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
    assert.equal(inherited.querySelector('.inherited-rule-count').textContent, '1 path-based permission');
    assert.deepEqual(
      [...inherited.querySelectorAll('.inherited-count')].map((count) => count.textContent),
      ['1 profile permission', '1 path-based permission'],
    );
    assert.equal(inherited.querySelectorAll('table').length, 1);
    assert.equal(inherited.querySelector('.permission-row').dataset.email, 'profile-user@example.com');
    const card = inherited.querySelector('.acl-entry.read-only');
    assert.equal(card.querySelector('.rule-title th').textContent, 'japan');
    assert.equal(card.querySelector('.permission-scope').textContent, '/profile/**');
    assert.deepEqual(
      [...card.querySelector('.permission-row').children]
        .slice(0, 3).map((cell) => cell.textContent),
      ['profile@example.com', '/profile/**', 'Publish'],
    );
    assert.doesNotMatch(card.textContent, /bob@example.com/);
    assert.equal(card.querySelector('button'), null);
    assert.equal(card.querySelector('.permission-row').children.length, 3);
    assert.equal(card.querySelector('.permission-actions'), null);
    assert.equal(card.querySelector('.rule-title th').colSpan, 3);
    assert.deepEqual(writes(), []);
    card.click();
    assert.equal(document.querySelector('dialog'), null);
    assert.equal(inherited.tagName, 'DETAILS');
    assert.equal(inherited.open, false);
    assert.equal(
      api.calls.find((call) => call.operationId === 'getConfigProfileSub').pathname,
      '/myorg/profiles/shared/config/access.json',
    );
    document.querySelector('.permission-row:not(.read-only) .edit-btn').click();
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
    assert.equal(document.querySelector('.inherited-group h4').textContent, 'Profile: default');
    assert.ok(api.calls.some((call) => call.pathname === '/myorg/profiles/default/config/access.json'));
    api.respond('getConfigProfileSub', { status: 403 });
    await load();
    assert.equal(document.querySelector('.inherited-access'), null);
    assert.ok(document.querySelector('.add-user-btn'));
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
      [...document.querySelectorAll('.inherited-group h4')].map((h) => h.textContent),
      ['Organization: myorg'],
    );
  });

  it('offers and saves View on H6 with consistent role ordering and table labels', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('updateConfigSiteSub', { status: 200, body: {} });
    await load();
    document.querySelector('.permission-row .edit-btn').click();
    const roles = [...document.querySelectorAll('dialog .role-pill input')].map((input) => input.value);
    assert.deepEqual(roles, ['admin', 'view', 'author', 'publish', 'develop', 'config_admin', 'config']);
    pick('view');
    await saveModal();
    assert.deepEqual(writes()[0][2].admin.role, { view: ['a@example.com'] });
    api.respond('getConfigSiteSub', {
      status: 200, body: { admin: { role: { view: ['a@example.com'], config_admin: ['admin@example.com'] } } },
    });
    await load();
    assert.deepEqual(
      [...document.querySelectorAll('#permissions-container .role-badge')].map((badge) => badge.textContent),
      ['View', 'Config Admin'],
    );
    document.getElementById('test-permissions').click();
    assert.equal(document.querySelector('dialog .roles-field'), null);
  });

  it('filters paths and user/group substrings across inherited grants without API calls', async () => {
    const group = '0123456789ABCDEF01234567/authors';
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', {
      status: 200,
      body: {
        admin: {
          ...SITE_ACCESS.admin,
          acl: {
            japan: { paths: ['/jp/**'], role: { publish: ['bob@example.com'], author: [group] } },
          },
        },
      },
    });
    api.respond('getConfigOrg', {
      status: 200, body: { users: [{ email: '*@example.com', roles: ['publish'], id: 'o1' }] },
    });
    api.respond('getConfigSite', {
      status: 200,
      body: {
        extends: { profile: 'shared' },
        access: { admin: { role: { view: ['profile@example.com'] } } },
      },
    });
    api.respond('getConfigProfileSub', {
      status: 200,
      body: { admin: { acl: { japan: { paths: ['/jp/**'], role: { view: ['*'] } } } } },
    });
    await load();
    const calls = api.calls.length;
    document.getElementById('test-permissions').click();
    const dialog = document.querySelector('dialog');
    assert.equal(dialog.getAttribute('aria-label'), 'Test permissions');
    assert.equal(dialog.querySelector('.permission-test-roles'), null);
    const path = dialog.querySelector('#permission-test-path');
    assert.equal(document.activeElement, path);
    const rows = () => [...dialog.querySelector('.permission-test-results .permission-table-wrapper')
      .querySelectorAll('tbody .permission-row')].map((row) => row.dataset.email);
    assert.deepEqual(rows(), ['a@example.com', 'profile@example.com', '*@example.com']);
    assert.deepEqual(
      [...dialog.querySelectorAll('.permission-test-results thead th')].map((cell) => cell.textContent),
      ['User/Group', 'Role', 'From'],
    );
    assert.deepEqual(
      [...dialog.querySelectorAll('.permission-test-results tbody tr')].map((row) => [
        row.children[1].textContent,
        row.children[2].textContent,
      ]),
      [['Author', 'Site'], ['View', 'Profile'], ['Publish', 'Org']],
    );
    path.value = '/jp/about';
    path.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(rows().length, 6);
    const userGroup = dialog.querySelector('#permission-test-user-group');
    assert.equal(dialog.querySelector(`label[for="${userGroup.id}"]`).textContent, 'User/Group');
    userGroup.value = 'BOB';
    userGroup.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.deepEqual(rows(), ['bob@example.com']);
    assert.equal(dialog.querySelectorAll('.permission-test-results table').length, 1);
    assert.equal(dialog.querySelector('.permission-test-results .role-badge').textContent, 'Publish');
    userGroup.value = 'AUTHORS';
    userGroup.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.deepEqual(rows(), [group.toLowerCase()]);
    path.value = '';
    path.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.match(dialog.querySelector('.permission-test-results').textContent, /No matching permissions/);
    userGroup.value = 'example.com';
    userGroup.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.deepEqual(rows(), ['a@example.com', 'profile@example.com', '*@example.com']);
    path.value = 'relative/path';
    path.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(path.getAttribute('aria-invalid'), 'true');
    assert.match(dialog.querySelector('.form-error').textContent, /starting with/);
    assert.equal(api.calls.length, calls);
    assert.deepEqual(writes(), []);
    dialog.querySelector('.modal-close').click();
    await waitFor(() => !dialog.isConnected);
  });

  it('shows one test row per identity with combined matching roles and sources', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', {
      status: 200,
      body: {
        admin: {
          ...SITE_ACCESS.admin,
          acl: { english: { paths: ['/en/**'], role: { publish: ['a@example.com'] } } },
        },
      },
    });
    api.respond('getConfigOrg', {
      status: 200, body: { users: [{ email: 'a@example.com', roles: ['config'], id: 'o1' }] },
    });
    api.respond('getConfigSite', {
      status: 200, body: { access: { admin: { role: { view: ['a@example.com'] } } } },
    });
    api.respond('getConfigProfileSub', {
      status: 200,
      body: { admin: { acl: { french: { paths: ['/fr/**'], role: { admin: ['a@example.com'] } } } } },
    });
    await load();
    document.getElementById('test-permissions').click();
    const dialog = document.querySelector('dialog');
    const path = dialog.querySelector('#permission-test-path');
    path.value = '/en/about';
    path.dispatchEvent(new window.Event('input', { bubbles: true }));
    const rows = dialog.querySelectorAll('.permission-test-results .permission-row');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].dataset.email, 'a@example.com');
    assert.deepEqual(
      [...rows[0].querySelectorAll('.role-badge')].map((badge) => badge.textContent),
      ['Author', 'Publish', 'View', 'Config'],
    );
    assert.equal(rows[0].querySelector('.permission-scope').textContent, 'Site, Profile, Org');
    assert.equal(dialog.querySelector('.permission-test-results h4').textContent, 'Matching permissions (1)');
    assert.deepEqual(writes(), []);
  });

  it('shows Test only after site permissions finish loading, not for org permissions', async () => {
    const button = document.getElementById('test-permissions');
    await load();
    assert.equal(button.hidden, true);
    assert.equal(button.disabled, true);

    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    const loading = load();
    assert.equal(button.hidden, true);
    assert.equal(button.disabled, true);
    await loading;
    assert.equal(button.hidden, false);
    assert.equal(button.disabled, false);

    document.getElementById('site').value = '';
    await load();
    assert.equal(button.hidden, true);
    assert.equal(button.disabled, true);
  });

  it('warns about unreadable inherited permissions and hides Test after a failed reload', async () => {
    document.getElementById('site').value = 'mysite';
    api.respond('getConfigSiteSub', { status: 200, body: SITE_ACCESS });
    api.respond('getConfigOrg', { status: 403 });
    api.respond('getConfigProfileSub', { status: 403 });
    await load();
    const button = document.getElementById('test-permissions');
    assert.equal(button.hidden, false);
    assert.equal(button.disabled, false);
    button.click();
    assert.match(document.querySelector('dialog').textContent, /Organization permissions could not be loaded/);
    assert.match(document.querySelector('dialog').textContent, /Profile permissions could not be fully loaded/);
    document.querySelector('dialog').remove();
    api.respond('getConfigSiteSub', { status: 403 });
    await load();
    assert.equal(button.hidden, true);
    assert.equal(button.disabled, true);
    button.click();
    assert.equal(document.querySelector('dialog'), null);
  });

  it('logs org factory failures without making admin calls', async (t) => {
    const errorLog = t.mock.method(console, 'error', () => {});
    document.getElementById('org').value = '';
    await load();

    assert.equal(document.querySelector('.error').textContent, 'Failed to load permissions');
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

    assert.equal(document.querySelector('.error').textContent, 'Failed to load permissions');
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
