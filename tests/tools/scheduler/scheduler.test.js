/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import createMockAemApi from '../../helpers/mock-aem-api.js';

let toolReady;

// Page bootstrap and login are out of scope; same seams as the headers-edit tests.
mock.module('../../../scripts/scripts.js', {
  exports: { registerToolReady: (ready) => { toolReady = ready; } },
});
mock.module('../../../scripts/aem.js', {
  exports: { loadCSS: async () => {} },
});
mock.module('../../../blocks/profile/profile.js', {
  exports: { ensureLogin: async () => true },
});

const WORKER = 'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev';

async function waitFor(check, tries = 200) {
  if (check()) return;
  if (!tries) throw new Error('timed out waiting for the tool');
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await waitFor(check, tries - 1);
}

describe('scheduler:scheduler.js', () => {
  const api = createMockAemApi();
  let probes;
  let legacy;
  let worker;
  const statusText = () => document.querySelector('#status-container .status-text').textContent;
  const requests = (calls) => calls.map(({ method, url }) => [method, url]);
  const loadSchedule = async (site, expectedStatus) => {
    document.getElementById('reset').click();
    document.getElementById('org').value = 'myorg';
    document.getElementById('site').value = site;
    document.getElementById('site-form')
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    await waitFor(() => statusText() === expectedStatus);
  };

  before(async () => {
    const html = await readFile(new URL('../../../tools/scheduler/index.html', import.meta.url), 'utf8');
    [, document.body.innerHTML] = html.match(/<body[^>]*>([\s\S]*)<\/body>/);
    document.querySelector('.console').innerHTML = '<table><tbody></tbody></table>';
    global.localStorage = window.localStorage;
    await import('../../../tools/scheduler/scheduler.js');
    await toolReady;
  });

  beforeEach(() => {
    api.install();
    probes = [];
    legacy = [];
    worker = [];
    const specFetch = global.fetch;
    // Backend detection, the legacy admin host and the scheduler worker are not served by the
    // spec-routed fake.
    global.fetch = async (url, init = {}) => {
      const href = String(url);
      const call = { method: init.method || 'GET', url: href };
      if (href.startsWith('https://admin.hlx.page/sidekick/')) {
        probes.push(href);
        const site = href.split('/')[5];
        return new Response(null, {
          status: site === 'broken' ? 404 : 401,
          headers: { 'x-api-upgrade-available': String(site === 'mysite') },
        });
      }
      if (href.startsWith('https://admin.hlx.page/')) {
        legacy.push(call);
        return new Response(null, { status: 201 });
      }
      if (href.startsWith(WORKER)) {
        worker.push(call);
        return new Response('{}');
      }
      return specFetch(url, init);
    };
  });

  afterEach(() => {
    const { violations } = api;
    api.uninstall();
    api.reset();
    document.querySelector('.console tbody').innerHTML = '';
    window.localStorage.removeItem('aem-projects');
    assert.deepEqual(violations, []);
  });

  it('records the view intent on the H6 API for a source bus site', async () => {
    api.respond('addLogs', { status: 201 });

    await loadSchedule('mysite', 'No scheduled pages or snapshots for this site.');

    assert.deepEqual(probes, ['https://admin.hlx.page/sidekick/myorg/mysite/main/config.json']);
    assert.deepEqual(requests(api.calls), [['POST', 'https://api.aem.live/myorg/sites/mysite/log']]);
    const [entry] = api.calls[0].body.entries;
    assert.deepEqual(entry, { route: 'view-schedule-intent', nonce: entry.nonce });
    assert.deepEqual(requests(worker), [
      ['GET', `${WORKER}/register/myorg/mysite`],
      ['GET', `${WORKER}/schedule/myorg/mysite?nonce=${entry.nonce}`],
    ]);
    assert.deepEqual(legacy, []);
  });

  it('keeps admin.hlx.page for a site without the API upgrade', async () => {
    await loadSchedule('legacy', 'No scheduled pages or snapshots for this site.');

    assert.deepEqual(requests(legacy), [['POST', 'https://admin.hlx.page/log/myorg/legacy/main']]);
    assert.deepEqual(api.calls, []);
  });

  it('shows a backend detection failure before checking the registration', async () => {
    await loadSchedule('broken', 'Admin backend detection failed for myorg/broken/main: HTTP 404');

    assert.deepEqual([...legacy, ...worker, ...api.calls], []);
  });
});
