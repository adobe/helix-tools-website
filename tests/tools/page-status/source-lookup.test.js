import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lookupSource, lookupAll } from '../../../tools/page-status/source-lookup.js';

const res = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

function mockAdmin(handler) {
  const calls = [];
  return {
    calls,
    status: (...args) => {
      assert.equal(args.length, 0);
      return {
        get: async (path, opts) => {
          calls.push({ path, params: opts?.params });
          return handler(path);
        },
      };
    },
  };
}

describe('lookupSource', () => {
  it('requests status with editUrl=auto', async () => {
    const admin = mockAdmin(() => res(200, { edit: { status: 200, lastModified: 'T' } }));
    await lookupSource(admin, '/');
    await lookupSource(admin, '/blog/post');
    assert.deepEqual(admin.calls, [
      { path: '/', params: { editUrl: 'auto' } },
      { path: '/blog/post', params: { editUrl: 'auto' } },
    ]);
  });

  it('returns lastModified when source exists', async () => {
    const admin = mockAdmin(() => res(200, { edit: { status: 200, lastModified: 'T' } }));
    assert.deepEqual(await lookupSource(admin, '/a'), { lastModified: 'T' });
  });

  it('returns missing when source is not found', async () => {
    const admin = mockAdmin(() => res(200, { edit: { status: 404 } }));
    assert.deepEqual(await lookupSource(admin, '/a'), { missing: true });
  });

  it('throws with edit status when lookup is forbidden', async () => {
    const admin = mockAdmin(() => res(200, { edit: { status: 403 } }));
    await assert.rejects(lookupSource(admin, '/a'), (e) => e.status === 403);
  });

  it('throws with response status on request failure', async () => {
    const admin = mockAdmin(() => res(429));
    await assert.rejects(lookupSource(admin, '/a'), (e) => e.status === 429);
  });
});

describe('lookupAll', () => {
  it('reports each result and limits concurrency', async () => {
    let active = 0;
    let peak = 0;
    const admin = {
      status: () => ({
        get: async (path) => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => { setTimeout(r, 1); });
          active -= 1;
          if (path.endsWith('/bad')) return res(500);
          return res(200, { edit: { status: 200, lastModified: path } });
        },
      }),
    };
    const paths = [...Array.from({ length: 10 }, (_, i) => `/p${i}`), '/bad'];
    const results = [];
    await lookupAll(admin, paths, {
      onResult: (path, result, error) => results.push({ path, result, error: error?.status }),
    });
    assert.equal(peak, 4);
    assert.equal(results.length, 11);
    assert.deepEqual(results.find((r) => r.path === '/bad'), { path: '/bad', result: undefined, error: 500 });
    assert.deepEqual(results.find((r) => r.path === '/p0').result, { lastModified: '/p0' });
  });

  it('stops starting lookups once aborted', async () => {
    const admin = { status: () => ({ get: async () => res(200, { edit: { status: 200, lastModified: 'T' } }) }) };
    const paths = Array.from({ length: 20 }, (_, i) => `/p${i}`);
    let count = 0;
    const signal = { aborted: false };
    await lookupAll(admin, paths, {
      signal,
      onResult: () => {
        count += 1;
        if (count === 2) signal.aborted = true;
      },
    });
    assert.ok(count < 20);
  });
});
