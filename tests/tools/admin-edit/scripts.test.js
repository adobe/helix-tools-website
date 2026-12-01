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

  describe('H5 URL for a site on H6', () => {
    const h5URL = 'https://admin.hlx.page/config/myorg/sites/mysite.json';
    const h6URL = 'https://api.aem.live/myorg/sites/mysite/config.json';
    const detectURL = 'https://admin.hlx.page/sidekick/myorg/mysite/main/config.json';
    const api = createMockAemApi();
    let probes;
    let probeStatus;
    const submit = (id) => document.getElementById(id)
      .dispatchEvent(new window.Event('submit', { cancelable: true }));

    beforeEach(() => {
      api.install();
      probes = [];
      probeStatus = 401;
      const specFetch = global.fetch;
      // Backend detection hits the legacy host, which the spec-routed fake does not serve.
      global.fetch = async (url, init) => {
        const href = String(url instanceof Request ? url.url : url);
        if (href.startsWith('https://admin.hlx.page/sidekick/')) {
          probes.push(href);
          return new Response('', { status: probeStatus, headers: { 'x-api-upgrade-available': 'true' } });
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
      describe(form, () => {
        it('sends no request', async () => {
          typeURL(h5URL);
          submit(form);
          await waitFor(() => probes.length > 0);
          await new Promise((resolve) => { setTimeout(resolve, 50); });
          assert.deepEqual(probes, [detectURL]);
          assert.deepEqual(api.calls, []);
        });

        it('sends no request when detection fails', async () => {
          probeStatus = 403;
          typeURL(h5URL);
          submit(form);
          await waitFor(() => probes.length > 0);
          await new Promise((resolve) => { setTimeout(resolve, 50); });
          assert.deepEqual(api.calls, []);
        });
      });
    });

    it('sends an H6 URL request without probing', async () => {
      api.respond('getConfigSite', { body: {} });
      typeURL(h6URL);
      submit('admin-form');
      await waitFor(() => api.calls.length > 0);
      assert.deepEqual(api.calls.map((call) => call.url), [h6URL]);
      assert.deepEqual(probes, []);
    });
  });
});
