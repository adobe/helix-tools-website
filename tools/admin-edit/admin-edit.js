import { registerToolReady } from '../../scripts/scripts.js';
import { logResponse } from '../../blocks/console/console.js';
import { coordsFromURL } from '../../scripts/admin-compat.js';
import h6Admin from '../../scripts/aem-admin.js';
import { executeAdminRequest, AuthMode } from '../../utils/admin-request.js';
import adminForURL from './utils.js';
import {
  DEFAULT_METHOD,
  methodUsesBody,
  canSend,
  buildRequest,
} from './request.js';

const adminForm = document.getElementById('admin-form');
const adminURL = document.getElementById('admin-url');
const adminURLList = document.getElementById('admin-url-list');
const editorEl = document.getElementById('editor');
const editorLabel = document.getElementById('editor-label');
const reqMethod = document.getElementById('method');
const methodDropdown = document.querySelector('.picker-field ul');
const methodOptions = methodDropdown.querySelectorAll('li');
const consoleBlock = document.querySelector('.console');
const apiUpgradeHint = document.querySelector('.api-upgrade-hint');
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
 * Updates the admin URL datalist with well-known config locations.
 * @param {{org: string|null, site: string|null}} coords
 */
function updateAdminURLSuggestions({ org, site }) {
  if (!org) {
    adminURLList.innerHTML = '';
    return;
  }
  adminURLList.innerHTML = adminForURL(adminURL.value).suggestions({ org, site })
    .map(({ url, label }) => `<option value="${url}" label="${label}"></option>`)
    .join('');
}

/**
 * Shows a non-blocking hint under the URL field when an H5 response signals
 * that the site is available on the AEM API.
 * @param {{upgradeAvailable?: boolean}} resp
 */
function showAPIUpgradeHint(resp) {
  if (!resp?.upgradeAvailable) {
    apiUpgradeHint.hidden = true;
    return;
  }
  const link = document.createElement('a');
  link.href = 'https://www.aem.live/docs/api.html';
  link.target = '_blank';
  link.textContent = 'aem.live/docs/api';
  apiUpgradeHint.replaceChildren(
    'This site is available on the AEM API (api.aem.live), please consider using that endpoint instead. (',
    link,
    ')',
  );
  apiUpgradeHint.hidden = false;
}

async function init() {
  adminURL.value = localStorage.getItem('admin-url') || h6Admin.status({ org: 'adobe', site: 'aem-boilerplate' }).url;

  updateAdminURLSuggestions(coordsFromURL(adminURL.value));

  adminURL.addEventListener('input', () => {
    updateAdminURLSuggestions(coordsFromURL(adminURL.value));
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
    const { org, site } = coordsFromURL(url);
    const result = await executeAdminRequest(
      () => adminForURL(url).raw(request.method, request.url, request.body, request.opts),
      { org, site, policy: AuthMode.RETRY_ON_401 },
    );
    if (!result) return; // login cancelled

    showAPIUpgradeHint(result);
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
    apiUpgradeHint.hidden = true;
    errorResponseDoc = null;
    setMethod(DEFAULT_METHOD);
    if (editorPromise) {
      editorPromise.then((editor) => editor.setValue(''));
    }
  });
}

registerToolReady(init());
