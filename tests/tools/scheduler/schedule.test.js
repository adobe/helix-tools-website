/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import createMockAemApi from '../../helpers/mock-aem-api.js';

const WORKER = 'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev';
const PUBLISH_AT = '2099-01-01T10:00';

async function waitFor(check, tries = 200) {
  if (check()) return;
  if (!tries) throw new Error('timed out waiting for the popover');
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await waitFor(check, tries - 1);
}

describe('scheduler:schedule.js', () => {
  const api = createMockAemApi();
  let html;
  let probes;
  let legacy;
  let worker;
  const text = (id) => document.getElementById(id).textContent;
  const missingContext = () => document.getElementById('missing-context');
  const requests = (calls) => calls.map(({ method, url }) => [method, url]);

  // The popover reads its target from the Sidekick query once, so each test loads a fresh copy.
  const open = async (site, referrer = `https://main--${site}--myorg.aem.page/docs/page`) => {
    [document.body.innerHTML] = html.match(/<main>[\s\S]*<\/main>/);
    const query = new URLSearchParams({ owner: 'myorg', repo: site, referrer });
    window.history.replaceState({}, '', `/tools/scheduler/schedule.html?${query}`);
    await import(`../../../tools/scheduler/schedule.js?${site}`);
    await waitFor(() => text('target-site-value') || !missingContext().hidden);
  };

  const schedule = async () => {
    const time = document.getElementById('schedule-time');
    time.value = PUBLISH_AT;
    time.dispatchEvent(new window.Event('input'));
    document.getElementById('schedule-btn').click();
    await waitFor(() => text('status-text').startsWith('Scheduled for'));
  };

  before(async () => {
    html = await readFile(new URL('../../../tools/scheduler/schedule.html', import.meta.url), 'utf8');
    window.close = () => {};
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
      const call = {
        method: init.method || 'GET',
        url: href,
        body: init.body ? JSON.parse(init.body) : undefined,
      };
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
        // Only the editUrl status lookup reads the body.
        return new Response(JSON.stringify({ webPath: '/docs/page' }));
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
    assert.deepEqual(violations, []);
  });

  it('previews and records the intent on the H6 API for a source bus site', async () => {
    api.respond('updatePreview', { body: {} });
    api.respond('addLogs', { status: 201 });

    await open('mysite');
    await schedule();

    assert.deepEqual(probes, ['https://admin.hlx.page/sidekick/myorg/mysite/main/config.json']);
    assert.deepEqual(requests(api.calls), [
      ['POST', 'https://api.aem.live/myorg/sites/mysite/preview/docs/page'],
      ['POST', 'https://api.aem.live/myorg/sites/mysite/log'],
    ]);
    const [entry] = api.calls[1].body.entries;
    const scheduledPublish = new Date(PUBLISH_AT).toISOString();
    assert.deepEqual(entry, {
      route: 'schedule-page-intent', nonce: entry.nonce, path: '/docs/page', scheduledPublish,
    });
    assert.deepEqual(worker, [{
      method: 'POST',
      url: `${WORKER}/schedule/page/myorg/mysite`,
      body: { path: '/docs/page', scheduledPublish, nonce: entry.nonce },
    }]);
    assert.deepEqual(legacy, []);
  });

  it('keeps admin.hlx.page for a site without the API upgrade', async () => {
    await open('legacy');
    await schedule();

    assert.deepEqual(requests(legacy), [
      ['POST', 'https://admin.hlx.page/preview/myorg/legacy/main/docs/page'],
      ['POST', 'https://admin.hlx.page/log/myorg/legacy/main'],
    ]);
    assert.deepEqual(api.calls, []);
  });

  it('resolves the edited page through the site\'s admin API', async () => {
    const editUrl = 'https://docs.google.com/document/d/abc/edit';

    await open('edited', editUrl);

    assert.deepEqual(requests(legacy), [
      ['GET', `https://admin.hlx.page/status/myorg/edited/main?editUrl=${encodeURIComponent(editUrl)}`],
    ]);
    assert.equal(text('target-path-value'), '/docs/page');
  });

  it('shows a backend detection failure instead of the form', async () => {
    await open('broken');

    assert.equal(document.getElementById('schedule-form-wrap').hidden, true);
    assert.match(missingContext().textContent, /Admin backend detection failed for myorg\/broken\/main: HTTP 404/);
    assert.deepEqual([...legacy, ...worker, ...api.calls], []);
  });
});
