import { registerToolReady } from '../../scripts/scripts.js';
import { logResponse } from '../../blocks/console/console.js';
import getAdminClient from '../../scripts/admin-compat.js';
import { executeAdminRequest, AuthMode } from '../../utils/admin-request.js';
import {
  DEFAULT_METHOD,
  methodUsesBody,
  canSend,
  buildRequest,
  failureHint,
  payloadHint,
} from './request.js';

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
const payloadHintEl = document.getElementById('payload-hint');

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
 * Updates the payload guidance for the selected method and URL.
 */
function updatePayloadHint() {
  payloadHintEl.textContent = payloadHint({ method: reqMethod.value, url: adminURL.value });
}

/**
 * Selects the request method and keeps the picker options in sync.
 * @param {string} method
 */
function setMethod(method) {
  reqMethod.value = method;
  methodOptions.forEach((o) => o.setAttribute('aria-selected', o.textContent === method));
  updateSendState();
  updatePayloadHint();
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
        describedBy: 'payload-hint editor-hint',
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
  adminURLList.innerHTML = admin.suggestions({ org, site })
    .map(({ url, label }) => `<option value="${url}" label="${label}"></option>`)
    .join('');
}

async function init() {
  admin = await getAdminClient();
  adminURL.value = localStorage.getItem('admin-url') || admin.status({ org: 'adobe', site: 'aem-boilerplate' }).url;

  updateAdminURLSuggestions(admin.coordsFromURL(adminURL.value));
  updatePayloadHint();

  adminURL.addEventListener('input', () => {
    updateAdminURLSuggestions(admin.coordsFromURL(adminURL.value));
    if (editorPromise) {
      editorPromise.then((editor) => editor.setLanguage(currentLanguage()));
    }
    updateSendState();
    updatePayloadHint();
  });

  // Kicks off the CodeMirror bundle load in parallel with the first request,
  // so it's likely already resolved by the time the response comes back and
  // the submit handler below calls ensureEditor().
  adminForm.addEventListener('submit', ensureEditor, { once: true });

  reqMethod.addEventListener('click', () => {
    const expanded = reqMethod.getAttribute('aria-expanded') === 'true';
    reqMethod.setAttribute('aria-expanded', !expanded);
    methodDropdown.hidden = expanded;
  });

  methodOptions.forEach((option) => {
    option.addEventListener('click', () => {
      const changed = option.textContent !== reqMethod.value;
      setMethod(option.textContent);
      reqMethod.setAttribute('aria-expanded', false);
      methodDropdown.hidden = true;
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
    const { org, site } = admin.coordsFromURL(url);
    const result = await executeAdminRequest(
      () => admin.raw(request.method, request.url, request.body, request.opts),
      { org, site, policy: AuthMode.RETRY_ON_401 },
    );
    if (!result) return; // login cancelled

    localStorage.setItem('admin-url', url);

    const text = method === 'GET' ? await result.text() : '';
    const message = [result.error, failureHint({ status: result.status, url })]
      .filter(Boolean)
      .join(' ');
    logResponse(consoleBlock, result.status, [method, url, message]);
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
