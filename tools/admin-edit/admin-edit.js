import { registerToolReady } from '../../scripts/scripts.js';
import { logResponse } from '../../blocks/console/console.js';
import getAdminClient from '../../scripts/admin-compat.js';
import h5Admin from '../../scripts/helix-admin.js';
import h6Admin from '../../scripts/aem-admin.js';
import { executeAdminRequest, AuthMode } from '../../utils/admin-request.js';
import {
  DEFAULT_METHOD,
  methodUsesBody,
  canSend,
  buildRequest,
} from './request.js';

const CLIENTS_BY_ORIGIN = {
  'https://admin.hlx.page': h5Admin,
  'https://api.aem.live': h6Admin,
};

let admin;

const adminForm = document.getElementById('admin-form');
const adminURL = document.getElementById('admin-url');
const adminURLList = document.getElementById('admin-url-list');
const editorEl = document.getElementById('editor');
const editorLabel = document.getElementById('editor-label');
const reqMethod = document.getElementById('method');
const methodDropdown = document.querySelector('.picker-field ul');
const methodOptions = methodDropdown.querySelectorAll('li');
const consoleBlock = document.querySelector('.console');
const sendButton = document.getElementById('send');

let editorPromise;
let editorDoc = '';
// Body of the last failed GET while it is still in the editor unedited.
let errorResponseDoc = null;

/**
 * @returns {'json'|'yaml'}
 */
function currentLanguage() {
  return adminURL.value && adminURL.value.endsWith('.yaml') ? 'yaml' : 'json';
}

/**
 * Enables the send button unless the selected method would send an invalid body.
 */
function updateSendState() {
  sendButton.disabled = !canSend({
    method: reqMethod.value,
    url: adminURL.value,
    body: editorDoc,
  });
}

/**
 * Selects the request method and keeps the picker options in sync.
 * @param {string} method
 */
function setMethod(method) {
  reqMethod.value = method;
  methodOptions.forEach((o) => o.setAttribute('aria-selected', o.textContent === method));
  updateSendState();
}

/**
 * Lazily loads the CodeMirror bundle and creates the editor on first
 * interaction. Subsequent calls return the same instance. On failure the
 * promise is cleared so a subsequent interaction can retry.
 */
function ensureEditor() {
  if (!editorPromise) {
    editorPromise = import('../../vendor/codemirror/codemirror.js')
      .then(({ default: createEditor }) => createEditor({
        parent: editorEl,
        doc: '',
        language: currentLanguage(),
        onChange: (doc) => {
          editorDoc = doc;
          updateSendState();
        },
        labelledBy: editorLabel.id,
        describedBy: 'editor-hint',
      }))
      .catch((err) => {
        editorPromise = null;
        // eslint-disable-next-line no-console
        console.error('Failed to load CodeMirror', err);
        logResponse(consoleBlock, 0, ['EDITOR LOAD', '', err.message || String(err)]);
        throw err;
      });
  }
  return editorPromise;
}

/**
 * The client for the URL's API, which sends the sign-in token and reads the URL's org and
 * site. Other URLs use the default client.
 * @param {string} url
 */
function clientFor(url) {
  return (URL.canParse(url) && CLIENTS_BY_ORIGIN[new URL(url).origin]) || admin;
}

/**
 * Updates the admin URL datalist with well-known config locations.
 * @param {string} url
 */
function updateAdminURLSuggestions(url) {
  const client = clientFor(url);
  const { org, site } = client.coordsFromURL(url);
  if (!org) {
    adminURLList.innerHTML = '';
    return;
  }
  adminURLList.innerHTML = client.suggestions({ org, site })
    .map(({ url: suggestion, label }) => `<option value="${suggestion}" label="${label}"></option>`)
    .join('');
}

async function init() {
  admin = await getAdminClient();
  adminURL.value = localStorage.getItem('admin-url') || admin.status({ org: 'adobe', site: 'aem-boilerplate' }).url;

  updateAdminURLSuggestions(adminURL.value);

  adminURL.addEventListener('input', () => {
    updateAdminURLSuggestions(adminURL.value);
    if (editorPromise) {
      editorPromise.then((editor) => editor.setLanguage(currentLanguage()));
    }
    updateSendState();
  });

  // Kicks off the CodeMirror bundle load in parallel with the first request,
  // so it's likely already resolved by the time the response comes back and
  // the submit handler below calls ensureEditor().
  adminForm.addEventListener('submit', ensureEditor, { once: true });

  const picker = reqMethod.closest('.picker-field');

  /**
   * @param {boolean} open
   */
  function setMenuOpen(open) {
    reqMethod.setAttribute('aria-expanded', open);
    methodDropdown.hidden = !open;
  }

  reqMethod.addEventListener('click', () => {
    setMenuOpen(reqMethod.getAttribute('aria-expanded') !== 'true');
  });

  document.addEventListener('click', (e) => {
    if (!picker.contains(e.target)) setMenuOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && reqMethod.getAttribute('aria-expanded') === 'true') {
      setMenuOpen(false);
      reqMethod.focus();
    }
  });

  methodOptions.forEach((option) => {
    option.addEventListener('click', () => {
      const changed = option.textContent !== reqMethod.value;
      setMethod(option.textContent);
      setMenuOpen(false);
      // Switching away from a failed GET: drop its error text so it isn't
      // sent as the body of the next request.
      if (changed && errorResponseDoc !== null && editorDoc === errorResponseDoc) {
        errorResponseDoc = null;
        editorPromise?.then((editor) => editor.setValue(''));
      }
    });
  });

  /**
   * Sends the selected method to the admin URL. POST and PUT send the editor
   * contents as the body. A GET response is loaded into the editor.
   * @param {Event} e - Submit event
   */
  adminForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const method = reqMethod.value;
    const url = adminURL.value;

    let body = '';
    if (methodUsesBody(method)) {
      try { body = (await ensureEditor()).getValue(); } catch { return; }
    }
    if (!canSend({ method, url, body })) return;

    const request = buildRequest({ method, url, body });
    const client = clientFor(url);
    const { org, site } = client.coordsFromURL(url);
    const result = await executeAdminRequest(
      () => client.raw(request.method, request.url, request.body, request.opts),
      { org, site, policy: AuthMode.RETRY_ON_401 },
    );
    if (!result) return; // login cancelled

    localStorage.setItem('admin-url', url);

    const text = method === 'GET' ? await result.text() : '';
    logResponse(consoleBlock, result.status, [method, url, result.error]);
    if (method !== 'GET') return;

    let editor;
    try { editor = await ensureEditor(); } catch { return; }
    editor.setLanguage(currentLanguage());
    editor.setValue(text);
    // an error response is shown for information, it is not a request body
    errorResponseDoc = result.ok ? null : text;
  });

  adminForm.addEventListener('reset', () => {
    errorResponseDoc = null;
    setMethod(DEFAULT_METHOD);
    if (editorPromise) {
      editorPromise.then((editor) => editor.setValue(''));
    }
  });
}

registerToolReady(init());
