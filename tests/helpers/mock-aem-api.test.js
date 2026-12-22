import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import createMockAemApi from './mock-aem-api.js';

describe('helpers:mock-aem-api.js', () => {
  const api = createMockAemApi();

  afterEach(() => {
    api.uninstall();
    api.reset();
  });

  it('records a violation for a request outside the H6 origin, even if the caller swallows the error', async () => {
    api.install();
    await fetch('https://admin.hlx.page/config/myorg/users.json').catch(() => {});

    assert.equal(api.violations.length, 1);
    assert.equal(api.violations[0].url, 'https://admin.hlx.page/config/myorg/users.json');
    assert.match(api.violations[0].reason, /non-H6 origin/);
  });

  it('serves the declared text of a preview or live .md path as markdown', async () => {
    api.install();
    api.respond('previewStatus', { body: '# Preview' });
    api.respond('getLiveStatus', { body: '# Live' });
    const preview = await fetch('https://api.aem.live/myorg/sites/mysite/preview/page.md');
    const live = await fetch('https://api.aem.live/myorg/sites/mysite/live/page.md');

    assert.match(preview.headers.get('content-type'), /^text\/markdown/);
    assert.equal(await preview.text(), '# Preview');
    assert.match(live.headers.get('content-type'), /^text\/markdown/);
    assert.equal(await live.text(), '# Live');
    assert.deepEqual(api.violations, []);
  });
});
