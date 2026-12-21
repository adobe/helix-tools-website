import { registerToolReady } from '../../scripts/scripts.js';
import { initConfigField } from '../../utils/config/config.js';
import { logResponse } from '../../blocks/console/console.js';
import { loadIcon, icon, showToast } from '../../utils/card-ui/card-ui.js';
import { getAdminClientForOrg, getAdminClientForSite } from '../../scripts/admin-compat.js';
import {
  readOrgConfig, readSiteAccess, readSiteContent, readSiteAggregated, writeSiteAccess,
  updateOrgUser, removeOrgUser, addOrgUser, readProfileAccess,
} from './api.js';
import getInheritedUsers from './inherited.js';
import { AuthMode } from '../../utils/admin-request.js';
import {
  parseUsersFromAccessConfig, buildAccessConfig, supportsImsGroups, isImsGroup,
} from '../../utils/users/users.js';
import { createUserRow, collectUsers, userRowErrors } from '../../utils/users/user-row.js';
import { ROLES, ROLE_DESCRIPTIONS } from '../../utils/roles/roles.js';
import {
  aclError, buildAclConfig, normalizeRuleName, parseAclPaths,
} from './acl.js';
import {
  collectPermissionGrants, consolidatePermissionGrants, matchPermissionGrants,
} from './permissions.js';

const adminForm = document.getElementById('admin-form');
const site = document.getElementById('site');
const org = document.getElementById('org');
const consoleBlock = document.querySelector('.console');
const usersContainer = document.getElementById('permissions-container');
const testPermissionsBtn = document.getElementById('test-permissions');
let actionMenuId = 0;
let permissionTableObserver;
// `client` is pinned until the next load: edits to the form inputs don't retarget requests.
const accessConfig = {
  type: 'org', users: [], originalSiteAccess: {}, client: null, imsGroups: true,
};

const log = (res) => logResponse(
  consoleBlock,
  res.status,
  [res.request.method, res.request.url, res.error],
);

const getOrgConfig = (client) => readOrgConfig(client, log);
const getSiteAccessConfig = (client) => readSiteAccess(client, log);

async function updateSiteAccess() {
  const { originalSiteAccess, users, client } = accessConfig;
  const config = buildAccessConfig(originalSiteAccess, users);
  const success = await writeSiteAccess(client, log, config);
  if (success) accessConfig.originalSiteAccess = config;
  return success;
}

const updateOrgUserRoles = (user) => updateOrgUser(accessConfig.client, log, user);

async function deleteUserFromSite(user) {
  const snapshot = accessConfig.users;
  accessConfig.users = accessConfig.users.filter((u) => u.email !== user.email);
  try {
    const ok = await updateSiteAccess();
    if (!ok) accessConfig.users = snapshot;
    return ok;
  } catch (error) {
    accessConfig.users = snapshot;
    throw error;
  }
}

const deleteUserFromOrg = (user) => removeOrgUser(accessConfig.client, log, user);

async function addUsersToSite(users) {
  const snapshot = [...accessConfig.users];
  users.forEach((u) => accessConfig.users.push(u));
  try {
    const ok = await updateSiteAccess();
    if (!ok) accessConfig.users = snapshot;
    return ok ? users.length : 0;
  } catch (err) {
    accessConfig.users = snapshot;
    throw err;
  }
}

async function addUsersToOrg(users) {
  let added = 0;
  const { client } = accessConfig;
  try {
    await users.reduce(async (prevPromise, user) => {
      await prevPromise;
      if (await addOrgUser(client, log, user)) {
        added += 1;
        accessConfig.users.push(user);
      } else {
        throw new Error(`Failed to add ${user.email}`);
      }
    }, Promise.resolve());
  } catch (err) {
    err.addedCount = added;
    throw err;
  }
  return added;
}

async function updateSiteUserRoles(user) {
  const existingUser = accessConfig.users.find((u) => u.email === user.email);
  if (existingUser) {
    existingUser.roles = user.roles;
  }
  return updateSiteAccess();
}

function createRolesReference() {
  const link = document.createElement('a');
  link.href = 'https://www.aem.live/docs/roles-permissions#roles';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'roles-reference-link';
  link.textContent = 'Learn more about roles';
  return link;
}

function showModalError(dialog, message) {
  let banner = dialog.querySelector('.modal-error');
  if (!banner) {
    banner = document.createElement('div');
    banner.className = 'modal-error';
    banner.setAttribute('role', 'alert');
    const footer = dialog.querySelector('.modal-footer');
    footer.parentNode.insertBefore(banner, footer);
  }
  banner.textContent = message;
  banner.hidden = false;
}

function clearModalError(dialog) {
  const banner = dialog.querySelector('.modal-error');
  if (banner) banner.hidden = true;
}

function showConfirmDialog(message) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'permission-admin-modal confirm-dialog';
    dlg.setAttribute('aria-label', 'Confirmation');
    const body = document.createElement('div');
    body.className = 'modal-body';
    const msg = document.createElement('p');
    msg.textContent = message;
    body.appendChild(msg);
    const footer = document.createElement('div');
    footer.className = 'modal-footer';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'button outline';
    cancelBtn.textContent = 'Cancel';
    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'button';
    confirmBtn.textContent = 'Discard';
    footer.appendChild(cancelBtn);
    footer.appendChild(confirmBtn);
    dlg.appendChild(body);
    dlg.appendChild(footer);
    document.body.appendChild(dlg);
    dlg.showModal();
    const close = (result) => { dlg.close(); dlg.remove(); resolve(result); };
    cancelBtn.addEventListener('click', () => close(false));
    confirmBtn.addEventListener('click', () => close(true));
    dlg.addEventListener('cancel', () => close(false));
  });
}

function createModal(titleText, saveText = 'Save') {
  const dialog = document.createElement('dialog');
  dialog.className = 'permission-admin-modal';
  const content = document.createElement('div');
  content.className = 'modal-content';
  const headerDiv = document.createElement('div');
  headerDiv.className = 'modal-header';
  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = titleText;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '\u00D7';
  headerDiv.appendChild(title);
  headerDiv.appendChild(closeBtn);
  const bodyDiv = document.createElement('div');
  bodyDiv.className = 'modal-body';
  const footerDiv = document.createElement('div');
  footerDiv.className = 'modal-footer';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'button outline cancel-btn';
  cancelBtn.textContent = 'Cancel';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.setAttribute('form', 'permission-admin-modal-form');
  saveBtn.className = 'button save-btn';
  saveBtn.textContent = saveText;
  footerDiv.appendChild(cancelBtn);
  footerDiv.appendChild(saveBtn);
  content.appendChild(headerDiv);
  content.appendChild(bodyDiv);
  content.appendChild(footerDiv);
  dialog.appendChild(content);

  let confirmClose = null;
  let closing = false;
  const closeModal = async () => {
    if (closing) return;
    if (confirmClose) {
      closing = true;
      const allowed = await confirmClose();
      closing = false;
      if (!allowed) return;
    }
    dialog.close();
    dialog.remove();
  };

  dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeModal(); });
  closeBtn.addEventListener('click', closeModal);
  cancelBtn.addEventListener('click', closeModal);
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const { clientX, clientY } = e;
    if (clientX < rect.left || clientX > rect.right
        || clientY < rect.top || clientY > rect.bottom) {
      closeModal();
    }
  });

  document.body.appendChild(dialog);
  dialog.showModal();

  return {
    dialog,
    content,
    bodyDiv,
    footerDiv,
    saveBtn,
    closeModal,
    setConfirmClose: (fn) => { confirmClose = fn; },
  };
}

async function deletePermission(name, button, remove, onSuccess = () => {}, onError = (message) => showToast(message, 'error')) {
  // eslint-disable-next-line no-alert
  const confirmation = prompt(`To confirm deletion, enter: ${name}`);
  if (confirmation === null) return;
  if (confirmation.trim() !== name) {
    onError('Entry did not match');
    return;
  }
  button.disabled = true;
  try {
    if (!await remove()) {
      onError('Failed to delete permission. Check the console and try again.');
      return;
    }
    onSuccess();
    showToast('Permission deleted');
    adminForm.dispatchEvent(new Event('submit'));
  } catch (error) {
    onError(`Failed to delete permission: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function removeRule(name) {
  const config = buildAclConfig(accessConfig.originalSiteAccess, name, null);
  const ok = await writeSiteAccess(accessConfig.client, log, config);
  if (ok) accessConfig.originalSiteAccess = config;
  return ok;
}

function supportsHelix6() {
  return accessConfig.client.config().url.startsWith('https://api.aem.live/');
}

function supportsPathRules() {
  return accessConfig.type === 'site' && supportsHelix6();
}

function getPermissionRoles() {
  const roles = [...ROLES.filter((role) => role !== 'config'), 'config'];
  if (supportsHelix6()) roles.splice(1, 0, 'view');
  return roles;
}

function openPermissionModal({ user, originalName } = {}) {
  const acls = accessConfig.originalSiteAccess.admin?.acl || {};
  const entry = originalName !== undefined ? acls[originalName] : null;
  const editing = !!(user || entry);
  const title = editing ? `Edit Permissions: ${user ? user.email : originalName}` : 'Add Permission';
  const {
    dialog, bodyDiv, footerDiv, saveBtn, closeModal, setConfirmClose,
  } = createModal(title);
  dialog.setAttribute('aria-label', title);
  let siteWide;
  if (!editing && supportsPathRules()) {
    const label = document.createElement('label');
    label.className = 'site-wide-toggle';
    siteWide = document.createElement('input');
    siteWide.type = 'checkbox';
    siteWide.id = 'permission-site-wide';
    siteWide.setAttribute('aria-controls', 'permission-path-fields');
    siteWide.checked = true;
    label.append(siteWide, 'site-wide');
    dialog.querySelector('.modal-close').before(label);
  }
  const isPathRule = () => !!entry || !!(siteWide && !siteWide.checked);
  const form = document.createElement('form');
  form.id = 'permission-admin-modal-form';
  form.noValidate = true;
  const rules = [];
  const addAnotherRuleBtn = document.createElement('button');
  addAnotherRuleBtn.type = 'button';
  addAnotherRuleBtn.className = 'button outline add-another-rule-btn';
  addAnotherRuleBtn.textContent = '+ Add Another Rule';
  addAnotherRuleBtn.hidden = true;
  const ruleSeparator = document.createElement('hr');
  ruleSeparator.className = 'add-rule-separator';
  ruleSeparator.hidden = true;
  form.append(ruleSeparator, addAnotherRuleBtn);
  const updateSaveLabel = () => {
    if (saveBtn.disabled) return;
    if (editing) saveBtn.textContent = 'Save';
    else {
      const activeRules = isPathRule() ? rules : rules.slice(0, 1);
      const count = activeRules.reduce((total, rule) => total + rule.users.children.length, 0);
      const addTitle = `Add Permission${count > 1 ? 's' : ''}`;
      dialog.querySelector('.modal-title').textContent = addTitle;
      dialog.setAttribute('aria-label', addTitle);
      saveBtn.textContent = count > 1 ? `Add ${count} Permissions` : addTitle;
    }
  };
  let ruleId = 0;
  const addRule = () => {
    ruleId += 1;
    const suffix = ruleId === 1 ? '' : `-${ruleId}`;
    const element = document.createElement('div');
    element.className = 'permission-rule';
    element.innerHTML = `
    <div id="permission-path-fields${suffix}" class="path-fields" hidden>
    <div class="form-field">
      <div class="rule-heading">
        <label for="acl-name${suffix}">Rule name</label>
      </div>
      <input id="acl-name${suffix}" required aria-describedby="acl-name-hint${suffix}">
      <p class="field-hint" id="acl-name-hint${suffix}">Lowercase letters, numbers, hyphens and underscores.</p>
    </div>
    <div class="form-field">
      <label for="acl-paths${suffix}">Paths</label>
      <textarea id="acl-paths${suffix}" rows="4" placeholder="/**" required aria-describedby="acl-paths-hint${suffix}"></textarea>
      <div class="field-hint" id="acl-paths-hint${suffix}">
        One path or glob pattern per line.
        <details>
          <summary>Show examples</summary>
          <ul>
            <li><code>/en</code> matches only the /en page.</li>
            <li><code>/en/*</code> matches the direct children of the /en/ folder.</li>
            <li><code>/en/**</code> matches all descendants of the /en/ folder.</li>
            <li><code>/en(/**)?</code> matches the page /en and all descendants of the /en/ folder.</li>
          </ul>
        </details>
      </div>
    </div>
    </div>
    <fieldset class="acl-users">
      <legend>User/Group and roles</legend>
      <div class="user-entries"></div>
      <button type="button" class="button outline add-another-btn">+ Add Another Permission</button>
    </fieldset>`;
    const nameInput = element.querySelector('.path-fields input');
    const pathsInput = element.querySelector('.path-fields textarea');
    const users = element.querySelector('.user-entries');
    const rule = {
      element, nameInput, pathsInput, users,
    };
    const names = new Set([...Object.keys(acls), ...rules.map((item) => item.nameInput.value)]);
    let number = Object.keys(acls).length + rules.length + 1;
    while (names.has(`rule-${number}`)) number += 1;
    nameInput.value = originalName || `rule-${number}`;
    pathsInput.value = entry?.paths.join('\n') || '';
    nameInput.addEventListener('input', () => {
      const { value } = nameInput;
      const normalized = normalizeRuleName(value);
      if (normalized !== value) {
        const start = normalizeRuleName(value.slice(0, nameInput.selectionStart)).length;
        const end = normalizeRuleName(value.slice(0, nameInput.selectionEnd)).length;
        nameInput.value = normalized;
        nameInput.setSelectionRange(start, end);
      }
    });
    const examples = element.querySelector('details');
    examples.addEventListener('toggle', () => {
      examples.querySelector('summary').textContent = examples.open ? 'Hide examples' : 'Show examples';
    });
    const addUser = (value = {}) => {
      const row = createUserRow(value, {
        imsGroups: accessConfig.imsGroups,
        availableRoles: getPermissionRoles(),
        onChange: updateSaveLabel,
      });
      users.appendChild(row);
      return row;
    };
    const existingUsers = user ? [user] : parseUsersFromAccessConfig({ admin: entry });
    if (existingUsers.length) existingUsers.forEach(addUser);
    else addUser();
    const addAnotherBtn = element.querySelector('.add-another-btn');
    if (user) {
      addAnotherBtn.remove();
      users.querySelector('.user-row-email').readOnly = true;
    }
    addAnotherBtn.addEventListener('click', () => {
      const previous = users.querySelector('.user-row:last-child');
      const roles = isPathRule() ? [] : [...previous.querySelectorAll('.roles-field input:checked')].map((input) => input.value);
      addUser({ roles }).querySelector('.user-row-email').focus();
      updateSaveLabel();
    });
    if (rules.length) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'remove-rule-btn';
      removeBtn.setAttribute('aria-label', 'Remove rule');
      removeBtn.textContent = '\u00D7';
      removeBtn.addEventListener('click', () => {
        rules.splice(rules.indexOf(rule), 1);
        element.remove();
        updateSaveLabel();
        addAnotherRuleBtn.focus();
      });
      element.querySelector('.rule-heading').appendChild(removeBtn);
    }
    rules.push(rule);
    form.insertBefore(element, ruleSeparator);
    return rule;
  };
  const { nameInput, pathsInput, users } = addRule();
  form.addEventListener('input', ({ target }) => {
    if (target.matches('[aria-invalid="true"]') && target.value.trim()) {
      target.removeAttribute('aria-invalid');
    }
  });
  bodyDiv.append(form, createRolesReference());
  const updateScope = () => {
    const pathRule = isPathRule();
    rules.forEach((rule, index) => {
      rule.element.hidden = index > 0 && !pathRule;
      rule.element.querySelector('.path-fields').hidden = !pathRule;
      rule.nameInput.disabled = !pathRule;
      rule.pathsInput.disabled = !pathRule;
    });
    addAnotherRuleBtn.hidden = !pathRule || editing;
    ruleSeparator.hidden = addAnotherRuleBtn.hidden;
    form.querySelectorAll('[aria-invalid]').forEach((field) => field.removeAttribute('aria-invalid'));
    form.querySelectorAll('.has-error').forEach((row) => row.classList.remove('has-error'));
    clearModalError(dialog);
    updateSaveLabel();
  };
  updateScope();
  addAnotherRuleBtn.addEventListener('click', () => {
    const rule = addRule();
    updateScope();
    rule.nameInput.focus();
  });
  siteWide?.addEventListener('change', () => {
    updateScope();
    if (isPathRule()) pathsInput.focus();
    else users.querySelector('.user-row-email')?.focus();
  });
  updateSaveLabel();
  const initialValues = () => JSON.stringify(rules.map((rule) => ({
    name: normalizeRuleName(rule.nameInput.value),
    paths: rule.pathsInput.value,
    users: collectUsers(rule.users),
    roles: [...rule.users.querySelectorAll('input:checked')].map((input) => input.value),
  })));
  const initial = initialValues();
  const confirmClose = () => initial === initialValues()
    || showConfirmDialog('You have unsaved changes. Discard?');
  setConfirmClose(confirmClose);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saveBtn.disabled) return;
    clearModalError(dialog);
    form.querySelectorAll('.user-row').forEach((row) => row.classList.remove('has-error'));
    const pathRule = isPathRule();
    const activeRules = pathRule ? rules : rules.slice(0, 1);
    form.querySelectorAll('[aria-invalid]').forEach((field) => field.removeAttribute('aria-invalid'));
    activeRules.forEach((rule) => {
      const required = pathRule ? [rule.nameInput, rule.pathsInput] : [];
      const noUsers = !collectUsers(rule.users).length;
      rule.users.querySelectorAll('.user-row-email').forEach((input) => {
        if (input.required || noUsers) required.push(input);
      });
      required.filter((field) => !field.value.trim())
        .forEach((field) => field.setAttribute('aria-invalid', 'true'));
    });
    let config = accessConfig.originalSiteAccess;
    const invalid = activeRules.some((rule) => {
      const [rowError] = userRowErrors(rule.users, {
        allowEveryone: pathRule || user?.email === '*',
        existing: !pathRule && !editing ? accessConfig.users : [],
      });
      if (rowError) {
        rowError.row.classList.add('has-error');
        showModalError(dialog, rowError.message);
        rowError.input.focus();
        return true;
      }
      const value = {
        name: rule.nameInput.value,
        paths: parseAclPaths(rule.pathsInput.value),
        users: collectUsers(rule.users),
      };
      const error = pathRule ? aclError(value, config.admin?.acl || {}, originalName)
        : !value.users.length && 'Enter a user email or group identifier and select at least one role.';
      if (error) {
        showModalError(dialog, error);
        rule.element.scrollIntoView({ block: 'nearest' });
        return true;
      }
      if (pathRule) config = buildAclConfig(config, value.name, value, originalName);
      return false;
    });
    if (invalid) return;
    const selectedUsers = collectUsers(users);
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    const deleteBtn = footerDiv.querySelector('.delete-btn');
    if (deleteBtn) deleteBtn.disabled = true;
    if (siteWide) siteWide.disabled = true;
    setConfirmClose(() => false);
    try {
      let success;
      if (pathRule) {
        success = await writeSiteAccess(accessConfig.client, log, config);
        if (success) accessConfig.originalSiteAccess = config;
      } else if (user) {
        const updated = { ...user, roles: selectedUsers[0].roles };
        success = await (accessConfig.type === 'site'
          ? updateSiteUserRoles(updated) : updateOrgUserRoles(updated));
      } else {
        const added = await (accessConfig.type === 'site'
          ? addUsersToSite(selectedUsers) : addUsersToOrg(selectedUsers));
        success = added === selectedUsers.length;
      }
      if (success) {
        setConfirmClose(null);
        closeModal();
        showToast('Permissions saved successfully');
        adminForm.dispatchEvent(new Event('submit'));
      } else {
        showModalError(dialog, 'Failed to save permissions. Check the console and try again.');
      }
    } catch (err) {
      const added = err.addedCount || 0;
      if (added) {
        [...users.querySelectorAll('.user-row')]
          .filter((row) => row.querySelector('.user-row-email').value.trim())
          .slice(0, added).forEach((row) => row.remove());
        showModalError(dialog, `${added} permission(s) added, ${selectedUsers.length - added} failed: ${err.message}`);
        adminForm.dispatchEvent(new Event('submit'));
      } else {
        showModalError(dialog, `Failed to save permissions: ${err.message}`);
      }
    } finally {
      saveBtn.disabled = false;
      updateSaveLabel();
      if (deleteBtn) deleteBtn.disabled = false;
      if (siteWide) siteWide.disabled = false;
      setConfirmClose(confirmClose);
    }
  });
  if (editing) {
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'button danger outline delete-btn';
    deleteBtn.textContent = entry ? 'Delete Rule' : 'Delete Permission';
    footerDiv.prepend(deleteBtn);
    deleteBtn.addEventListener('click', () => deletePermission(
      entry ? originalName : user.email,
      deleteBtn,
      () => {
        if (entry) return removeRule(originalName);
        return accessConfig.type === 'site' ? deleteUserFromSite(user) : deleteUserFromOrg(user);
      },
      () => { setConfirmClose(null); closeModal(); },
      (message) => showModalError(dialog, message),
    ));
  }
  if (entry) nameInput.focus();
  else users.querySelector('.user-row-email').focus();
}

function createPermissionTable(label, { readOnly = false } = {}) {
  const wrapper = document.createElement('div');
  wrapper.className = 'table permission-table-wrapper';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', label);
  const table = document.createElement('table');
  table.className = 'permission-table';
  table.setAttribute('aria-label', label);
  table.innerHTML = '<colgroup><col class="identity-column"><col class="scope-column"><col class="role-column"><col class="actions-column"></colgroup><thead><tr><th scope="col">User/Group</th><th scope="col">Scope</th><th scope="col">Role</th><th scope="col">Actions</th></tr></thead>';
  if (readOnly) {
    table.querySelector('.actions-column').remove();
    table.querySelector('thead th:last-child').remove();
  }
  wrapper.appendChild(table);
  return { wrapper, table };
}

function createPermissionActions(identifier, { onEdit, onDelete }) {
  const actions = document.createElement('td');
  actions.className = 'permission-actions';
  const desktopActions = document.createElement('div');
  desktopActions.className = 'desktop-actions';
  const menu = document.createElement('div');
  menu.id = `permission-actions-${actionMenuId += 1}`;
  menu.className = 'mobile-actions';
  menu.setAttribute('popover', 'auto');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'action-toggle';
  toggle.setAttribute('popovertarget', menu.id);
  toggle.setAttribute('aria-label', `Actions for ${identifier}`);
  toggle.innerHTML = icon('more-vertical');
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const rect = toggle.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.right - 160, window.innerWidth - 168))}px`;
    menu.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 120))}px`;
  });
  [['Edit', onEdit], ['Delete', onDelete]].forEach(([label, handler]) => {
    [desktopActions, menu].forEach((container) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `action-button ${label === 'Edit' ? 'edit-btn' : 'danger delete-permission-btn'}`;
      button.textContent = label;
      button.setAttribute('aria-label', `${label} ${identifier}`);
      button.addEventListener('click', () => {
        if (container === menu) menu.hidePopover();
        handler(button);
      });
      container.appendChild(button);
    });
  });
  actions.append(desktopActions, toggle, menu);
  return actions;
}

function createPermissionRow(user, scope, { readOnly = false, onEdit, onDelete } = {}) {
  const row = document.createElement('tr');
  row.className = `permission-row${readOnly ? ' read-only' : ''}`;
  row.dataset.email = user.email.toLowerCase();
  const identity = document.createElement('th');
  identity.scope = 'row';
  const userIcon = document.createElement('span');
  const isGroup = user.email.startsWith('*') || isImsGroup(user.email);
  userIcon.className = `user-icon${isGroup ? ' group-icon' : ''}`;
  userIcon.setAttribute('aria-hidden', 'true');
  userIcon.innerHTML = icon(isGroup ? 'group' : 'user');
  const email = document.createElement('span');
  email.textContent = user.email;
  identity.append(userIcon, email);
  const roles = document.createElement('td');
  roles.className = 'permission-roles';
  const badges = document.createElement('div');
  badges.className = 'role-badges';
  user.roles.forEach((role) => {
    const badge = document.createElement('span');
    badge.className = 'role-badge';
    badge.dataset.role = role;
    badge.textContent = ROLE_DESCRIPTIONS[role]?.label || role;
    badge.title = ROLE_DESCRIPTIONS[role]?.description || '';
    badges.appendChild(badge);
  });
  roles.appendChild(badges);
  const scopeCell = document.createElement('td');
  scopeCell.className = 'permission-scope';
  if (Array.isArray(scope)) {
    scope.forEach((path) => {
      const code = document.createElement('code');
      code.textContent = path;
      scopeCell.appendChild(code);
    });
  } else if (scope === 'Site') scopeCell.textContent = 'site-wide';
  else if (scope === 'Org') scopeCell.textContent = 'org-wide';
  else scopeCell.textContent = scope;
  row.append(identity, scopeCell, roles);
  if (!readOnly) {
    const actions = onEdit && onDelete
      ? createPermissionActions(user.email, { onEdit, onDelete }) : document.createElement('td');
    actions.className = 'permission-actions';
    row.appendChild(actions);
  }
  return row;
}

function createAclRows(name, entry, { readOnly = false } = {}) {
  const group = document.createElement('tbody');
  group.className = `acl-entry${readOnly ? ' read-only' : ''}`;
  const titleRow = document.createElement('tr');
  titleRow.className = 'rule-title';
  const heading = document.createElement('th');
  heading.colSpan = 3;
  heading.scope = 'rowgroup';
  heading.textContent = name;
  titleRow.appendChild(heading);
  if (!readOnly) {
    const actions = createPermissionActions(`Rule ${name}`, {
      onEdit: () => openPermissionModal({ originalName: name }),
      onDelete: (button) => deletePermission(name, button, () => removeRule(name)),
    });
    actions.querySelectorAll('.edit-btn').forEach((button) => button.classList.add('edit-acl-btn'));
    titleRow.appendChild(actions);
  }
  group.appendChild(titleRow);
  parseUsersFromAccessConfig({ admin: entry }).forEach((user) => {
    const row = createPermissionRow(user, entry.paths, { readOnly });
    row.classList.add('rule-grant');
    group.appendChild(row);
  });
  return group;
}

function createPermissionsTable(users, scope, { readOnly = false, rules = {} } = {}) {
  const { wrapper, table } = createPermissionTable(`${scope} permissions`, { readOnly });
  const body = document.createElement('tbody');
  [...users].sort((a, b) => a.email.localeCompare(b.email)).forEach((user) => {
    body.appendChild(createPermissionRow(user, scope, {
      readOnly,
      onEdit: () => openPermissionModal({ user }),
      onDelete: (button) => deletePermission(user.email, button, () => (accessConfig.type === 'site'
        ? deleteUserFromSite(user) : deleteUserFromOrg(user))),
    }));
  });
  if (users.length) table.appendChild(body);
  Object.entries(rules).forEach(([name, entry]) => {
    table.appendChild(createAclRows(name, entry, { readOnly }));
  });
  return wrapper;
}

function createInheritedGroup(title, users, noun, rules = {}) {
  const group = document.createElement('section');
  group.className = 'inherited-group';
  const heading = document.createElement('h4');
  heading.append(...[title].flat());
  group.appendChild(heading);

  if (users.length) {
    const count = document.createElement('p');
    count.className = 'inherited-note inherited-count';
    count.textContent = `${users.length} ${noun === 'org' ? 'org-level' : noun} permission${users.length !== 1 ? 's' : ''}`;
    group.appendChild(count);
  }

  const entries = Object.entries(rules);
  if (entries.length) {
    const ruleCount = document.createElement('p');
    ruleCount.className = 'inherited-note inherited-count inherited-rule-count';
    ruleCount.textContent = `${entries.length} path-based permission${entries.length !== 1 ? 's' : ''}`;
    group.appendChild(ruleCount);
  }
  if (users.length || entries.length) {
    group.appendChild(createPermissionsTable(users, noun === 'org' ? 'Org' : 'Profile', {
      readOnly: true, rules,
    }));
  }
  return group;
}

function createInheritedSection(inherited, orgName) {
  const section = document.createElement('details');
  section.className = 'inherited-access';
  section.setAttribute('aria-labelledby', 'inherited-access-title');
  const summary = document.createElement('summary');
  const heading = document.createElement('h3');
  heading.id = 'inherited-access-title';
  heading.textContent = 'Inherited permissions';
  summary.appendChild(heading);
  const intro = document.createElement('p');
  intro.className = 'field-help-text';
  intro.textContent = 'These permissions are inherited from the organization or profile and cannot be edited here.';
  const { org: orgUsers, profile } = inherited;
  // Unreadable (null) or empty sources are omitted; reads require config:read on each scope.
  const groups = [];
  if (profile.users?.length || Object.keys(profile.rules || {}).length) {
    groups.push(createInheritedGroup(`Profile: ${profile.name}`, profile.users || [], 'profile', profile.rules));
  }
  if (orgUsers?.length) {
    const orgLink = document.createElement('a');
    orgLink.href = `?${new URLSearchParams({ org: orgName, site: '' })}`;
    orgLink.title = 'Manage organization permissions';
    orgLink.textContent = orgName;
    groups.push(createInheritedGroup(['Organization: ', orgLink], orgUsers, 'org'));
  }
  if (!groups.length) return null;
  section.append(summary, intro, ...groups);
  return section;
}

function openPermissionTestModal(grants, inherited) {
  const { dialog, bodyDiv, footerDiv } = createModal('Test permissions');
  dialog.classList.add('permission-test-modal');
  dialog.setAttribute('aria-label', 'Test permissions');
  footerDiv.remove();
  bodyDiv.innerHTML = `
    <p class="field-hint">Matches the loaded configuration, not a live authorization check.</p>
    <div class="permission-test-fields">
      <div class="form-field">
        <label for="permission-test-path">Path</label>
        <input id="permission-test-path" type="text" placeholder="/en/about">
      </div>
      <div class="form-field">
        <label for="permission-test-user-group">User/Group</label>
        <input id="permission-test-user-group" type="text" placeholder="Filter users/groups">
      </div>
    </div>
    <div class="permission-test-results" aria-live="polite"></div>`;
  const pathInput = bodyDiv.querySelector('#permission-test-path');
  const userGroupInput = bodyDiv.querySelector('#permission-test-user-group');
  const results = bodyDiv.querySelector('.permission-test-results');
  const renderMatches = () => {
    results.replaceChildren();
    const path = pathInput.value.trim();
    pathInput.removeAttribute('aria-invalid');
    if (path && !path.startsWith('/')) {
      pathInput.setAttribute('aria-invalid', 'true');
      const error = document.createElement('p');
      error.className = 'form-error';
      error.textContent = 'Enter a path starting with /.';
      results.appendChild(error);
      return;
    }
    const { matches: matchedGrants, invalidGlobs } = matchPermissionGrants(grants, {
      path, userGroup: userGroupInput.value,
    });
    const matches = consolidatePermissionGrants(matchedGrants);
    const notice = (text) => {
      const paragraph = document.createElement('p');
      paragraph.className = 'field-hint';
      paragraph.textContent = text;
      results.appendChild(paragraph);
    };
    if (inherited?.org === null) notice('Organization permissions could not be loaded; results are incomplete.');
    if (inherited?.profile.users === null || inherited?.profile.rulesAvailable === false) {
      notice('Profile permissions could not be fully loaded; results are incomplete.');
    }
    if (invalidGlobs.length) notice(`Some path patterns could not be evaluated: ${invalidGlobs.join(', ')}.`);
    const addTable = (entries, title) => {
      const heading = document.createElement('h4');
      heading.textContent = title;
      results.appendChild(heading);
      if (!entries.length) {
        notice('No matching permissions.');
        return;
      }
      const { wrapper, table } = createPermissionTable(title, { readOnly: true });
      const fromHeading = table.querySelector('thead th:nth-child(2)');
      fromHeading.textContent = 'From';
      fromHeading.parentNode.appendChild(fromHeading);
      const fromColumn = table.querySelector('.scope-column');
      fromColumn.className = 'from-column';
      fromColumn.parentNode.appendChild(fromColumn);
      const body = document.createElement('tbody');
      entries.forEach((grant) => {
        const row = createPermissionRow(grant, '', { readOnly: true });
        const from = row.querySelector('.permission-scope');
        from.textContent = grant.sources.map((source) => source.charAt(0).toUpperCase() + source.slice(1)).join(', ');
        row.appendChild(from);
        body.appendChild(row);
      });
      table.appendChild(body);
      results.appendChild(wrapper);
    };
    addTable(matches, `Matching permissions (${matches.length})`);
  };
  bodyDiv.addEventListener('input', renderMatches);
  bodyDiv.addEventListener('change', renderMatches);
  renderMatches();
  pathInput.focus();
}

function displayUsers(users, inherited = null) {
  usersContainer.innerHTML = '';

  const scope = accessConfig.type === 'site' ? 'site' : 'org';
  const rules = supportsPathRules() ? accessConfig.originalSiteAccess.admin?.acl || {} : {};
  const grants = collectPermissionGrants({
    users, scope, rules, inherited,
  });
  testPermissionsBtn.hidden = scope !== 'site';
  testPermissionsBtn.disabled = scope !== 'site';
  testPermissionsBtn.onclick = () => openPermissionTestModal(grants, inherited);
  const ruleCount = Object.keys(rules).length;
  const counts = [];
  if (users.length) {
    counts.push(`${users.length} ${scope === 'site' ? 'site-wide' : 'org-level'} permission${users.length !== 1 ? 's' : ''}`);
  }
  if (ruleCount) counts.push(`${ruleCount} path-based permission${ruleCount !== 1 ? 's' : ''}`);
  const header = document.createElement('div');
  header.className = 'permission-header';
  header.innerHTML = `
    <h2>${scope === 'site' ? 'Site permissions' : 'Organization permissions'}</h2>
    ${counts.length ? `<span class="permission-count">${counts.join(', ')}</span>` : ''}
    <div class="permission-search-controls">
      <div class="search-box">
        <input type="text" placeholder="Search..." aria-label="Search permissions" class="search-input" />
      </div>
      <button class="button outline add-user-btn">+ Add Permission</button>
    </div>
  `;
  const actions = header.querySelector('.permission-search-controls');

  const searchInput = header.querySelector('.search-input');
  searchInput.addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase().trim();
    usersContainer.querySelectorAll('.permission-row').forEach((row) => {
      row.hidden = !row.textContent.toLowerCase().includes(query);
    });
    usersContainer.querySelectorAll('.acl-entry').forEach((group) => {
      group.hidden = ![...group.querySelectorAll('.permission-row')].some((row) => !row.hidden);
    });
  });

  const addUserBtn = header.querySelector('.add-user-btn');
  addUserBtn.addEventListener('click', () => openPermissionModal());

  usersContainer.appendChild(header);

  if (users.length || ruleCount) {
    usersContainer.appendChild(createPermissionsTable(users, scope === 'site' ? 'Site' : 'Org', { rules }));
  }
  usersContainer.appendChild(addUserBtn);
  const toolbar = adminForm.querySelector('.button-wrapper');
  toolbar.querySelector('.permission-search-controls')?.remove();
  toolbar.appendChild(actions);
  if (inherited) {
    const section = createInheritedSection(inherited, accessConfig.client.coords.org);
    if (section) {
      usersContainer.appendChild(section);
      const table = usersContainer.querySelector(':scope > .permission-table-wrapper table');
      if (table) {
        const alignColumns = () => {
          const roleWidth = table.querySelector('.role-column').getBoundingClientRect().width;
          const actionsWidth = table.querySelector('.actions-column').getBoundingClientRect().width;
          if (roleWidth && actionsWidth) {
            section.style.setProperty('--inherited-role-width', `${roleWidth + actionsWidth}px`);
          }
        };
        permissionTableObserver = new window.ResizeObserver(alignColumns);
        permissionTableObserver.observe(table);
        table.querySelectorAll('thead th').forEach((cell) => permissionTableObserver.observe(cell));
        alignColumns();
      }
    }
  }
}

async function readInheritedOrgConfig(orgName) {
  try {
    const client = await getAdminClientForOrg({ org: orgName });
    return await readOrgConfig(client, log, { policy: AuthMode.NONE });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to read org config:', error);
    return null;
  }
}

adminForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  testPermissionsBtn.hidden = true;
  testPermissionsBtn.disabled = true;
  permissionTableObserver?.disconnect();
  permissionTableObserver = null;
  usersContainer.innerHTML = '<div class="loading" role="status" aria-label="Loading permissions"><i class="symbol symbol-loading" aria-hidden="true"></i></div>';

  if (site.value) {
    let client;
    try {
      client = await getAdminClientForSite({ org: org.value, site: site.value });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to create site admin client:', error);
      usersContainer.innerHTML = '<p class="error">Failed to load permissions</p>';
      return;
    }
    const config = await getSiteAccessConfig(client);
    if (!config) {
      usersContainer.innerHTML = '<p class="error">Failed to load permissions</p>';
      return;
    }

    const content = await readSiteContent(client, log);
    if (!content) {
      usersContainer.innerHTML = '<p class="error">Failed to load content source</p>';
      return;
    }

    accessConfig.type = 'site';
    accessConfig.imsGroups = supportsImsGroups(content.source);
    accessConfig.client = client;
    accessConfig.originalSiteAccess = config;
    accessConfig.users = parseUsersFromAccessConfig(config);
    const [aggregated, orgConfig] = await Promise.all([
      readSiteAggregated(client, log),
      readInheritedOrgConfig(client.coords.org),
    ]);
    const inherited = getInheritedUsers({ siteUsers: accessConfig.users, aggregated, orgConfig });
    if (aggregated && client.config().url.startsWith('https://api.aem.live/')) {
      const profileAccess = await readProfileAccess({
        org: client.coords.org, profile: inherited.profile.name,
      }, log);
      inherited.profile.rules = profileAccess?.admin?.acl || {};
      inherited.profile.rulesAvailable = !!profileAccess;
    }
    displayUsers(accessConfig.users, inherited);
  } else {
    let client;
    try {
      client = await getAdminClientForOrg({ org: org.value });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to create org admin client:', error);
      usersContainer.innerHTML = '<p class="error">Failed to load permissions</p>';
      return;
    }
    const config = await getOrgConfig(client);
    if (!config) {
      usersContainer.innerHTML = '<p class="error">Failed to load permissions</p>';
      return;
    }

    accessConfig.type = 'org';
    accessConfig.imsGroups = true;
    accessConfig.client = client;
    accessConfig.users = config.users || [];
    displayUsers(accessConfig.users);
  }
});

async function init() {
  // Load required icons
  const neededIcons = ['user', 'group', 'more-vertical'];
  await Promise.all(neededIcons.map(loadIcon));

  await initConfigField();
  // An explicitly empty site param (e.g. the inherited org link) selects the org view.
  const params = new URLSearchParams(window.location.search);
  if (params.has('site') && !params.get('site')) site.value = '';

  if (org.value) {
    adminForm.dispatchEvent(new Event('submit'));
  }
}

registerToolReady(init());
