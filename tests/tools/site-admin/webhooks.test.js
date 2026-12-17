/* eslint-env node */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_WEBHOOKS, validateWebhookUrl, buildWebhookBody, normalizeWebhooks, canAddWebhook,
} from '../../../tools/site-admin/helpers/webhooks.js';

describe('site-admin:webhooks.js', () => {
  it('validateWebhookUrl', () => {
    assert.equal(validateWebhookUrl(''), 'URL is required');
    assert.equal(validateWebhookUrl('nope'), 'Enter a valid URL');
    assert.equal(validateWebhookUrl('http://example.com/h'), 'URL must use https');
    assert.equal(validateWebhookUrl(' https://example.com/h '), '');
  });

  it('buildWebhookBody omits empty secretId and trims url', () => {
    assert.deepEqual(buildWebhookBody({ url: ' https://e.com/h ' }), { url: 'https://e.com/h' });
    assert.deepEqual(buildWebhookBody({ url: 'https://e.com/h', secretId: '' }), { url: 'https://e.com/h' });
    assert.deepEqual(buildWebhookBody({ url: 'https://e.com/h', secretId: 's1' }), { url: 'https://e.com/h', secretId: 's1' });
  });

  it('normalizeWebhooks handles arrays, objects and junk', () => {
    assert.deepEqual(normalizeWebhooks(null), []);
    assert.deepEqual(normalizeWebhooks([]), []);
    assert.deepEqual(normalizeWebhooks([{ id: 'a', url: 'https://e.com', secretId: 's' }, { id: 'b' }]), [{ id: 'a', url: 'https://e.com', secretId: 's' }]);
    assert.deepEqual(normalizeWebhooks([{ id: 'a', url: 'https://e.com' }]), [{ id: 'a', url: 'https://e.com', secretId: '' }]);
    assert.deepEqual(normalizeWebhooks({ x: { url: 'https://e.com' } }), [{ id: 'x', url: 'https://e.com', secretId: '' }]);
  });

  it('canAddWebhook enforces the maximum', () => {
    assert.equal(MAX_WEBHOOKS, 2);
    assert.equal(canAddWebhook(0), true);
    assert.equal(canAddWebhook(1), true);
    assert.equal(canAddWebhook(2), false);
  });
});
