/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from '../../helpers/mock-aem-api.js';

mock.module('../../../blocks/profile/profile.js', {
  exports: { ensureLogin: async () => true },
});
mock.module('../../../scripts/scripts.js', {
  exports: { registerToolReady: () => {} },
});
mock.module('../../../blocks/console/console.js', {
  exports: { logResponse: () => {} },
});
mock.module('../../../vendor/codemirror/codemirror.js', {
  defaultExport: () => ({ getValue: () => '', setValue: () => {}, setLanguage: () => {} }),
});

const waitFor = async (predicate, timeoutMs = 3000) => {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for the tool');
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 10); });
  }
};

describe('admin-edit:admin-edit.js', () => {
  let adminURL;

  before(async () => {
    document.body.innerHTML = `
      <form id="admin-form"><input id="admin-url" /><p class="api-upgrade-hint" hidden></p></form>
      <datalist id="admin-url-list"></datalist>
      <form id="body-form"><button id="save"></button></form>
      <div id="editor"></div><span id="editor-label"></span>
      <div class="picker-field"><input id="method" value="GET" /><ul><li>GET</li></ul></div>
      <div class="console"></div>`;
    global.localStorage = window.localStorage;
    window.localStorage.removeItem('admin-url');
    window.localStorage.removeItem('use-h6-api');
    await import('../../../tools/admin-edit/admin-edit.js');
    adminURL = document.getElementById('admin-url');
    await waitFor(() => adminURL.value);
  });

  const typeURL = (url) => {
    adminURL.value = url;
    adminURL.dispatchEvent(new window.Event('input'));
  };
  const suggestionHosts = () => [
    ...new Set([...document.querySelectorAll('#admin-url-list option')]
      .map((o) => new URL(o.value).hostname)),
  ];

  it('defaults to an H6 admin URL', () => {
    assert.equal(new URL(adminURL.value).hostname, 'api.aem.live');
  });

  it('suggests H6 URLs for an H6 admin URL', () => {
    typeURL('https://api.aem.live/myorg/sites/mysite/status/main');
    assert.deepEqual(suggestionHosts(), ['api.aem.live']);
  });

  it('suggests H5 URLs for an H5 admin URL', () => {
    typeURL('https://admin.hlx.page/status/myorg/mysite/main');
    assert.deepEqual(suggestionHosts(), ['admin.hlx.page']);
  });

  describe('requests', () => {
    const h5URL = 'https://admin.hlx.page/config/myorg/sites/newsite.json';
    const h6URL = 'https://api.aem.live/myorg/sites/mysite/config.json';
    const api = createMockAemApi();
    let h5Requests;
    let h5Response;
    const submit = (id) => document.getElementById(id)
      .dispatchEvent(new window.Event('submit', { cancelable: true }));

    beforeEach(() => {
      api.install();
      h5Requests = [];
      h5Response = { status: 200, headers: {} };
      const specFetch = global.fetch;
      // The spec-routed fake only serves the H6 host, so legacy-host requests are recorded here.
      global.fetch = async (url, init) => {
        const href = String(url instanceof Request ? url.url : url);
        if (new URL(href).hostname === 'admin.hlx.page') {
          h5Requests.push(href);
          return new Response('{}', h5Response);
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

    ['admin-form', 'body-form'].forEach((form) => {
      it(`${form} sends an H5 URL request as typed`, async () => {
        typeURL(h5URL);
        submit(form);
        await waitFor(() => h5Requests.length > 0);
        assert.deepEqual(h5Requests, [h5URL]);
        assert.deepEqual(api.calls, []);
      });

      it(`${form} sends the request when the site does not exist yet`, async () => {
        h5Response = { status: 404, headers: { 'x-error': 'config for site not found' } };
        typeURL(h5URL);
        submit(form);
        await waitFor(() => h5Requests.length > 0);
        assert.deepEqual(h5Requests, [h5URL]);
      });

      it(`${form} sends the request when the upgrade header is present`, async () => {
        h5Response = { status: 200, headers: { 'x-api-upgrade-available': 'true' } };
        typeURL(h5URL);
        submit(form);
        await waitFor(() => h5Requests.length > 0);
        assert.deepEqual(h5Requests, [h5URL]);
      });
    });

    it('sends an H6 URL request to the H6 host only', async () => {
      api.respond('getConfigSite', { body: {} });
      typeURL(h6URL);
      submit('admin-form');
      await waitFor(() => api.calls.length > 0);
      assert.deepEqual(api.calls.map((call) => call.url), [h6URL]);
      assert.deepEqual(h5Requests, []);
    });
  });
});
