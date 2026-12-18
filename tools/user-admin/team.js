import { readTeamSheet, writeTeamSheet } from './api.js';

const key = (value) => String(value ?? '').trim().toLowerCase();
const isTechnicalAccount = (entry) => key(entry).endsWith('@techacct.adobe.com');

/**
 * Everyone with a role on the site, directly or inherited from the org or profile.
 * @param {{ email: string }[]} siteUsers
 * @param {{ org: {email: string}[]|null, profile: { users: {email: string}[]|null } }} inherited
 * @returns {string[]|null} null when an inherited source could not be read
 */
export function teamEntries(siteUsers, inherited) {
  if (!inherited?.org || !inherited?.profile?.users) return null;
  const entries = new Map();
  [...siteUsers, ...inherited.org, ...inherited.profile.users]
    .map(({ email }) => String(email ?? '').trim())
    .filter((entry) => entry && !isTechnicalAccount(entry))
    .forEach((entry) => {
      if (!entries.has(key(entry))) entries.set(key(entry), entry);
    });
  return [...entries.values()];
}

export function teamDiff(rows, entries) {
  const wanted = new Set(entries.map(key));
  const present = new Set(rows.map((row) => key(row.entry)));
  return {
    add: entries.filter((entry) => !present.has(key(entry))),
    remove: rows.map((row) => row.entry).filter((entry) => key(entry) && !wanted.has(key(entry))),
  };
}

export const syncRows = (entries) => entries.map((entry) => ({ entry }));

const firstSheet = (json) => (json?.[':type'] === 'multi-sheet' ? json[json[':names']?.[0]] : json);

export function sheetRows(json) {
  const rows = firstSheet(json)?.data;
  return Array.isArray(rows) ? rows : [];
}

export function withRows(json, rows) {
  const sheet = {
    total: rows.length, limit: rows.length, offset: 0, data: rows,
  };
  if (!firstSheet(json)) return { ...sheet, ':sheetname': 'data', ':type': 'sheet' };
  if (json[':type'] !== 'multi-sheet') return { ...json, ...sheet };
  const name = json[':names'][0];
  return { ...json, [name]: { ...json[name], ...sheet } };
}

function statusText(team) {
  if (team.status === 'loading') return 'Checking who can be mentioned…';
  if (team.status === 'syncing') return 'Updating who can be mentioned…';
  if (team.status === 'partial') return 'Organization or profile users could not be read, so the list cannot be checked.';
  if (team.status === 'error') return 'Could not check who can be mentioned on this site.';
  return 'Everyone with access to this site can be mentioned.';
}

function renderStatus(status, team) {
  const groups = team.status === 'ok' ? [
    [team.add, 'with access can\'t be mentioned yet'],
    [team.remove, 'without access can still be mentioned'],
  ].filter(([entries]) => entries.length) : [];
  if (!groups.length) {
    status.textContent = statusText(team);
    return;
  }
  status.replaceChildren(...groups.flatMap(([entries, label]) => {
    const summary = document.createElement('p');
    summary.textContent = `${entries.length} ${label}:`;
    const list = document.createElement('ul');
    list.className = 'team-sync-list';
    list.append(...entries.map((entry) => {
      const item = document.createElement('li');
      item.textContent = entry;
      return item;
    }));
    return [summary, list];
  }));
}

/**
 * Renders the mentions team sheet status and keeps it in sync with the site's access.
 * @param {HTMLElement} container
 * @param {object} options
 * @param {import('../../scripts/admin-types.js').BoundAdminClient} options.client
 * @param {(res: object) => void} options.log
 * @param {string[]|null} options.entries
 * @param {boolean} options.sync write pending changes without asking
 */
export async function renderTeam(container, {
  client, log, entries, sync,
}) {
  const section = document.createElement('section');
  section.className = 'team-sync';
  section.setAttribute('aria-labelledby', 'team-sync-title');
  const heading = document.createElement('h2');
  heading.id = 'team-sync-title';
  heading.textContent = 'Comment mentions in Experience Workspace';
  const status = document.createElement('div');
  status.className = 'field-help-text';
  status.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'team-sync-actions';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button outline';
  button.textContent = 'Sync';
  actions.append(button);
  section.append(heading, status, actions);
  container.appendChild(section);

  let json = null;
  const show = (team) => {
    section.setAttribute('aria-busy', String(team.status === 'loading' || team.status === 'syncing'));
    renderStatus(status, team);
    button.hidden = !(team.add?.length || team.remove?.length || team.status === 'error');
    button.disabled = team.status === 'syncing';
  };

  const syncNow = async (diff) => {
    show({ ...diff, status: 'syncing' });
    const next = withRows(json, syncRows(entries));
    if (await writeTeamSheet(client, log, next)) {
      json = next;
      show({ status: 'ok', add: [], remove: [] });
    } else {
      show({ status: 'error' });
    }
  };

  const load = async () => {
    show({ status: 'loading' });
    if (!entries) {
      show({ status: 'partial' });
      return;
    }
    const result = await readTeamSheet(client, log);
    if (result.status === 'error') {
      show({ status: 'error' });
      return;
    }
    json = result.json;
    const diff = teamDiff(sheetRows(json), entries);
    if (result.status === 'missing' || (sync && (diff.add.length || diff.remove.length))) {
      await syncNow(diff);
      return;
    }
    show({ status: 'ok', ...diff });
  };

  button.addEventListener('click', async () => {
    const result = await readTeamSheet(client, log);
    if (result.status === 'error') {
      show({ status: 'error' });
      return;
    }
    json = result.json;
    await syncNow(teamDiff(sheetRows(json), entries));
  });

  await load();
}
