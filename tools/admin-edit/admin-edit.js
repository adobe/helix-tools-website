import { registerToolReady } from '../../scripts/scripts.js';
import { logResponse } from '../../blocks/console/console.js';
import getAdminClient from '../../scripts/admin-compat.js';
import h5Admin from '../../scripts/helix-admin.js';
import h6Admin from '../../scripts/aem-admin.js';
import { executeAdminRequest, AuthMode } from '../../utils/admin-request.js';

const CLIENTS_BY_ORIGIN = {
  'https://admin.hlx.page': h5Admin,
  'https://api.aem.live': h6Admin,
};

let admin;

const adminForm = document.getElementById('admin-form');
const adminURL = document.getElementById('admin-url');
const adminURLList = document.getElementById('admin-url-list');
const bodyForm = document.getElementById('body-form');
const editorEl = document.getElementById('editor');
const editorLabel = document.getElementById('editor-label');
const reqMethod = document.getElementById('method');
const methodDropdown = document.querySelector('.picker-field ul');
const methodOptions = methodDropdown.querySelectorAll('li');
const consoleBlock = document.querySelector('.console');
const saveButton = document.getElementById('save');

let editorPromise;

/**
 * @returns {'json'|'yaml'}
 */
function currentLanguage() {
  return adminURL.value && adminURL.value.endsWith('.yaml') ? 'yaml' : 'json';
}

/**
 * Updates the save button state based on the editor contents. YAML endpoints
 * bypass parse validation (mirroring the previous tool's behavior).
 * @param {string} doc - Current editor document
 */
function updateSaveState(doc) {
  if (!doc.trim() || currentLanguage() === 'yaml') {
    saveButton.disabled = false;
    return;
  }
  try {
    JSON.parse(doc);
    saveButton.disabled = false;
  } catch {
    saveButton.disabled = true;
  }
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
        onChange: updateSaveState,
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

/**
 * Sends a request to the admin URL, signing in and retrying on a 401.
 * @returns {Promise<object|null>} the response, or null if the sign-in was cancelled
 */
function requestAdminURL(method, body, opts) {
  const url = adminURL.value;
  const client = clientFor(url);
  const { org, site } = client.coordsFromURL(url);
  return executeAdminRequest(
    () => client.raw(method, url, body, opts),
    { org, site, policy: AuthMode.RETRY_ON_401 },
  );
}

async function init() {
  admin = await getAdminClient();
  adminURL.value = localStorage.getItem('admin-url') || admin.status({ org: 'adobe', site: 'aem-boilerplate' }).url;

  updateAdminURLSuggestions(adminURL.value);

  adminURL.addEventListener('input', () => {
    updateAdminURLSuggestions(adminURL.value);
    if (editorPromise) {
      editorPromise.then((editor) => {
        editor.setLanguage(currentLanguage());
        updateSaveState(editor.getValue());
      });
    }
  });

  // Kicks off the CodeMirror bundle load in parallel with the first Fetch
  // request, so it's likely already resolved by the time the response comes
  // back and the admin-form submit handler below calls ensureEditor().
  adminForm.addEventListener('submit', ensureEditor, { once: true });

  /**
   * Handles body form submission (Save).
   * @param {Event} e - Submit event
   */
  bodyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    localStorage.setItem('admin-url', adminURL.value);

    let editor;
    try { editor = await ensureEditor(); } catch { return; }
    const bodyValue = editor.getValue() || undefined;
    const contentType = bodyValue && adminURL.value.endsWith('.yaml') ? 'text/yaml' : undefined;
    const resp = await requestAdminURL(
      reqMethod.value,
      bodyValue,
      bodyValue ? { contentType } : undefined,
    );
    if (!resp) return; // sign-in cancelled
    logResponse(consoleBlock, resp.status, [reqMethod.value, adminURL.value, resp.error]);
  });

  reqMethod.addEventListener('click', () => {
    const expanded = reqMethod.getAttribute('aria-expanded') === 'true';
    reqMethod.setAttribute('aria-expanded', !expanded);
    methodDropdown.hidden = expanded;
  });

  methodOptions.forEach((option) => {
    option.addEventListener('click', () => {
      reqMethod.value = option.textContent;
      reqMethod.setAttribute('aria-expanded', false);
      methodDropdown.hidden = true;
      methodOptions.forEach((o) => o.setAttribute('aria-selected', o === option));
    });
  });

  /**
   * Handles admin form submission (Fetch).
   * @param {Event} e - Submit event
   */
  adminForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const result = await requestAdminURL('GET');
    if (!result) return; // login cancelled

    localStorage.setItem('admin-url', adminURL.value);

    const text = await result.text();
    logResponse(consoleBlock, result.status, ['GET', adminURL.value, result.error]);
    let editor;
    try { editor = await ensureEditor(); } catch { return; }
    editor.setLanguage(currentLanguage());
    editor.setValue(text);
  });

  adminForm.addEventListener('reset', () => {
    if (editorPromise) {
      editorPromise.then((editor) => editor.setValue(''));
    }
  });
}

registerToolReady(init());
