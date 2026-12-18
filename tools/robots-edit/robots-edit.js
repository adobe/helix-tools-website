import { registerToolReady } from '../../scripts/scripts.js';
import { getAdminClientForSite } from '../../scripts/admin-compat.js';
import { initConfigField } from '../../utils/config/config.js';
import { logMessage, logResponse } from '../../blocks/console/console.js';
import { readRobots, writeRobots } from './api.js';

const adminForm = document.getElementById('admin-form');
const bodyForm = document.getElementById('body-form');
const body = document.getElementById('body');
const consoleBlock = document.querySelector('.console');
const site = document.getElementById('site');
const org = document.getElementById('org');

const log = (res) => logResponse(
  consoleBlock,
  res.status,
  [res.request.method, res.request.url, res.error],
);

/**
 * Detects H5 or H6 for the selected site and logs a detection failure to the console.
 * @param {{org: string, site: string}} target
 * @returns {Promise<import('../../scripts/admin-types.js').BoundAdminClient|null>}
 */
async function loadClient(target) {
  try {
    return await getAdminClientForSite(target);
  } catch (error) {
    logMessage(consoleBlock, 'error', ['Backend detection', `${target.org}/${target.site}`, error.message]);
    return null;
  }
}

async function init() {
  await initConfigField();

  bodyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!org.value || !site.value) {
      // eslint-disable-next-line no-alert
      alert('Please select an organization and site first');
      return;
    }

    // Save what the form holds now: it stays editable while backend detection runs.
    const target = { org: org.value, site: site.value };
    // Text a Fetch loaded is that site's robots.txt; refuse to send it to another site.
    const { fetchedFrom } = body.dataset;
    if (fetchedFrom && fetchedFrom !== `${target.org}/${target.site}`) {
      logMessage(consoleBlock, 'error', ['Save', `${target.org}/${target.site}`, `The text was fetched from ${fetchedFrom}. Fetch ${target.org}/${target.site} before saving to it.`]);
      return;
    }
    const text = body.value;
    const admin = await loadClient(target);
    if (!admin) return;
    await writeRobots(admin, log, text);
  });

  adminForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!org.value || !site.value) {
      // eslint-disable-next-line no-alert
      alert('Please select an organization and site first');
      return;
    }

    const target = { org: org.value, site: site.value };
    const admin = await loadClient(target);
    if (!admin) return;
    const text = await readRobots(admin, log);
    // Drop the result if the user switched org or site while it was loading.
    if (text === null || org.value !== target.org || site.value !== target.site) return;
    body.value = text;
    body.dataset.fetchedFrom = `${target.org}/${target.site}`;
  });
}

registerToolReady(init());
