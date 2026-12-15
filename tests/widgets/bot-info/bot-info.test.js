/* eslint-env node */
import {
  describe, it, before, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import createMockAemApi from '../../helpers/mock-aem-api.js';
import admin from '../../../scripts/aem-admin.js';

// Exercise real H6 requests against the spec-routed fake.
mock.module('../../../scripts/helix-admin.js', { defaultExport: admin });
mock.module('../../../blocks/console/console.js', {
  defaultExport: () => {},
  namedExports: { logResponse: () => {}, logMessage: () => {} },
});

const markup = readFileSync(new URL('../../../widgets/bot-info/bot-info.html', import.meta.url), 'utf8');
const GROUP = '0123456789ABCDEF01234567/authors';

describe('bot-info content-source user messaging', () => {
  const api = createMockAemApi();
  let decorate;
  let widget;

  before(async () => {
    global.sessionStorage = window.sessionStorage;
    window.hlx = { codeBasePath: '' };
    ({ default: decorate } = await import('../../../widgets/bot-info/bot-info.js'));
  });

  beforeEach(() => {
    api.install();
    window.history.replaceState(null, '', '/?org=myorg&site=mysite&new_org=true&user=a@example.com');
    widget = document.createElement('div');
    widget.innerHTML = markup;
    document.body.replaceChildren(widget);
    api.respond('getConfigOrg', {
      status: 200, body: { users: [{ email: GROUP, id: 'u1', roles: ['admin'] }] },
    });
  });

  afterEach(() => {
    const { violations } = api;
    api.uninstall();
    api.reset();
    assert.deepEqual(violations, []);
  });

  const load = async (source) => {
    api.respond('getConfigSite', {
      status: 200,
      body: { content: { source }, access: { admin: { role: { author: [GROUP] } } } },
    });
    await decorate(widget);
    assert.equal(widget.querySelector('.bot-info-wizard').getAttribute('aria-hidden'), 'false');
  };
  const expectMessaging = (enabled) => {
    const inputs = [...widget.querySelectorAll('.user-row-email')];
    assert.ok(inputs.length >= 2);
    inputs.forEach((input) => {
      assert.equal(input.placeholder.includes('IMS_ORG_ID'), enabled);
      assert.equal(input.getAttribute('aria-label').includes('IMS group'), enabled);
      const hint = input.parentElement.querySelector('.user-row-hint');
      assert.equal(hint.hidden, !enabled || !input.value.includes('/authors'));
    });
  };
  const change = (selector, value, event = 'change') => {
    const input = widget.querySelector(selector);
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
    input.dispatchEvent(new window.Event(event));
  };

  it('updates both user lists and newly added rows from the live source selection', async () => {
    await load({ type: 'sourcebus' });
    expectMessaging(true);
    widget.querySelector('.bot-info-next').click();
    widget.querySelector('.bot-info-next').click();
    widget.querySelector('.bot-info-back').click();
    change('.bot-info-advanced-check', false);
    widget.querySelector('.bot-info-next').click();
    expectMessaging(true);
    widget.querySelector('.bot-info-back').click();
    change('.bot-info-advanced-check', true);
    expectMessaging(true);
    change('.bot-info-content-type', 'byom');
    change('.bot-info-content-url', 'https://example.com/content', 'input');
    expectMessaging(false);
    change('.bot-info-content-url', 'https://api.aem.live/myorg/sites/mysite/source', 'input');
    expectMessaging(true);
    widget.querySelectorAll('.bot-info-add-user').forEach((button) => button.click());
    expectMessaging(true);
    change('.bot-info-content-url', 'https://content.da.live/myorg/mysite/', 'input');
    expectMessaging(false);
    assert.equal(widget.querySelector('.user-row-email').value, GROUP);
    widget.querySelectorAll('.bot-info-add-user').forEach((button) => button.click());
    expectMessaging(false);
  });

  it('uses BYOM for a markup source even when its URL looks like the AEM connector', async () => {
    await load({ type: 'markup', url: 'https://api.aem.live/myorg/sites/mysite/source' });
    assert.equal(widget.querySelector('.bot-info-content-type').value, 'byom');
    expectMessaging(false);
  });

  it('defaults to email-only guidance for DA', async () => {
    await load({ type: 'markup', url: 'https://content.da.live/myorg/mysite/' });
    assert.equal(widget.querySelector('.bot-info-advanced-check').checked, true);
    assert.equal(widget.querySelector('.bot-info-content-type').value, 'byom');
    assert.equal(widget.querySelector('.bot-info-content-url').value, 'https://content.da.live/myorg/mysite/');
    expectMessaging(false);
  });

  it('defaults to Source Bus when no content source is configured', async () => {
    await load(undefined);
    assert.equal(widget.querySelector('.bot-info-advanced-check').checked, false);
    const options = [...widget.querySelectorAll('.bot-info-content-type option')]
      .map((option) => option.value);
    assert.equal(options.includes('da'), false);
    assert.equal(options.includes('byom'), true);
    expectMessaging(true);
  });
});
