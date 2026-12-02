import { createModal } from '../../../blocks/modal/modal.js';
import { AUTH_STATUS_MAP } from './constants.js';
import getAdminClient from '../../../scripts/admin-compat.js';
import { executeAdminRequest } from '../../../utils/admin-request.js';
import escapeHtml from '../../../utils/html.js';
import {
  icon, showToast, formatDate, isExpired, buildSiteConfig,
  getAccessScope, getAccessSecretIds, buildAccess, addAccessSecretId, removeAccessSecretId,
  validateSecretName,
} from './utils.js';
import {
  MAX_WEBHOOKS, validateWebhookUrl, buildWebhookBody, normalizeWebhooks, canAddWebhook,
} from './webhooks.js';

const fetchSiteSecrets = async (admin, org, site) => {
  const resp = await executeAdminRequest(
    () => admin.config({ org, site }).select('secrets.json').read(),
    { org, site },
  );
  if (resp?.ok) return Object.values(await resp.json());
  if (resp?.status === 404) return [];
  return null;
};

const createSiteSecret = async (admin, org, site, name, value) => {
  const handle = admin.config({ org, site })
    .select(name ? `secrets/${encodeURIComponent(name)}.json` : 'secrets.json');
  const body = value ? JSON.stringify({ value }) : null;
  const resp = await executeAdminRequest(() => handle.update(body), { org, site });
  if (!resp?.ok) return null;
  let data;
  try { data = await resp.json(); } catch { data = { id: name }; }
  if (data && value) delete data.value;
  return data;
};

/* eslint-disable no-alert, no-restricted-globals */

// Preview/live hostnames follow `{branch}--{site}--{org}.aem.page` and must fit
// within the 63-character DNS label limit. We validate against the `main` branch
// because every site has one — feature branches are warned about separately.
const MAX_HOSTNAME_LENGTH = 63;
const WARN_HOSTNAME_LENGTH = 56;
const SITE_NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*-?$/;

const mainHostnameLength = (siteName, orgValue) => `main--${siteName}--${orgValue}`.length;

const maxBranchLength = (siteName, orgValue) => (
  MAX_HOSTNAME_LENGTH - siteName.length - orgValue.length - 4
);

const refreshSites = (orgValue, action, siteName) => {
  window.dispatchEvent(new CustomEvent('sites-refresh', { detail: { orgValue, action, siteName } }));
};

const logResult = (logFn, result) => {
  if (!logFn) return;
  if (result) {
    const { method, url } = result.request;
    logFn(result.status, [method, url, result.error]);
  } else {
    logFn(0, ['', '', 'request cancelled (sign-in required or aborted)']);
  }
};

const setupModal = async (className, headerHtml) => {
  const { block, showModal } = await createModal([]);
  const dialog = block.querySelector('dialog');
  const modalContent = dialog.querySelector('.modal-content');

  const container = document.createElement('div');
  container.className = `site-modal ${className}`;
  container.innerHTML = headerHtml;
  modalContent.appendChild(container);

  return { dialog, container, showModal };
};

const setupContentSourceFields = (container, contentSourceType) => {
  const checkbox = container.querySelector('.content-sourcebus');
  const urlField = container.querySelector('.content-url-field');
  const input = urlField.querySelector('input');
  const update = () => {
    urlField.setAttribute('aria-hidden', String(checkbox.checked));
    input.required = !checkbox.checked;
    input.disabled = checkbox.checked;
  };
  checkbox.checked = contentSourceType === 'sourcebus';
  checkbox.addEventListener('change', update);
  update();
  return checkbox;
};

const setupOverlayFields = (container, overlayUrl) => {
  const checkbox = container.querySelector('.overlay-enabled');
  const fieldset = container.querySelector('.overlay-fields');
  const input = fieldset.querySelector('input');
  const update = () => {
    fieldset.setAttribute('aria-hidden', String(!checkbox.checked));
    input.disabled = !checkbox.checked;
  };
  checkbox.checked = !!overlayUrl;
  checkbox.addEventListener('change', update);
  update();
  return input;
};

export const saveSiteAndRefresh = async (
  orgValue,
  siteName,
  codeSrc,
  contentSrc,
  existingConfig,
  dialogCloseCallback,
  logFn = null,
  action = 'update',
  byogit = null,
  contentSourceType = '',
  overlayUrl = undefined,
) => {
  const admin = await getAdminClient();
  const siteConfig = buildSiteConfig(
    existingConfig,
    codeSrc,
    contentSrc,
    byogit,
    contentSourceType,
    overlayUrl,
  );
  const saveResult = await executeAdminRequest(
    () => admin.config({ org: orgValue, site: siteName }).update(JSON.stringify(siteConfig)),
    { org: orgValue, site: siteName },
  );
  logResult(logFn, saveResult);
  let success = saveResult?.ok ?? false;

  if (success && byogit) {
    const codeConfig = {
      source: {
        type: 'byogit',
        url: 'https://cm-repo.adobe.io/api',
        raw_url: 'https://cm-repo.adobe.io/api/raw',
        owner: byogit.owner,
        repo: byogit.repo,
        secretId: 'cm-byog',
      },
    };
    const codeResult = await executeAdminRequest(
      () => admin.config({ org: orgValue, site: siteName }).select('code.json').update(JSON.stringify(codeConfig)),
      { org: orgValue, site: siteName },
    );
    logResult(logFn, codeResult);
    success = codeResult?.ok ?? false;
  }

  if (success && dialogCloseCallback) {
    dialogCloseCallback();
    refreshSites(orgValue, action, siteName);
  }
  return success;
};

export const deleteSiteAndRefresh = async (
  orgValue,
  siteName,
  dialogCloseCallback,
  logFn = null,
) => {
  const admin = await getAdminClient();
  const result = await executeAdminRequest(
    () => admin.config({ org: orgValue, site: siteName }).remove(),
    { org: orgValue, site: siteName },
  );
  logResult(logFn, result);
  const success = result?.ok ?? false;

  if (success) {
    if (dialogCloseCallback) dialogCloseCallback();
    refreshSites(orgValue, 'delete', siteName);
  }
  return success;
};

export const getAuthStatusInfo = (scope) => AUTH_STATUS_MAP[scope] || {
  status: 'unknown', label: 'Unknown', description: '', color: 'gray',
};

export const openDeleteSiteModal = async (orgValue, siteName, card = null, logFn = null) => {
  const safeName = escapeHtml(siteName);
  const { dialog, container, showModal } = await setupModal('delete-modal', `
    <div class="site-modal-header">
      <h2>Delete Site</h2>
    </div>
    <form class="delete-site-form">
      <div class="form-field">
        <label for="delete-confirm-input">Type <code>${safeName}</code> to confirm</label>
        <input type="text" id="delete-confirm-input" autocomplete="off" autocapitalize="off"
               spellcheck="false" required />
        <p class="field-hint">This permanently removes the site config, secrets, API keys, and access
          settings. The content and code repository are not affected. This cannot be undone.</p>
      </div>
      <div class="form-actions">
        <button type="button" class="button outline cancel-btn">Cancel</button>
        <button type="submit" class="button danger delete-btn" disabled>Delete Site</button>
      </div>
    </form>
  `);

  const input = container.querySelector('#delete-confirm-input');
  const deleteBtn = container.querySelector('.delete-btn');
  const cancelBtn = container.querySelector('.cancel-btn');

  input.addEventListener('input', () => {
    deleteBtn.disabled = input.value !== siteName;
  });

  cancelBtn.addEventListener('click', () => dialog.close());

  container.querySelector('.delete-site-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (input.value !== siteName) return;
    deleteBtn.disabled = true;
    cancelBtn.disabled = true;
    deleteBtn.textContent = 'Deleting...';
    if (card) card.classList.add('deleting');

    const success = await deleteSiteAndRefresh(orgValue, siteName, () => dialog.close(), logFn);
    if (success) {
      showToast(`Site "${siteName}" deleted`, 'error');
    } else {
      if (card) card.classList.remove('deleting');
      deleteBtn.disabled = false;
      cancelBtn.disabled = false;
      deleteBtn.textContent = 'Delete Site';
      showToast('Failed to delete site', 'error');
    }
  });

  showModal();
  setTimeout(() => input.focus(), 50);
};

export const openEditSourceModal = async (
  orgValue,
  siteName,
  codeUrl,
  contentUrl,
  logFn = null,
  byogitDefaults = null,
  contentSourceType = '',
  overlayUrl = '',
) => {
  const admin = await getAdminClient();
  const isByogit = !!byogitDefaults;
  const byogitOwner = escapeHtml(byogitDefaults?.owner || '');
  const byogitRepo = escapeHtml(byogitDefaults?.repo || '');

  const { dialog, container, showModal } = await setupModal('', `
    <div class="site-modal-header">
      <h2>Edit Source Config</h2>
      <p class="site-name">${siteName}</p>
    </div>
    <form class="edit-source-form">
      <fieldset class="source-section">
        <legend>Code</legend>
        <div class="form-field code-url-field"${isByogit ? ' aria-hidden="true"' : ''}>
          <label for="edit-code">Git Repository URL</label>
          <input type="url" id="edit-code" ${isByogit ? '' : 'required '}value="${codeUrl}" placeholder="https://github.com/owner/repo" />
        </div>
        <div class="form-field byogit-toggle">
          <label class="checkbox-label">
            <input type="checkbox" id="edit-byogit"${isByogit ? ' checked' : ''} />
            Bring Your Own Git
          </label>
          <p class="field-hint">Use an external repository via Cloud Manager.
            <a href="https://www.aem.live/developer/byo-git" target="_blank" rel="noopener noreferrer">Learn more</a></p>
        </div>
        <div class="byogit-fields"${isByogit ? '' : ' aria-hidden="true"'}>
          <div class="form-field">
            <label for="edit-byogit-owner">Owner</label>
            <input type="text" id="edit-byogit-owner" placeholder="program ID"
                   ${isByogit ? 'required ' : ''}value="${byogitOwner}" />
          </div>
          <div class="form-field">
            <label for="edit-byogit-repo">Repo</label>
            <input type="text" id="edit-byogit-repo" placeholder="repository-id"
                   ${isByogit ? 'required ' : ''}value="${byogitRepo}" />
          </div>
        </div>
      </fieldset>
      <fieldset class="source-section">
        <legend>Content</legend>
        <div class="form-field content-url-field">
          <label for="edit-content">Content Source URL</label>
          <input type="url" id="edit-content" required value="${contentUrl}" placeholder="DA, SharePoint or Google Drive URL" />
        </div>
        <div class="form-field">
          <label class="checkbox-label">
            <input type="checkbox" class="content-sourcebus" />
            Built-in (api.aem.live)
          </label>
          <p class="field-hint">No content source URL is required.</p>
        </div>
      </fieldset>
      <div class="form-field overlay-toggle"${overlayUrl ? ' aria-hidden="true"' : ''}>
        <label class="checkbox-label">
          <input type="checkbox" class="overlay-enabled" aria-controls="edit-overlay-fields" />
          Add overlay
        </label>
      </div>
      <fieldset class="source-section overlay-fields" id="edit-overlay-fields">
        <legend>Overlay</legend>
        <div class="form-field">
          <label for="edit-overlay">Overlay URL (optional)</label>
          <input type="url" id="edit-overlay" value="${escapeHtml(overlayUrl)}" placeholder="https://..." />
          <p class="field-hint">Overlay content sources must be BYOM.
            <a href="https://www.aem.live/developer/byom#setup-byom-as-content-overlay" target="_blank" rel="noopener noreferrer">Learn more</a></p>
        </div>
      </fieldset>
      <div class="form-actions">
        <button type="button" class="button outline cancel-btn">Cancel</button>
        <button type="submit" class="button save-btn">Save Changes</button>
      </div>
    </form>
  `);

  container.querySelector('.cancel-btn').addEventListener('click', () => dialog.close());

  const sourcebusCheckbox = setupContentSourceFields(container, contentSourceType);
  const overlayInput = setupOverlayFields(container, overlayUrl);
  const byogitCheckbox = container.querySelector('#edit-byogit');
  const codeUrlField = container.querySelector('.code-url-field');
  const byogitFieldsEl = container.querySelector('.byogit-fields');
  const codeInput = container.querySelector('#edit-code');
  const byogitOwnerInput = container.querySelector('#edit-byogit-owner');
  const byogitRepoInput = container.querySelector('#edit-byogit-repo');

  byogitCheckbox.addEventListener('change', () => {
    const { checked } = byogitCheckbox;
    if (checked) {
      codeUrlField.setAttribute('aria-hidden', 'true');
      byogitFieldsEl.removeAttribute('aria-hidden');
      codeInput.removeAttribute('required');
      byogitOwnerInput.setAttribute('required', '');
      byogitRepoInput.setAttribute('required', '');
    } else {
      codeUrlField.removeAttribute('aria-hidden');
      byogitFieldsEl.setAttribute('aria-hidden', 'true');
      codeInput.setAttribute('required', '');
      byogitOwnerInput.removeAttribute('required');
      byogitRepoInput.removeAttribute('required');
    }
  });

  container.querySelector('.edit-source-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const saveBtn = container.querySelector('.save-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    const newCodeUrl = codeInput.value.trim();
    const newContentUrl = container.querySelector('#edit-content').value.trim();

    let byogit = null;
    if (byogitCheckbox.checked) {
      byogit = {
        owner: byogitOwnerInput.value.trim(),
        repo: byogitRepoInput.value.trim(),
      };
    }

    const detailsResult = await executeAdminRequest(
      () => admin.config({ org: orgValue, site: siteName }).read(),
      { org: orgValue, site: siteName },
    );
    if (!detailsResult?.ok) {
      logResult(logFn, detailsResult);
      showToast('Failed to load the current site config. Changes were not saved.', 'error');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
      return;
    }
    const siteDetails = await detailsResult.json();
    const closeDialog = () => dialog.close();
    const success = await saveSiteAndRefresh(
      orgValue,
      siteName,
      newCodeUrl,
      newContentUrl,
      siteDetails,
      closeDialog,
      logFn,
      'update',
      byogit,
      sourcebusCheckbox.checked ? 'sourcebus' : '',
      overlayInput.disabled ? '' : overlayInput.value.trim(),
    );

    if (!success) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });

  showModal();
};

export const openAuthModal = async (siteName, orgValue) => {
  const admin = await getAdminClient();
  const { dialog, container, showModal } = await setupModal('auth-modal', `
    <div class="site-modal-header">
      <h2>Authentication</h2>
      <p class="site-name">${siteName}</p>
    </div>
    <div class="auth-loading">Loading...</div>
    <div class="auth-content">
      <div class="auth-status-card"></div>
      <div class="auth-form"></div>
    </div>
  `);

  const accessResult = await executeAdminRequest(
    () => admin.config({ org: orgValue, site: siteName }).read(),
    { org: orgValue, site: siteName },
  );
  let access = accessResult?.ok ? ((await accessResult.json()).access || {}) : {};
  const currentScope = getAccessScope(access);
  const currentAccess = access[currentScope] || {};
  const allowPatterns = currentAccess.allow || [];
  const statusInfo = getAuthStatusInfo(currentScope);

  const authStatusCard = container.querySelector('.auth-status-card');
  authStatusCard.innerHTML = `
    <div class="status-header">
      <span class="status-icon status-${statusInfo.color}">${icon('shield')}</span>
      <div class="status-info">
        <span class="status-label">${statusInfo.label}</span>
        <span class="status-desc">${statusInfo.description}</span>
      </div>
    </div>
    ${allowPatterns.length ? `
      <div class="status-details">
        <span class="detail-label">Allowed users:</span>
        <span class="detail-value">${allowPatterns.join(', ')}</span>
      </div>
    ` : ''}
  `;

  const authForm = container.querySelector('.auth-form');
  const isProtected = currentScope !== 'none';
  authForm.innerHTML = `
    <h4>Update Settings</h4>
    <div class="form-field">
      <label for="auth-scope">Protection Level</label>
      <select id="auth-scope">
        <option value="none" ${currentScope === 'none' ? 'selected' : ''}>Public (no auth)</option>
        <option value="site" ${currentScope === 'site' ? 'selected' : ''}>Protected (preview + live)</option>
        <option value="preview" ${currentScope === 'preview' ? 'selected' : ''}>Preview only</option>
        <option value="live" ${currentScope === 'live' ? 'selected' : ''}>Live only</option>
      </select>
    </div>
    <div class="form-field">
      <label for="auth-users">Allowed Users</label>
      <input type="text" id="auth-users" value="${allowPatterns.join(', ')}" placeholder="*@company.com, user@example.com" ${isProtected ? 'required' : ''} />
      <p class="field-hint">Comma-separated email patterns</p>
      <p class="field-error">Allowed users are required for protected sites</p>
    </div>
    <div class="form-actions">
      <button type="button" class="button outline cancel-btn">Cancel</button>
      <button type="button" class="button save-auth-btn">Save</button>
    </div>
  `;

  const authTokens = document.createElement('div');
  authTokens.className = 'auth-tokens';
  authTokens.innerHTML = `
    <h4>Access Tokens</h4>
    <p class="field-hint">Tokens let your CDN or automated tools (e.g. test suites) access the protected site without logging in.
      Create one token per consumer so each can be revoked on its own.</p>
    <div class="items-list loading">Loading...</div>
    <div class="form-field">
      <label for="token-name">New Token Name (optional)</label>
      <input type="text" id="token-name" placeholder="e.g. qa-automation" />
      <p class="field-hint">Lowercase letters, numbers, hyphens, and underscores. Leave blank to generate one.</p>
      <p class="field-error token-name-error"></p>
    </div>
    <div class="form-actions">
      <button type="button" class="button outline add-token-btn">Add Token</button>
    </div>
  `;
  if (currentScope === 'none') authTokens.setAttribute('aria-hidden', 'true');
  authForm.after(authTokens);

  const authTokenResult = document.createElement('div');
  authTokenResult.className = 'auth-token-result';
  authTokenResult.setAttribute('aria-hidden', 'true');
  authTokenResult.innerHTML = `
    <h4>Access Token Created</h4>
    <p class="field-hint">Send this token in an <code>Authorization</code> header (e.g. from your CDN or test runner) to access your protected site:<br/>
      <code>authorization: token &lt;value&gt;</code></p>
    <p class="field-hint"><a href="https://www.aem.live/docs/authentication-setup-site#make-your-cdn-pass-the-right-authorization-header" target="_blank" rel="noopener noreferrer">Learn more about CDN authorization setup</a></p>
    <div class="token-copy-row">
      <input type="password" class="auth-token-value" aria-label="Site Token" readonly />
      <button type="button" class="button outline copy-token-btn">${icon('copy')} Copy</button>
    </div>
    <p class="field-hint"><strong>Save this value!</strong> It will not be shown again.</p>
    <div class="form-actions">
      <button type="button" class="button close-auth-btn">Done</button>
    </div>
  `;
  container.querySelector('.auth-content').appendChild(authTokenResult);

  let siteUpdated = false;
  dialog.addEventListener('close', () => {
    if (siteUpdated) refreshSites(orgValue, 'update', siteName);
  });

  const tokenInput = authTokenResult.querySelector('.auth-token-value');

  const copyTokenBtn = authTokenResult.querySelector('.copy-token-btn');
  copyTokenBtn.addEventListener('click', async (e) => {
    const button = e.currentTarget;
    try {
      await navigator.clipboard.writeText(tokenInput.value);
      button.innerHTML = `${icon('check')} Copied!`;
    } catch {
      showToast('Failed to copy token. Please copy it manually before closing this dialog.', 'error');
    }
  });

  const mainViews = [authStatusCard, authForm, authTokens];
  let onTokenDone = () => dialog.close();
  const showTokenResult = (value, onDone) => {
    tokenInput.value = value;
    copyTokenBtn.innerHTML = `${icon('copy')} Copy`;
    onTokenDone = onDone;
    mainViews.forEach((el) => el.setAttribute('aria-hidden', 'true'));
    authTokenResult.removeAttribute('aria-hidden');
  };
  const showMainView = () => {
    authTokenResult.setAttribute('aria-hidden', 'true');
    mainViews.forEach((el) => el.removeAttribute('aria-hidden'));
  };

  authTokenResult.querySelector('.close-auth-btn').addEventListener('click', () => onTokenDone());

  const coords = { org: orgValue, site: siteName };
  const siteHandle = admin.config(coords);
  const updateAccess = async (fn) => {
    const readResult = await executeAdminRequest(() => siteHandle.read(), coords);
    if (!readResult?.ok) return false;
    const siteConfig = await readResult.json();
    siteConfig.access = fn(siteConfig.access || {});
    const writeResult = await executeAdminRequest(
      () => siteHandle.update(JSON.stringify(siteConfig)),
      coords,
    );
    if (!writeResult?.ok) return false;
    access = siteConfig.access;
    siteUpdated = true;
    return true;
  };

  let busy = false;
  const runExclusive = async (fn) => {
    if (busy) return;
    busy = true;
    const buttons = container.querySelectorAll('.auth-form button, .auth-tokens button');
    buttons.forEach((b) => { b.disabled = true; });
    let keepLocked = false;
    try {
      keepLocked = await fn();
    } finally {
      if (!keepLocked) {
        busy = false;
        container.querySelectorAll('.auth-form button, .auth-tokens button')
          .forEach((b) => { b.disabled = false; });
      }
    }
  };

  const deleteSecret = (id) => executeAdminRequest(
    () => admin.config(coords).select(`secrets/${encodeURIComponent(id)}.json`).remove(),
    coords,
  );

  const tokensList = authTokens.querySelector('.items-list');
  let secrets = null;
  const renderTokens = () => {
    const ids = getAccessSecretIds(access);
    tokensList.classList.remove('loading');
    if (!ids.length) {
      tokensList.innerHTML = '<p class="empty-state">No access tokens</p>';
      return;
    }
    tokensList.innerHTML = ids.map((id) => {
      const created = secrets?.find((s) => s.id === id)?.created;
      return `
        <div class="item-row" data-id="${escapeHtml(id)}">
          <div class="item-info">
            <span class="item-icon">${icon('lock')}</span>
            <span class="item-id">${escapeHtml(id)}</span>
            ${created ? `<span class="item-dates">Created ${formatDate(created)}</span>` : ''}
          </div>
          <div class="item-actions">
            <button type="button" class="icon-btn revoke-btn" title="Revoke" aria-label="Revoke ${escapeHtml(id)}">${icon('trash')}</button>
          </div>
        </div>
      `;
    }).join('');
  };

  if (currentScope !== 'none') {
    fetchSiteSecrets(admin, orgValue, siteName).then((result) => {
      secrets = result;
      renderTokens();
    });
  }

  tokensList.addEventListener('click', (e) => {
    const btn = e.target.closest('.revoke-btn');
    if (!btn || busy) return;
    const { id } = btn.closest('.item-row').dataset;
    if (!confirm(`Revoke access token "${id}"? Anything using it (e.g. your CDN or test suite) will lose access to the site. The token's secret is also deleted. This cannot be undone.`)) return;
    runExclusive(async () => {
      if (!await updateAccess((a) => removeAccessSecretId(a, id))) {
        showToast('Failed to revoke access token', 'error');
        return;
      }
      const deleted = await deleteSecret(id);
      secrets = secrets?.filter((s) => s.id !== id) ?? null;
      renderTokens();
      if (deleted?.ok) {
        showToast('Access token revoked', 'success');
      } else {
        showToast(`Access revoked, but failed to delete secret "${id}". Delete it in Manage Secrets.`, 'error');
      }
    });
  });

  const tokenNameInput = authTokens.querySelector('#token-name');
  const tokenNameError = authTokens.querySelector('.token-name-error');
  tokenNameInput.addEventListener('input', () => tokenNameError.classList.remove('visible'));

  authTokens.querySelector('.add-token-btn').addEventListener('click', (e) => runExclusive(async () => {
    const btn = e.currentTarget;
    const name = tokenNameInput.value.trim();
    const error = validateSecretName(name, secrets?.map((s) => s.id) ?? null);
    if (error) {
      tokenNameError.textContent = error;
      tokenNameError.classList.add('visible');
      tokenNameInput.focus();
      return;
    }
    btn.textContent = 'Adding...';
    const secret = await createSiteSecret(admin, orgValue, siteName, name);
    const added = secret?.id && await updateAccess((a) => addAccessSecretId(a, secret.id));
    btn.textContent = 'Add Token';
    if (!added) {
      if (secret?.id) await deleteSecret(secret.id);
      showToast('Failed to create access token', 'error');
      return;
    }
    tokenNameInput.value = '';
    const { value, ...meta } = secret;
    secrets?.push(meta);
    renderTokens();
    if (value) {
      showTokenResult(value, showMainView);
    } else {
      showToast('Access token added', 'success');
    }
  }));

  container.querySelector('.auth-loading').setAttribute('aria-hidden', 'true');
  container.querySelector('.auth-content').classList.add('visible');

  const scopeSelect = authForm.querySelector('#auth-scope');
  const usersInput = authForm.querySelector('#auth-users');
  const fieldError = authForm.querySelector('.field-error');

  const hideError = () => { fieldError.classList.remove('visible'); };
  const showError = () => { fieldError.classList.add('visible'); };

  scopeSelect.addEventListener('change', (e) => {
    hideError();
    if (e.target.value === 'none') {
      usersInput.value = '';
      usersInput.removeAttribute('required');
    } else {
      usersInput.setAttribute('required', '');
    }
  });

  usersInput.addEventListener('input', hideError);

  authForm.querySelector('.cancel-btn').addEventListener('click', () => dialog.close());

  authForm.querySelector('.save-auth-btn').addEventListener('click', (e) => runExclusive(async () => {
    const btn = e.target;
    const scope = scopeSelect.value;
    const patterns = usersInput.value.split(',').map((p) => p.trim()).filter((p) => p);

    if (scope !== 'none' && patterns.length === 0) {
      usersInput.focus();
      showError();
      return false;
    }

    btn.textContent = 'Saving...';

    let newSecret = null;
    if (scope !== 'none' && !getAccessSecretIds(access).length) {
      newSecret = await createSiteSecret(admin, orgValue, siteName);
    }

    const success = await updateAccess((a) => {
      const ids = getAccessSecretIds(a);
      if (newSecret?.id && !ids.includes(newSecret.id)) ids.push(newSecret.id);
      return buildAccess(a, scope, patterns, ids);
    });
    if (!success && newSecret?.id) await deleteSecret(newSecret.id);
    btn.textContent = success ? 'Saved!' : 'Save';
    if (success) {
      if (newSecret?.value) {
        showTokenResult(newSecret.value, () => dialog.close());
      } else {
        setTimeout(() => dialog.close(), 1000);
        return true;
      }
    }
    return false;
  }));

  showModal();
};

const openManageItemsModal = async (siteName, orgValue, config) => {
  const {
    title, itemName, itemNamePlural, iconName, fetchFn, createFn, deleteFn, showExpiration,
    formHtml, onFormInit, getCreateBody, introHtml,
  } = config;

  const { dialog, container, showModal } = await setupModal('manage-modal', `
    <div class="site-modal-header">
      <h2>${title}</h2>
      <p class="site-name">${siteName}</p>
    </div>
    ${introHtml || ''}
    <div class="existing-items">
      <h4>Existing ${itemNamePlural}</h4>
      <div class="items-list loading">Loading...</div>
    </div>
    <div class="add-new-section">
      <h4>Add New ${itemName}</h4>
      ${formHtml ? `<div class="create-form">${formHtml}</div>` : ''}
      <div class="section-actions">
        <button type="button" class="button outline cancel-btn">Close</button>
        <button type="button" class="button create-btn">Create ${itemName}</button>
      </div>
      <div class="new-item-result">
        <label>${itemName} Created - Copy Now!</label>
        <div class="token-copy-row">
          <input type="password" class="item-value" readonly />
          <button type="button" class="button outline copy-btn">${icon('copy')} Copy</button>
        </div>
        <p class="field-hint"><strong>Save this value!</strong> It will not be shown again.</p>
      </div>
    </div>
  `);

  const itemsList = container.querySelector('.items-list');

  const renderItem = (item) => {
    const expired = showExpiration && isExpired(item.expiration);
    const dates = [];
    if (item.created) dates.push(`Created ${formatDate(item.created)}`);
    if (showExpiration && item.expiration) {
      dates.push(`${expired ? 'Expired' : 'Expires'} ${formatDate(item.expiration)}`);
    }
    return `
      <div class="item-row ${expired ? 'expired' : ''}" data-id="${item.id}">
        <div class="item-info">
          <span class="item-icon">${icon(iconName)}</span>
          <span class="item-id">${item.id}</span>
          ${dates.length ? `<span class="item-dates">${dates.join(' · ')}</span>` : ''}
        </div>
        <div class="item-actions">
          ${expired ? '<span class="expired-label">Expired</span>' : ''}
          ${item.siteAccess ? '<span class="access-label" title="Grants access to the protected site">Site access</span>' : ''}
          <button type="button" class="icon-btn delete-btn" title="Delete">${icon('trash')}</button>
        </div>
      </div>
    `;
  };

  let currentItems = null;
  const loadItems = async () => {
    itemsList.classList.add('loading');
    itemsList.textContent = 'Loading...';
    currentItems = await fetchFn(orgValue, siteName);
    const items = currentItems || [];
    itemsList.classList.remove('loading');

    if (!currentItems) {
      itemsList.innerHTML = `<p class="empty-state">Failed to load ${itemNamePlural.toLowerCase()}</p>`;
      return;
    }

    if (items.length === 0) {
      itemsList.innerHTML = `<p class="empty-state">No ${itemNamePlural.toLowerCase()} configured</p>`;
      return;
    }

    itemsList.innerHTML = items.map(renderItem).join('');

    itemsList.querySelectorAll('.delete-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const row = btn.closest('.item-row');
        const itemId = row.dataset.id;
        const accessWarning = items.find((i) => i.id === itemId)?.siteAccess
          ? ' It grants site access: it will also be removed from the site\'s access settings, and anything using it (e.g. your CDN or test suite) will lose access.'
          : '';
        if (confirm(`Delete ${itemName.toLowerCase()} "${itemId}"?${accessWarning} This cannot be undone.`)) {
          btn.disabled = true;
          const success = await deleteFn(orgValue, siteName, itemId);
          if (success) {
            await loadItems();
            showToast(`${itemName} deleted successfully`, 'success');
          } else {
            await loadItems();
            showToast(`Failed to delete ${itemName.toLowerCase()}`, 'error');
          }
        }
      });
    });
  };

  loadItems();

  container.querySelector('.cancel-btn').addEventListener('click', () => dialog.close());

  if (onFormInit) onFormInit(container);

  const createForm = container.querySelector('.create-form');
  const resetCreateForm = () => {
    if (!createForm) return;
    createForm.querySelectorAll('input').forEach((input) => { input.value = ''; });
  };

  container.querySelector('.create-btn').addEventListener('click', async (e) => {
    const btn = e.target;
    btn.disabled = true;
    btn.textContent = 'Creating...';

    const body = getCreateBody ? getCreateBody(container, currentItems) : undefined;
    if (body === null) {
      btn.disabled = false;
      btn.textContent = `Create ${itemName}`;
      return;
    }
    const result = await createFn(orgValue, siteName, body);
    if (result?.value) {
      container.querySelector('.item-value').value = result.value;
      container.querySelector('.new-item-result').classList.add('visible');
      btn.setAttribute('aria-hidden', 'true');
      createForm?.setAttribute('aria-hidden', 'true');
      resetCreateForm();
      const closeBtn = container.querySelector('.cancel-btn');
      closeBtn.textContent = 'Done';
      closeBtn.classList.remove('outline');
      loadItems();
    } else if (result) {
      loadItems();
      resetCreateForm();
      btn.disabled = false;
      btn.textContent = `Create ${itemName}`;
      showToast(`${itemName} created successfully`, 'success');
    } else {
      btn.disabled = false;
      btn.textContent = 'Failed - Try Again';
    }
  });

  container.querySelector('.copy-btn').addEventListener('click', (e) => {
    navigator.clipboard.writeText(container.querySelector('.item-value').value);
    e.target.innerHTML = `${icon('check')} Copied!`;
  });

  showModal();
};

export const openSecretModal = (siteName, orgValue) => openManageItemsModal(siteName, orgValue, {
  title: 'Manage Secrets',
  itemName: 'Secret',
  itemNamePlural: 'Secrets',
  iconName: 'lock',
  fetchFn: async (org, site) => {
    const admin = await getAdminClient();
    const [secrets, configResp] = await Promise.all([
      fetchSiteSecrets(admin, org, site),
      executeAdminRequest(() => admin.config({ org, site }).read(), { org, site }),
    ]);
    if (!secrets) return null;
    const access = configResp?.ok ? ((await configResp.json()).access || {}) : {};
    const accessIds = getAccessSecretIds(access);
    return secrets.map((s) => ({ ...s, siteAccess: accessIds.includes(s.id) }));
  },
  createFn: async (org, site, body) => {
    const admin = await getAdminClient();
    return createSiteSecret(admin, org, site, body?.name, body?.value);
  },
  deleteFn: async (org, site, secretId) => {
    const admin = await getAdminClient();
    const coords = { org, site };
    const siteHandle = admin.config(coords);
    const readResp = await executeAdminRequest(() => siteHandle.read(), coords);
    if (!readResp?.ok) return false;
    const siteConfig = await readResp.json();
    if (getAccessSecretIds(siteConfig.access).includes(secretId)) {
      siteConfig.access = removeAccessSecretId(siteConfig.access, secretId);
      const writeResp = await executeAdminRequest(
        () => siteHandle.update(JSON.stringify(siteConfig)),
        coords,
      );
      if (!writeResp?.ok) return false;
    }
    const handle = siteHandle.select(`secrets/${encodeURIComponent(secretId)}.json`);
    const resp = await executeAdminRequest(() => handle.remove(), coords);
    return resp?.ok ?? false;
  },
  showExpiration: false,
  introHtml: `
    <p class="field-hint manage-intro">Secrets do not grant site access on their own.
      To give a CDN or test suite access to a protected site, use <strong>Authentication &rarr; Access Tokens</strong>.</p>
  `,
  formHtml: `
    <div class="form-field">
      <label for="secret-name">Name (optional)</label>
      <input type="text" id="secret-name" placeholder="e.g. my-secret-name" pattern="[a-z0-9_\\-]+" />
      <p class="field-hint">Lowercase letters, numbers, hyphens, and underscores. Leave blank to generate one.</p>
      <p class="field-error secret-name-error"></p>
    </div>
    <details class="secret-value-details">
      <summary>Use a value from an external service</summary>
      <div class="form-field">
        <label for="secret-value">Secret Value</label>
        <input type="password" id="secret-value" placeholder="e.g. secret from external service" />
        <p class="field-hint">Requires a name. Leave empty to have a value generated.
          See <a href="https://www.aem.live/docs/admin.html#tag/siteConfig/operation/createSiteSecret">create site secret docs</a>.</p>
      </div>
    </details>
  `,
  onFormInit: (el) => {
    const nameInput = el.querySelector('#secret-name');
    const nameError = el.querySelector('.secret-name-error');
    nameInput.addEventListener('input', () => nameError.classList.remove('visible'));
  },
  getCreateBody: (el, existing) => {
    const nameInput = el.querySelector('#secret-name');
    const valueInput = el.querySelector('#secret-value');
    const nameError = el.querySelector('.secret-name-error');
    const name = nameInput.value.trim();
    const value = valueInput.value.trim();
    const showNameError = (msg) => {
      nameError.textContent = msg;
      nameError.classList.add('visible');
      nameInput.focus();
    };
    if (value && !name) {
      showNameError('Name is required when a value is provided');
      return null;
    }
    const error = validateSecretName(name, existing?.map((s) => s.id) ?? null);
    if (error) {
      showNameError(error);
      return null;
    }
    nameError.classList.remove('visible');
    const body = {};
    if (name) body.name = name;
    if (value) body.value = value;
    return Object.keys(body).length ? body : undefined;
  },
});

const API_KEY_ROLES = [
  { id: 'author', label: 'Author', description: 'Read/write content' },
  { id: 'publish', label: 'Publish', description: 'Preview, publish, and unpublish content' },
  { id: 'admin', label: 'Admin', description: 'Full access' },
];

export const openApiKeyModal = (siteName, orgValue) => openManageItemsModal(siteName, orgValue, {
  title: 'Manage API Keys',
  itemName: 'API Key',
  itemNamePlural: 'API Keys',
  iconName: 'key',
  fetchFn: async (org, site) => {
    const admin = await getAdminClient();
    const resp = await executeAdminRequest(
      () => admin.config({ org, site }).select('apiKeys.json').read(),
      { org, site },
    );
    if (resp?.ok) {
      const data = await resp.json();
      return Object.entries(data).map(([id, val]) => ({ id, ...val }));
    }
    if (resp?.status === 404) return [];
    return null;
  },
  createFn: async (org, site, body) => {
    const admin = await getAdminClient();
    const resp = await executeAdminRequest(
      () => admin.config({ org, site }).select('apiKeys.json').update(body ? JSON.stringify(body) : null),
      { org, site },
    );
    return resp?.ok ? resp.json() : null;
  },
  deleteFn: async (org, site, keyId) => {
    const admin = await getAdminClient();
    const handle = admin.config({ org, site })
      .select(`apiKeys/${encodeURIComponent(keyId)}.json`);
    const resp = await executeAdminRequest(() => handle.remove(), { org, site });
    return resp?.ok ?? false;
  },
  showExpiration: true,
  formHtml: `
    <div class="form-field">
      <label for="apikey-description">Description (optional)</label>
      <input type="text" id="apikey-description" placeholder="e.g. CI/CD pipeline key" />
    </div>
    <div class="form-field">
      <label for="apikey-role">Role</label>
      <select id="apikey-role">
        ${API_KEY_ROLES.map((r) => `<option value="${r.id}"${r.id === 'admin' ? ' selected' : ''}>${r.label}</option>`).join('')}
      </select>
      <p class="field-hint role-hint">${API_KEY_ROLES.find((r) => r.id === 'admin').description}</p>
    </div>
  `,
  onFormInit: (el) => {
    const roleSelect = el.querySelector('#apikey-role');
    const roleHint = el.querySelector('.role-hint');
    roleSelect.addEventListener('change', () => {
      const role = API_KEY_ROLES.find((r) => r.id === roleSelect.value);
      roleHint.textContent = role?.description ?? '';
    });
  },
  getCreateBody: (el) => {
    const body = { roles: [el.querySelector('#apikey-role').value] };
    const desc = el.querySelector('#apikey-description').value.trim();
    if (desc) body.description = desc;
    return body;
  },
});

export const openAddSiteModal = async (
  orgValue,
  defaultCode = '',
  defaultContent = '',
  logFn = null,
  byogitDefaults = null,
  contentSourceType = '',
  defaultOverlay = '',
) => {
  const isByogit = !!byogitDefaults;
  const byogitOwner = escapeHtml(byogitDefaults?.owner || '');
  const byogitRepo = escapeHtml(byogitDefaults?.repo || '');

  const { dialog, container, showModal } = await setupModal('add-site-modal', `
    <div class="site-modal-header">
      <h2>Add New Site</h2>
    </div>
    <form class="add-site-form">
      <div class="form-field">
        <label for="new-site-name">Site Name <span class="label-preview">(Domain Preview: <code><span class="label-domain"></span>.aem.page</code>)</span></label>
        <input type="text" id="new-site-name" required placeholder="my-site" pattern="[a-z0-9-]+" />
        <p class="field-hint">Lowercase letters, numbers, and hyphens only</p>
        <p class="field-error" role="alert" aria-hidden="true"></p>
        <p class="field-warning" aria-live="polite" aria-hidden="true"></p>
      </div>
      <fieldset class="source-section">
        <legend>Code</legend>
        <div class="form-field code-url-field"${isByogit ? ' aria-hidden="true"' : ''}>
          <label for="new-site-code">GitHub Repository URL</label>
          <input type="url" id="new-site-code" ${isByogit ? '' : 'required '}value="${defaultCode}"
                 placeholder="https://github.com/owner/repo" />
        </div>
        <div class="form-field byogit-toggle">
          <label class="checkbox-label">
            <input type="checkbox" id="new-site-byogit"${isByogit ? ' checked' : ''} />
            Bring Your Own Git
          </label>
          <p class="field-hint">Use an external repository via Cloud Manager.
            <a href="https://www.aem.live/developer/byo-git" target="_blank" rel="noopener noreferrer">Learn more</a></p>
        </div>
        <div class="byogit-fields"${isByogit ? '' : ' aria-hidden="true"'}>
          <div class="form-field">
            <label for="new-site-byogit-owner">Owner</label>
            <input type="text" id="new-site-byogit-owner" placeholder="program ID"
                   ${isByogit ? 'required ' : ''}value="${byogitOwner}" />
          </div>
          <div class="form-field">
            <label for="new-site-byogit-repo">Repo</label>
            <input type="text" id="new-site-byogit-repo" placeholder="repository-id"
                   ${isByogit ? 'required ' : ''}value="${byogitRepo}" />
          </div>
        </div>
      </fieldset>
      <fieldset class="source-section">
        <legend>Content</legend>
        <div class="form-field content-url-field">
          <label for="new-site-content">Content Source URL</label>
          <input type="url" id="new-site-content" required value="${defaultContent}"
                 placeholder="DA, SharePoint or Google Drive URL" />
        </div>
        <div class="form-field">
          <label class="checkbox-label">
            <input type="checkbox" class="content-sourcebus" />
            Built-in (api.aem.live)
          </label>
          <p class="field-hint">No content source URL is required.</p>
        </div>
      </fieldset>
      <div class="form-field overlay-toggle"${defaultOverlay ? ' aria-hidden="true"' : ''}>
        <label class="checkbox-label">
          <input type="checkbox" class="overlay-enabled" aria-controls="new-site-overlay-fields" />
          Add overlay
        </label>
      </div>
      <fieldset class="source-section overlay-fields" id="new-site-overlay-fields">
        <legend>Overlay</legend>
        <div class="form-field">
          <label for="new-site-overlay">Overlay URL (optional)</label>
          <input type="url" id="new-site-overlay" value="${escapeHtml(defaultOverlay)}" placeholder="https://..." />
          <p class="field-hint">Overlay content sources must be BYOM.
            <a href="https://www.aem.live/developer/byom#setup-byom-as-content-overlay" target="_blank" rel="noopener noreferrer">Learn more</a></p>
        </div>
      </fieldset>
      <div class="form-actions">
        <button type="button" class="button outline cancel-btn">Cancel</button>
        <button type="submit" class="button create-btn">Create Site</button>
      </div>
    </form>
    <div class="byogit-secret-step" aria-hidden="true">
      <div class="site-modal-header">
        <h2>Complete BYO Git Setup</h2>
        <p class="site-name"></p>
      </div>
      <p class="field-hint byogit-secret-hint">Enter the secret provided by Cloud Manager to complete the setup.
        <a href="https://www.aem.live/developer/byo-git#configure-your-aem-site-to-use-cloud-manager" target="_blank" rel="noopener noreferrer">Learn more</a></p>
      <div class="form-field">
        <label for="byogit-secret-value">Cloud Manager Secret (cm-byog)</label>
        <input type="password" id="byogit-secret-value" placeholder="Secret from Cloud Manager" />
      </div>
      <div class="form-actions">
        <button type="button" class="button outline skip-secret-btn">Skip</button>
        <button type="button" class="button save-secret-btn">Save Secret</button>
      </div>
    </div>
  `);

  container.querySelector('.cancel-btn').addEventListener('click', () => dialog.close());

  const sourcebusCheckbox = setupContentSourceFields(container, contentSourceType);
  const overlayInput = setupOverlayFields(container, defaultOverlay);
  const byogitCheckbox = container.querySelector('#new-site-byogit');
  const codeUrlField = container.querySelector('.code-url-field');
  const byogitFieldsEl = container.querySelector('.byogit-fields');
  const codeInput = container.querySelector('#new-site-code');
  const byogitOwnerInput = container.querySelector('#new-site-byogit-owner');
  const byogitRepoInput = container.querySelector('#new-site-byogit-repo');

  const siteNameInput = container.querySelector('#new-site-name');
  const hintEl = siteNameInput.parentElement.querySelector('.field-hint');
  const warningEl = container.querySelector('.field-warning');
  const errorEl = container.querySelector('.field-error');
  const labelPreviewEl = siteNameInput.parentElement.querySelector('.label-preview');
  const labelDomainEl = labelPreviewEl.querySelector('.label-domain');
  const createBtn = container.querySelector('.create-btn');
  const setMessage = (el, html) => {
    if (html) {
      el.innerHTML = html;
      el.setAttribute('aria-hidden', 'false');
    } else {
      el.textContent = '';
      el.setAttribute('aria-hidden', 'true');
    }
  };
  const validateSiteName = () => {
    const candidate = siteNameInput.value.trim();
    let error = '';
    let warning = '';
    if (candidate && !SITE_NAME_PATTERN.test(candidate)) {
      error = 'Site names may only contain lowercase letters, numbers, and single hyphens, and cannot start with a hyphen.';
    } else if (candidate) {
      const length = mainHostnameLength(candidate, orgValue);
      if (length > MAX_HOSTNAME_LENGTH) {
        error = 'This site name exceeds the domain label limit.';
      } else if (length > WARN_HOSTNAME_LENGTH) {
        const branchMax = maxBranchLength(candidate, orgValue);
        warning = `Warning: This site name will leave only ${branchMax} characters for branch names (4 characters minimum to accommodate <code>main</code>).`;
      }
    }
    setMessage(errorEl, error);
    setMessage(warningEl, warning);
    hintEl.setAttribute('aria-hidden', error || warning ? 'true' : 'false');
    const previewSite = candidate || siteNameInput.placeholder || 'my-site';
    labelDomainEl.textContent = `main--${previewSite}--${orgValue}`;
    labelPreviewEl.classList.toggle('error', !!error);
    labelPreviewEl.classList.toggle('warning', !!warning);
    createBtn.disabled = !candidate || !!error;
  };
  siteNameInput.addEventListener('input', validateSiteName);
  validateSiteName();

  byogitCheckbox.addEventListener('change', () => {
    const { checked } = byogitCheckbox;
    if (checked) {
      codeUrlField.setAttribute('aria-hidden', 'true');
      byogitFieldsEl.removeAttribute('aria-hidden');
      codeInput.removeAttribute('required');
      byogitOwnerInput.setAttribute('required', '');
      byogitRepoInput.setAttribute('required', '');
    } else {
      codeUrlField.removeAttribute('aria-hidden');
      byogitFieldsEl.setAttribute('aria-hidden', 'true');
      codeInput.setAttribute('required', '');
      byogitOwnerInput.removeAttribute('required');
      byogitRepoInput.removeAttribute('required');
    }
  });

  const secretStep = container.querySelector('.byogit-secret-step');
  let createdSiteName = '';

  secretStep.querySelector('.skip-secret-btn').addEventListener('click', () => dialog.close());
  secretStep.querySelector('.save-secret-btn').addEventListener('click', async () => {
    const admin = await getAdminClient();
    const secretValue = secretStep.querySelector('#byogit-secret-value').value.trim();
    if (!secretValue) return;
    const btn = secretStep.querySelector('.save-secret-btn');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    const secretHandle = admin.config({ org: orgValue, site: createdSiteName })
      .select('secrets/cm-byog.json');
    const secretResult = await executeAdminRequest(
      () => secretHandle.update(JSON.stringify({ value: secretValue })),
      { org: orgValue, site: createdSiteName },
    );
    logResult(logFn, secretResult);
    let saved = null;
    if (secretResult?.ok) {
      try { saved = await secretResult.json(); } catch { saved = { id: 'cm-byog' }; }
    }
    if (saved) {
      btn.textContent = 'Saved!';
      showToast('Cloud Manager secret saved', 'success');
      setTimeout(() => dialog.close(), 1000);
    } else {
      btn.disabled = false;
      btn.textContent = 'Failed - Try Again';
    }
  });

  container.querySelector('.add-site-form').addEventListener('submit', async (e) => {
    e.preventDefault();

    const siteName = container.querySelector('#new-site-name').value.trim();
    const codeUrl = codeInput.value.trim();
    const contentUrl = container.querySelector('#new-site-content').value.trim();

    if (siteName.endsWith('-')) {
      setMessage(errorEl, 'Site names cannot end with a hyphen.');
      setMessage(warningEl, '');
      hintEl.setAttribute('aria-hidden', 'true');
      return;
    }

    if (document.querySelector(`.site-card[data-site="${CSS.escape(siteName)}"]`)) {
      setMessage(errorEl, `A site named <code>${escapeHtml(siteName)}</code> already exists.`);
      setMessage(warningEl, '');
      hintEl.setAttribute('aria-hidden', 'true');
      return;
    }

    let byogit = null;
    if (byogitCheckbox.checked) {
      byogit = {
        owner: byogitOwnerInput.value.trim(),
        repo: byogitRepoInput.value.trim(),
      };
    }

    createBtn.disabled = true;
    createBtn.innerHTML = 'Creating... <i class="symbol symbol-loading"></i>';

    const onCreated = byogit ? () => {} : () => dialog.close();
    const success = await saveSiteAndRefresh(
      orgValue,
      siteName,
      codeUrl,
      contentUrl,
      {},
      onCreated,
      logFn,
      'add',
      byogit,
      sourcebusCheckbox.checked ? 'sourcebus' : '',
      overlayInput.disabled ? '' : overlayInput.value.trim(),
    );

    if (success && byogit) {
      createdSiteName = siteName;
      container.querySelector(':scope > .site-modal-header').setAttribute('aria-hidden', 'true');
      container.querySelector('.add-site-form').setAttribute('aria-hidden', 'true');
      secretStep.querySelector('.site-name').textContent = siteName;
      secretStep.removeAttribute('aria-hidden');
    } else if (!success) {
      createBtn.disabled = false;
      createBtn.textContent = 'Create Site';
    }
  });

  showModal();
};

const fetchSiteWebhooks = async (admin, org, site) => {
  const resp = await executeAdminRequest(
    () => admin.config({ org, site }).select('webhooks.json').read(),
    { org, site },
  );
  if (resp?.ok) return { webhooks: normalizeWebhooks(await resp.json()) };
  if (resp?.status === 404) return { webhooks: [] };
  return resp ? { error: `HTTP ${resp.status}${resp.headers?.get?.('x-error') ? `: ${resp.headers.get('x-error')}` : ''}` } : null;
};

export const openWebhookModal = async (siteName, orgValue) => {
  const { dialog, container, showModal } = await setupModal('manage-modal webhook-modal', `
    <div class="site-modal-header">
      <h2>Manage Webhooks</h2>
      <p class="site-name">${escapeHtml(siteName)}</p>
    </div>
    <p class="field-hint manage-intro">A site can have up to ${MAX_WEBHOOKS} webhooks. Each is invoked with its secret when content changes.</p>
    <div class="existing-items">
      <h4>Current Webhooks</h4>
      <div class="items-list loading">Loading...</div>
    </div>
    <div class="add-new-section">
      <h4 class="webhook-form-title">Add Webhook</h4>
      <div class="create-form">
        <div class="form-field">
          <label for="webhook-url">URL</label>
          <input type="url" id="webhook-url" placeholder="https://example.com/hook" />
          <p class="field-error webhook-url-error"></p>
        </div>
        <div class="form-field">
          <label for="webhook-secret">Secret (optional)</label>
          <select id="webhook-secret"><option value="">None</option></select>
          <p class="field-hint">Secrets are managed in Manage Secrets.</p>
        </div>
      </div>
      <p class="field-hint webhook-limit-hint" hidden>Maximum of ${MAX_WEBHOOKS} webhooks reached. Delete one to add another.</p>
      <div class="section-actions">
        <button type="button" class="button outline cancel-btn">Close</button>
        <button type="button" class="button outline reset-btn" hidden>Cancel Edit</button>
        <button type="button" class="button save-btn">Add Webhook</button>
      </div>
    </div>
  `);

  const coords = { org: orgValue, site: siteName };
  const admin = await getAdminClient();
  const itemsList = container.querySelector('.items-list');
  const urlInput = container.querySelector('#webhook-url');
  const urlError = container.querySelector('.webhook-url-error');
  const secretSelect = container.querySelector('#webhook-secret');
  const saveBtn = container.querySelector('.save-btn');
  const resetBtn = container.querySelector('.reset-btn');
  const limitHint = container.querySelector('.webhook-limit-hint');
  const formTitle = container.querySelector('.webhook-form-title');
  let webhooks = [];
  let secrets = [];
  let editing = null;

  const syncForm = () => {
    const ids = secrets.map((s) => s.id);
    if (editing?.secretId && !ids.includes(editing.secretId)) ids.push(editing.secretId);
    secretSelect.innerHTML = `<option value="">None</option>${ids.map((id) => `<option value="${escapeHtml(id)}">${escapeHtml(id)}</option>`).join('')}`;
    secretSelect.value = editing?.secretId || '';
    urlInput.value = editing?.url || '';
    urlError.classList.remove('visible');
    formTitle.textContent = editing ? 'Edit Webhook' : 'Add Webhook';
    saveBtn.textContent = editing ? 'Save Webhook' : 'Add Webhook';
    resetBtn.hidden = !editing;
    const full = !editing && !canAddWebhook(webhooks.length);
    saveBtn.disabled = full;
    urlInput.disabled = full;
    secretSelect.disabled = full;
    limitHint.hidden = !full;
  };

  const render = () => {
    itemsList.classList.remove('loading');
    if (!webhooks.length) {
      itemsList.innerHTML = '<p class="empty-state">No webhooks configured</p>';
      return;
    }
    const secretIds = secrets.map((s) => s.id);
    itemsList.innerHTML = webhooks.map((w) => {
      let secretLabel = '';
      if (w.secretId) {
        const missing = !secretIds.includes(w.secretId);
        secretLabel = `<span class="item-dates">Secret: ${escapeHtml(w.secretId)}${missing ? ' (missing)' : ''}</span>`;
      }
      return `
      <div class="item-row" data-id="${escapeHtml(w.id)}">
        <div class="item-info">
          <span class="item-icon">${icon('redirect')}</span>
          <span class="item-id">${escapeHtml(w.url)}</span>
          ${secretLabel}
        </div>
        <div class="item-actions">
          <button type="button" class="icon-btn edit-btn" title="Edit" aria-label="Edit webhook">${icon('edit')}</button>
          <button type="button" class="icon-btn delete-btn" title="Delete" aria-label="Delete webhook">${icon('trash')}</button>
        </div>
      </div>`;
    }).join('');
  };

  const refresh = () => {
    render();
    syncForm();
  };

  const load = async () => {
    const [result, secretList] = await Promise.all([
      fetchSiteWebhooks(admin, orgValue, siteName),
      fetchSiteSecrets(admin, orgValue, siteName),
    ]);
    secrets = secretList || [];
    if (!result || result.error) {
      itemsList.classList.remove('loading');
      itemsList.innerHTML = `<p class="empty-state">Failed to load webhooks${result?.error ? ` (${escapeHtml(result.error)})` : ''}</p>`;
      return;
    }
    webhooks = result.webhooks;
    refresh();
  };

  itemsList.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    const row = btn?.closest('.item-row');
    const webhook = webhooks.find((w) => w.id === row?.dataset.id);
    if (!webhook) return;
    if (btn.classList.contains('edit-btn')) {
      editing = webhook;
      syncForm();
      urlInput.focus();
      return;
    }
    if (btn.classList.contains('delete-btn')) {
      if (!confirm(`Delete webhook "${webhook.url}"? This cannot be undone.`)) return;
      btn.disabled = true;
      const resp = await executeAdminRequest(
        () => admin.config(coords).select(`webhooks/${encodeURIComponent(webhook.id)}.json`).remove(),
        coords,
      );
      if (resp?.ok) {
        webhooks = webhooks.filter((w) => w.id !== webhook.id);
        if (editing?.id === webhook.id) editing = null;
        refresh();
        showToast('Webhook deleted successfully', 'success');
      } else {
        btn.disabled = false;
        showToast('Failed to delete webhook', 'error');
      }
    }
  });

  urlInput.addEventListener('input', () => urlError.classList.remove('visible'));

  resetBtn.addEventListener('click', () => {
    editing = null;
    syncForm();
  });

  saveBtn.addEventListener('click', async () => {
    const error = validateWebhookUrl(urlInput.value);
    if (error) {
      urlError.textContent = error;
      urlError.classList.add('visible');
      urlInput.focus();
      return;
    }
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    const body = buildWebhookBody({ url: urlInput.value, secretId: secretSelect.value });
    const path = editing ? `webhooks/${encodeURIComponent(editing.id)}.json` : 'webhooks.json';
    const resp = await executeAdminRequest(
      () => admin.config(coords).select(path).update(JSON.stringify(body)),
      coords,
    );
    saveBtn.textContent = label;
    if (resp?.ok) {
      let data = null;
      try { data = await resp.json(); } catch { /* no body */ }
      if (editing) {
        const { id } = editing;
        webhooks = webhooks.map((w) => (w.id === id ? { id, url: body.url, secretId: body.secretId || '' } : w));
        editing = null;
        refresh();
        showToast('Webhook saved successfully', 'success');
      } else {
        const id = typeof data?.id === 'string' ? data.id : '';
        webhooks = [...webhooks, { id, url: body.url, secretId: body.secretId || '' }];
        // Re-read so ids/state reflect the server when the create response has no id.
        if (!id) await load(); else refresh();
        showToast('Webhook saved successfully', 'success');
      }
    } else {
      saveBtn.disabled = false;
      showToast('Failed to save webhook', 'error');
    }
  });

  container.querySelector('.cancel-btn').addEventListener('click', () => dialog.close());

  load();
  showModal();
};
