/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let toolReady;
let editorValue = '';

// Page bootstrap and the code editor are out of scope.
mock.module('../../../scripts/scripts.js', {
  exports: { registerToolReady: (ready) => { toolReady = ready; } },
});
mock.module('../../../scripts/aem.js', {
  exports: { loadCSS: async () => {} },
});
mock.module('../../../vendor/codemirror/codemirror.js', {
  defaultExport: () => ({
    getValue: () => editorValue,
    setValue: (value) => { editorValue = value; },
    setLanguage: () => {},
  }),
});

// Unlike tests/helpers/mock-ims.js, adding the token is observable here: only the client
// for the URL's API adds it, which is what these tests check.
const ims = { token: undefined, signIns: 0 };
mock.module('../../../utils/ims.js', {
  exports: {
    addImsToken: (init) => {
      if (!ims.token) return;
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${ims.token}`);
      init.headers = headers;
    },
    ensureSignedIn: async () => !!ims.token,
    getImsToken: () => ims.token,
    requireSignIn: async () => {},
    signIn: async () => {
      ims.signIns += 1;
      ims.token = 'ims-token';
      return true;
    },
    waitForIms: async () => true,
  },
});

const HEADERS_URL = 'https://api.aem.live/myorg/sites/mysite/config/headers.json';

async function waitFor(check, tries = 200) {
  if (check()) return;
  if (!tries) throw new Error('timed out waiting for the tool');
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await waitFor(check, tries - 1);
}

describe('admin-edit:admin-edit.js', () => {
  const api = createMockAemApi();
  const rows = () => [...document.querySelectorAll('.console tbody tr')]
    .map((tr) => [...tr.cells].slice(0, 3).map((cell) => cell.textContent));
  const submit = (id) => document.getElementById(id)
    .dispatchEvent(new window.Event('submit', { cancelable: true }));
  const sent = () => api.calls.map(({ method, headers }) => [method, headers.authorization]);

  before(async () => {
    const html = await readFile(new URL('../../../tools/admin-edit/index.html', import.meta.url), 'utf8');
    [document.body.innerHTML] = html.match(/<main>[\s\S]*<\/main>/);
    document.querySelector('.console').innerHTML = '<table><tbody></tbody></table>';
    global.localStorage = window.localStorage;
    await import('../../../tools/admin-edit/admin-edit.js');
    await toolReady; // init() has attached the listeners
  });

  beforeEach(() => {
    api.install();
    ims.token = 'ims-token';
    ims.signIns = 0;
    editorValue = '';
    document.getElementById('admin-url').value = HEADERS_URL;
  });

  afterEach(() => {
    const { violations } = api;
    api.uninstall();
    api.reset();
    document.querySelector('.console tbody').innerHTML = '';
    window.localStorage.removeItem('admin-url');
    assert.deepEqual(violations, []);
  });

  it('sends the sign-in token with an api.aem.live URL', async () => {
    api.respond('getConfigSiteSub', { body: { '/**': [{ key: 'x-a', value: '1' }] } });

    submit('admin-form');
    await waitFor(() => rows().length === 1);

    assert.deepEqual(sent(), [['GET', 'Bearer ims-token']]);
    assert.deepEqual(rows(), [['200', 'GET', HEADERS_URL]]);
    assert.deepEqual(JSON.parse(editorValue), { '/**': [{ key: 'x-a', value: '1' }] });
  });

  it('signs in and saves again when a save is rejected without a token', async () => {
    ims.token = undefined;
    editorValue = JSON.stringify({ '/**': [{ key: 'x-a', value: '1' }] });
    api.respond('updateConfigSiteSub', [{ status: 401 }, { status: 200, body: {} }]);

    submit('body-form');
    await waitFor(() => rows().length === 1);

    assert.equal(ims.signIns, 1);
    assert.deepEqual(sent(), [['POST', undefined], ['POST', 'Bearer ims-token']]);
    assert.deepEqual(rows(), [['200', 'POST', HEADERS_URL]]);
  });
});
