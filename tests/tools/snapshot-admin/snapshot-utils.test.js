/* eslint-env node */
import {
  describe, it, beforeEach, afterEach,
} from 'node:test';
import assert from 'node:assert/strict';
import { updateScheduledPublish } from '../../../tools/snapshot-admin/snapshot-utils.js';

const LOG = 'https://admin.hlx.page/log/o/s/main';
const WORKER = 'https://helix-snapshot-scheduler-prod.adobeaem.workers.dev/schedule';
const DATE = '2027-01-02T10:00:00.000Z';

describe('snapshot-admin:snapshot-utils.js', () => {
  describe('updateScheduledPublish', () => {
    const { fetch: originalFetch, setTimeout: originalSetTimeout } = global;
    let calls;
    let responses;

    beforeEach(() => {
      calls = [];
      responses = { [LOG]: [new Response('', { status: 201 })], [WORKER]: [new Response('{}')] };
      global.fetch = async (url, opts) => {
        calls.push({ url, body: JSON.parse(opts.body) });
        return responses[url].shift();
      };
    });

    afterEach(() => {
      global.fetch = originalFetch;
      global.setTimeout = originalSetTimeout;
    });

    it('records the intent before it schedules the snapshot with the same nonce', async () => {
      const result = await updateScheduledPublish('o', 's', 'my%20snap', DATE);

      assert.equal(result.status, 200);
      const { nonce } = calls[1].body;
      assert.match(nonce, /^[0-9a-f-]{36}$/);
      assert.deepEqual(calls, [
        {
          url: LOG,
          body: {
            entries: [{
              route: 'schedule-snapshot-intent', nonce, snapshotId: 'my%20snap', scheduledPublish: DATE,
            }],
          },
        },
        {
          url: WORKER,
          body: {
            org: 'o', site: 's', snapshotId: 'my%20snap', scheduledPublish: DATE, nonce,
          },
        },
      ]);
    });

    it('does not schedule the snapshot when the intent is not recorded', async () => {
      responses[LOG] = [new Response('', { status: 500, headers: { 'x-error': 'log failed' } })];

      const result = await updateScheduledPublish('o', 's', 'snap', DATE);

      assert.deepEqual(result, { status: 500, text: 'log failed' });
      assert.deepEqual(calls.map(({ url }) => url), [LOG]);
    });

    it('names the missing permission when the user may not record the intent', async () => {
      responses[LOG] = [new Response('', { status: 403 })];

      const result = await updateScheduledPublish('o', 's', 'snap', DATE);

      assert.deepEqual(result, { status: 403, text: 'You need publish permission to schedule a snapshot.' });
      assert.deepEqual(calls.map(({ url }) => url), [LOG]);
    });

    it('retries with the same nonce while the intent is not visible yet', async () => {
      responses[WORKER].unshift(new Response('', { status: 425 }));
      global.setTimeout = (callback) => callback();

      const result = await updateScheduledPublish('o', 's', 'snap', DATE);

      assert.equal(result.status, 200);
      assert.deepEqual(calls.map(({ url }) => url), [LOG, WORKER, WORKER]);
      assert.equal(calls[1].body.nonce, calls[2].body.nonce);
    });
  });
});
