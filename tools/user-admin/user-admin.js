import { registerToolReady } from '../../scripts/scripts.js';
import { initConfigField } from '../../utils/config/config.js';
import { logResponse } from '../../blocks/console/console.js';
import { loadIcon, icon, showToast } from '../../utils/card-ui/card-ui.js';
import { getAdminClientForOrg, getAdminClientForSite } from '../../scripts/admin-compat.js';
import {
  readOrgConfig, readSiteAccess, readSiteContent, readSiteAggregated, writeSiteAccess,
  updateOrgUser, removeOrgUser, addOrgUser,
} from './api.js';
import getInheritedUsers from './inherited.js';
import { renderTeam, teamEntries } from './team.js';
import { AuthMode } from '../../utils/admin-request.js';
import { parseUsersFromAccessConfig, buildAccessConfig, supportsImsGroups } from '../../utils/users/users.js';
import { createUserRow, collectUsers, userRowErrors } from '../../utils/users/user-row.js';
import { ROLE_DESCRIPTIONS } from '../../utils/roles/roles.js';
import { createRolesField } from '../../utils/roles/roles-field.js';

const VIEW_STORAGE_KEY = 'user-admin-view';

const adminForm = document.getElementById('admin-form');
const site = document.getElementById('site');
const org = document.getElementById('org');
const consoleBlock = document.querySelector('.console');
const usersContainer = document.getElementById('users-container');
// `client` is pinned until the next load: edits to the form inputs don't retarget requests.
const accessConfig = {
  type: 'org', users: [], originalSiteAccess: {}, client: null, imsGroups: true, teamSyncPending: false,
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
  const ok = await writeSiteAccess(client, log, buildAccessConfig(originalSiteAccess, users));
  if (ok) accessConfig.teamSyncPending = true;
  return ok;
}

const updateOrgUserRoles = (user) => updateOrgUser(accessConfig.client, log, user);

async function deleteUserFromSite(user) {
  accessConfig.users = accessConfig.users.filter((u) => u.email !== user.email);
  return updateSiteAccess();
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
  link.href = 'https://www.aem.live/docs/authentication-setup-authoring#admin-roles';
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
    dlg.className = 'user-admin-modal confirm-dialog';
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
  dialog.className = 'user-admin-modal';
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
  saveBtn.setAttribute('form', 'user-admin-modal-form');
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

function openAddUsersModal(onSave) {
  const entriesContainer = document.createElement('div');
  entriesContainer.className = 'user-entries';

  const {
    dialog, bodyDiv, footerDiv, saveBtn, closeModal, setConfirmClose,
  } = createModal('Add Users', 'Add 1 User');

  const rolesReference = createRolesReference();
  rolesReference.classList.add('footer-roles-reference');
  footerDiv.prepend(rolesReference);

  setConfirmClose(async () => {
    const emails = dialog.querySelectorAll('.user-row-email');
    const hasData = [...emails].some((input) => input.value.trim() !== '');
    const checkboxes = dialog.querySelectorAll('input[type="checkbox"]');
    const hasRoles = [...checkboxes].some((cb) => cb.checked);
    if (!hasData && !hasRoles) return true;
    return showConfirmDialog('You have unsaved changes. Discard?');
  });

  const form = document.createElement('form');
  form.id = 'user-admin-modal-form';
  form.noValidate = true;
  const addAnotherBtn = document.createElement('button');
  addAnotherBtn.type = 'button';
  addAnotherBtn.className = 'button outline add-another-btn';
  addAnotherBtn.textContent = '+ Add Another User';
  form.appendChild(entriesContainer);
  form.appendChild(addAnotherBtn);
  bodyDiv.appendChild(form);

  const updateSaveLabel = () => {
    if (saveBtn.disabled) return;
    const count = [...entriesContainer.querySelectorAll('.user-row-email')]
      .filter((input) => input.value.trim()).length;
    saveBtn.textContent = count ? `Add ${count} User${count !== 1 ? 's' : ''}` : 'Add Users';
  };

  const addEntry = (roles = []) => {
    const entry = createUserRow({ roles }, {
      onChange: updateSaveLabel, imsGroups: accessConfig.imsGroups,
    });
    entriesContainer.appendChild(entry);
    updateSaveLabel();
    entry.querySelector('.user-row-email').focus();
    return entry;
  };

  addEntry();

  addAnotherBtn.addEventListener('click', () => {
    const previousEntry = entriesContainer.querySelector('.user-row:last-child');
    const previousRoles = previousEntry
      ? [...previousEntry.querySelectorAll('input[type="checkbox"]:checked')].map((cb) => cb.value)
      : [];
    const entry = addEntry(previousRoles);
    entry.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearModalError(dialog);

    entriesContainer.querySelectorAll('.user-row').forEach((entry) => entry.classList.remove('has-error'));

    const [rowError] = userRowErrors(entriesContainer, { existing: accessConfig.users });
    if (rowError) {
      rowError.row.classList.add('has-error');
      rowError.row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      rowError.input.focus();
      showModalError(dialog, rowError.message);
      return;
    }

    const users = collectUsers(entriesContainer);
    if (users.length === 0) {
      showModalError(dialog, 'Enter at least one user before saving.');
      entriesContainer.querySelector('.user-row-email')?.focus();
      return;
    }

    const validEntries = [...entriesContainer.querySelectorAll('.user-row')]
      .filter((entry) => entry.querySelector('.user-row-email').value.trim());

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    try {
      const added = await onSave(users);
      if (added === users.length) {
        const msg = users.length === 1
          ? 'User added successfully'
          : `${users.length} users added successfully`;
        setConfirmClose(null);
        closeModal();
        showToast(msg);
        adminForm.dispatchEvent(new Event('submit'));
      } else {
        showModalError(dialog, 'Failed to add users');
        saveBtn.disabled = false;
        updateSaveLabel();
        adminForm.dispatchEvent(new Event('submit'));
      }
    } catch (err) {
      const added = err.addedCount || 0;
      if (added > 0) {
        validEntries.slice(0, added).forEach((entry) => entry.remove());
        const failed = users.length - added;
        showModalError(dialog, `${added} user(s) added, ${failed} failed: ${err.message}`);
      } else {
        showModalError(dialog, `Error: ${err.message || 'Failed to add users'}`);
      }
      saveBtn.disabled = false;
      updateSaveLabel();
      adminForm.dispatchEvent(new Event('submit'));
    }
  });
}

function openEditUserModal(user, onSave) {
  const {
    dialog, bodyDiv, footerDiv, saveBtn, closeModal,
  } = createModal(`Edit User: ${user.email}`);

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'button danger outline delete-btn';
  deleteBtn.textContent = 'Delete User';
  footerDiv.prepend(deleteBtn);

  const form = document.createElement('form');
  form.id = 'user-admin-modal-form';
  const rolesField = document.createElement('div');
  rolesField.className = 'form-field';
  const rolesLabel = document.createElement('label');
  rolesLabel.textContent = 'Roles';
  const hint = document.createElement('p');
  hint.className = 'field-hint';
  const hintLink = document.createElement('a');
  hintLink.href = 'https://www.aem.live/docs/authentication-setup-authoring#admin-roles';
  hintLink.target = '_blank';
  hintLink.textContent = 'Learn more about roles';
  hint.append('Select one or more roles. ', hintLink);
  rolesField.appendChild(rolesLabel);
  rolesField.appendChild(hint);
  rolesField.appendChild(createRolesField(user.roles || []));
  form.appendChild(rolesField);
  bodyDiv.appendChild(form);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearModalError(dialog);
    const roles = [...form.querySelectorAll('input[type="checkbox"]:checked')]
      .map((cb) => cb.value);

    if (roles.length === 0) {
      showModalError(dialog, 'Please select at least one role');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    const updatedUser = { email: user.email, roles, id: user.id };

    try {
      const success = await onSave(updatedUser);
      if (success) {
        closeModal();
        showToast('User updated successfully');
        adminForm.dispatchEvent(new Event('submit'));
      } else {
        showModalError(dialog, 'Failed to save user');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save';
      }
    } catch (err) {
      showModalError(dialog, `Error: ${err.message || 'Failed to save user'}`);
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  deleteBtn.addEventListener('click', async () => {
    clearModalError(dialog);
    // eslint-disable-next-line no-alert
    const userCheck = prompt(`To confirm deletion, enter: ${user.email}`);
    if (userCheck?.trim() !== user.email) {
      if (userCheck !== null) showModalError(dialog, 'Entry did not match');
      return;
    }

    deleteBtn.disabled = true;
    deleteBtn.textContent = 'Deleting...';

    try {
      let success;
      if (accessConfig.type === 'site') {
        success = await deleteUserFromSite(user);
      } else {
        success = await deleteUserFromOrg(user);
      }

      if (success) {
        closeModal();
        showToast('User deleted');
        adminForm.dispatchEvent(new Event('submit'));
      } else {
        showModalError(dialog, 'Failed to delete user');
        deleteBtn.disabled = false;
        deleteBtn.textContent = 'Delete User';
      }
    } catch (err) {
      showModalError(dialog, `Error: ${err.message || 'Failed to delete user'}`);
      deleteBtn.disabled = false;
      deleteBtn.textContent = 'Delete User';
    }
  });
}

function createUserCard(user, { readOnly = false } = {}) {
  const card = document.createElement('div');
  card.className = `card-item user-card${readOnly ? ' read-only' : ''}`;
  card.dataset.email = user.email.toLowerCase();

  // Build card structure safely to prevent XSS
  const infoDiv = document.createElement('div');
  infoDiv.className = 'user-card-info';

  const userIcon = document.createElement('span');
  userIcon.className = 'user-icon';
  userIcon.innerHTML = icon('user');

  const nameEl = document.createElement(readOnly ? 'h4' : 'h3');
  nameEl.className = 'card-item-name';
  nameEl.textContent = user.email;

  infoDiv.appendChild(userIcon);
  infoDiv.appendChild(nameEl);

  const badgesDiv = document.createElement('div');
  badgesDiv.className = 'card-item-badges';
  user.roles.forEach((role) => {
    const badge = document.createElement('span');
    badge.className = 'card-item-badge';
    badge.textContent = role;
    badge.title = ROLE_DESCRIPTIONS[role]?.description || '';
    badgesDiv.appendChild(badge);
  });

  card.appendChild(infoDiv);
  card.appendChild(badgesDiv);
  if (readOnly) return card;

  const openEdit = () => {
    openEditUserModal(user, async (updatedUser) => {
      if (accessConfig.type === 'site') {
        return updateSiteUserRoles(updatedUser);
      }
      return updateOrgUserRoles(updatedUser);
    });
  };

  const actionsDiv = document.createElement('div');
  actionsDiv.className = 'card-item-actions';
  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'card-item-btn edit-btn';
  editBtn.innerHTML = `${icon('edit')} Edit`;
  editBtn.addEventListener('click', (e) => {
    // prevent the card-level click handler from firing a second time
    e.stopPropagation();
    openEdit();
  });
  actionsDiv.appendChild(editBtn);

  // make the entire card a click target as a UX convenience; the button
  // above remains the semantic/a11y entry point for keyboard and AT users.
  // dialog backdrop clicks won't reach the card because the open <dialog>
  // is modal and catches those clicks itself.
  card.addEventListener('click', openEdit);

  card.appendChild(actionsDiv);

  return card;
}

function createInheritedGroup(title, users, noun, listView) {
  const group = document.createElement('section');
  group.className = 'inherited-group';
  const heading = document.createElement('h3');
  heading.append(...[title].flat());
  group.appendChild(heading);

  const count = document.createElement('p');
  count.className = 'inherited-note inherited-count';
  count.textContent = `${users.length} ${noun} user${users.length !== 1 ? 's' : ''}`;
  group.appendChild(count);

  const grid = document.createElement('div');
  grid.className = `card-grid ${listView ? 'list-view' : ''}`;
  [...users]
    .sort((a, b) => a.email.localeCompare(b.email))
    .forEach((user) => grid.appendChild(createUserCard(user, { readOnly: true })));
  group.appendChild(grid);
  return group;
}

function createInheritedSection(inherited, orgName, listView) {
  const section = document.createElement('section');
  section.className = 'inherited-access';
  section.setAttribute('aria-labelledby', 'inherited-access-title');
  const heading = document.createElement('h2');
  heading.id = 'inherited-access-title';
  heading.textContent = 'Inherited access';
  const intro = document.createElement('p');
  intro.className = 'field-help-text';
  intro.textContent = 'The following inherited access configuration also applies to this site.';
  const { org: orgUsers, profile } = inherited;
  // Unreadable (null) or empty sources are omitted; reads require config:read on each scope.
  const groups = [];
  if (orgUsers?.length) {
    const orgLink = document.createElement('a');
    orgLink.href = `?${new URLSearchParams({ org: orgName, site: '' })}`;
    orgLink.title = 'Manage organization users';
    orgLink.textContent = orgName;
    groups.push(createInheritedGroup(['Organization: ', orgLink], orgUsers, 'org', listView));
  }
  if (profile.users?.length) {
    groups.push(createInheritedGroup(`Profile: ${profile.name}`, profile.users, 'profile', listView));
  }
  if (!groups.length) return null;
  section.append(heading, intro, ...groups);
  return section;
}

function displayUsers(users, inherited = null) {
  usersContainer.innerHTML = '';

  const savedView = localStorage.getItem(VIEW_STORAGE_KEY) || 'grid';

  const scope = accessConfig.type === 'site' ? 'site' : 'org';
  const header = document.createElement('div');
  header.className = 'card-header';
  header.innerHTML = `
    <span class="card-count">${users.length} ${scope} user${users.length !== 1 ? 's' : ''}</span>
    <div class="card-actions">
      <div class="card-search">
        <input type="text" placeholder="Search users..." class="search-input" />
      </div>
      <div class="view-toggle">
        <button type="button" class="view-btn ${savedView === 'grid' ? 'active' : ''}" data-view="grid" title="Grid view">
          ${icon('grid')}
        </button>
        <button type="button" class="view-btn ${savedView === 'list' ? 'active' : ''}" data-view="list" title="List view">
          ${icon('list')}
        </button>
      </div>
      <button class="button add-user-btn">+ Add User(s)</button>
    </div>
  `;

  const grid = document.createElement('div');
  grid.className = `card-grid ${savedView === 'list' ? 'list-view' : ''}`;

  // Search
  const searchInput = header.querySelector('.search-input');
  searchInput.addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase().trim();
    usersContainer.querySelectorAll('.user-card').forEach((card) => {
      const { email } = card.dataset;
      const hidden = !email.includes(query);
      if (hidden) {
        card.setAttribute('aria-hidden', 'true');
      } else {
        card.removeAttribute('aria-hidden');
      }
    });
  });

  // View toggle
  header.querySelectorAll('.view-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { view } = btn.dataset;
      header.querySelectorAll('.view-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      usersContainer.querySelectorAll('.card-grid')
        .forEach((g) => g.classList.toggle('list-view', view === 'list'));
      localStorage.setItem(VIEW_STORAGE_KEY, view);
    });
  });

  // Add user button
  header.querySelector('.add-user-btn').addEventListener('click', () => {
    openAddUsersModal(async (newUsers) => {
      if (accessConfig.type === 'site') {
        return addUsersToSite(newUsers);
      }
      return addUsersToOrg(newUsers);
    });
  });

  usersContainer.appendChild(header);

  // Sort users alphabetically
  const sortedUsers = [...users].sort((a, b) => a.email.localeCompare(b.email));

  sortedUsers.forEach((user) => {
    const card = createUserCard(user);
    grid.appendChild(card);
  });

  usersContainer.appendChild(grid);
  if (inherited) {
    const section = createInheritedSection(inherited, accessConfig.client.coords.org, savedView === 'list');
    if (section) usersContainer.appendChild(section);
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
  usersContainer.innerHTML = '<p class="loading">Loading users...</p>';

  if (site.value) {
    let client;
    try {
      client = await getAdminClientForSite({ org: org.value, site: site.value });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to create site admin client:', error);
      usersContainer.innerHTML = '<p class="error">Failed to load users</p>';
      return;
    }
    const config = await getSiteAccessConfig(client);
    if (!config) {
      usersContainer.innerHTML = '<p class="error">Failed to load users</p>';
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
    displayUsers(accessConfig.users, inherited);
    if (accessConfig.imsGroups) {
      const sync = accessConfig.teamSyncPending;
      accessConfig.teamSyncPending = false;
      await renderTeam(usersContainer, {
        client, log, entries: teamEntries(accessConfig.users, inherited), sync,
      });
    }
  } else {
    let client;
    try {
      client = await getAdminClientForOrg({ org: org.value });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to create org admin client:', error);
      usersContainer.innerHTML = '<p class="error">Failed to load users</p>';
      return;
    }
    const config = await getOrgConfig(client);
    if (!config) {
      usersContainer.innerHTML = '<p class="error">Failed to load users</p>';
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
  const neededIcons = ['user', 'edit', 'grid', 'list', 'trash'];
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
