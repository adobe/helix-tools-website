/* eslint-env node */
import {
  describe, it, beforeEach, afterEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';
import mockIms from '../helpers/mock-ims.js';

// Spying on fetch is the right call here (see TESTING.md): building the exchange and
// proxy requests is this helper's contract.
const ims = mockIms({ token: 'ims-token' });
const { fetchSiteResource, isSiteHost } = await import('../../utils/site-token.js');

const EXCHANGE = 'https://admin.hlx.page/auth/adobe/exchange';
const DAY = 24 * 60 * 60 * 1000;
const proxied = (url) => `https://da-etc.adobeaem.workers.dev/cors?url=${encodeURIComponent(url)}`;
const tokenFor = (siteToken, validFor = DAY) => () => Response.json({
  siteToken, siteTokenExpiry: Date.now() + validFor,
});

describe('isSiteHost()', () => {
  it('accepts only the site\'s own preview, live and review hosts', () => {
    const target = { org: 'acme', site: 'web' };
    [
      'main--web--acme.aem.page',
      'feature--web--acme.aem.live',
      'snap--main--web--acme.aem.reviews',
    ].forEach((host) => assert.equal(isSiteHost(host, target), true, host));
    [
      'web--acme.aem.page',
      'main--web--acme.aem.page.example.com',
      'main--other--acme.aem.page',
      'main--web--other.aem.page',
      'main--x-web--acme.aem.page',
      'main--web--acme.hlx.page',
      'www.acme.com',
    ].forEach((host) => assert.equal(isSiteHost(host, target), false, host));
  });

  it('matches org and site case-insensitively and literally', () => {
    assert.equal(isSiteHost('main--web--acme.aem.page', { org: 'ACME', site: 'Web' }), true);
    assert.equal(isSiteHost('main--webx--acme.aem.page', { org: 'acme', site: 'web.' }), false);
  });
});

describe('fetchSiteResource()', () => {
  const realFetch = global.fetch;
  let requests;
  let exchangeResponse;

  const exchanges = () => requests.filter(({ url }) => url === EXCHANGE);
  const authorizations = () => requests
    .filter(({ url }) => url !== EXCHANGE)
    .map(({ headers }) => headers.get('authorization'));

  beforeEach(() => {
    ims.reset();
    requests = [];
    exchangeResponse = tokenFor('site-token');
    global.fetch = async (url, init = {}) => {
      const request = {
        url,
        method: init.method ?? 'GET',
        redirect: init.redirect,
        headers: new Headers(init.headers),
        body: init.body,
      };
      requests.push(request);
      return url === EXCHANGE ? exchangeResponse(request) : new Response('ok');
    };
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('exchanges the Adobe token once per site and sends the site token through the proxy', async () => {
    const target = { org: 'acme', site: 'once' };
    const index = 'https://main--once--acme.aem.live/query-index.json?limit=1';
    const page = 'https://main--once--acme.aem.page/a';
    await fetchSiteResource(index, target);
    await fetchSiteResource(new URL(page), target, {
      method: 'HEAD', redirect: 'manual', headers: { accept: 'text/html' },
    });

    assert.deepEqual(requests.map(({ method, url }) => [method, url]), [
      ['POST', EXCHANGE],
      ['GET', proxied(index)],
      ['HEAD', proxied(page)],
    ]);
    assert.deepEqual(JSON.parse(requests[0].body), { org: 'acme', site: 'once', accessToken: 'ims-token' });
    assert.deepEqual(authorizations(), ['token site-token', 'token site-token']);
    assert.equal(requests[2].redirect, 'manual');
    assert.equal(requests[2].headers.get('accept'), 'text/html');
  });

  it('never sends the site token to other hosts', async () => {
    const target = { org: 'acme', site: 'hosts' };
    await fetchSiteResource('https://www.acme.com/page', target);
    await fetchSiteResource('https://main--other--acme.aem.page/page', target);

    assert.deepEqual(requests.map(({ url }) => url), [
      proxied('https://www.acme.com/page'),
      proxied('https://main--other--acme.aem.page/page'),
    ]);
    assert.deepEqual(authorizations(), [null, null]);
  });

  it('exchanges again when the site token is about to expire or the account changes', async () => {
    const target = { org: 'acme', site: 'renew' };
    const page = 'https://main--renew--acme.aem.page/';
    exchangeResponse = tokenFor('short', 60 * 1000);
    await fetchSiteResource(page, target);
    exchangeResponse = tokenFor('long');
    await fetchSiteResource(page, target);
    await fetchSiteResource(page, target);
    ims.token = 'other-account';
    await fetchSiteResource(page, target);

    assert.deepEqual(
      exchanges().map(({ body }) => JSON.parse(body).accessToken),
      ['ims-token', 'ims-token', 'other-account'],
    );
    assert.deepEqual(authorizations(), ['token short', 'token long', 'token long', 'token long']);
  });

  it('fetches without a site token for public sites and accounts without access', async () => {
    const answers = {
      public: () => Response.json({}),
      denied: () => new Response('', { status: 403 }),
    };
    exchangeResponse = ({ body }) => answers[JSON.parse(body).site]();
    const fetchBoth = () => Promise.all(Object.keys(answers).map((site) => fetchSiteResource(
      `https://main--${site}--acme.aem.page/`,
      { org: 'acme', site },
    )));
    await fetchBoth();
    await fetchBoth();

    assert.equal(exchanges().length, 2);
    assert.deepEqual(authorizations(), [null, null, null, null]);
  });

  [
    ['a server error', 'retry-5xx', () => new Response('', { status: 503 })],
    ['a network error', 'retry-offline', () => { throw new TypeError('Failed to fetch'); }],
  ].forEach(([failure, site, fail]) => {
    it(`exchanges again after ${failure}`, async () => {
      const warn = mock.method(console, 'warn', () => {});
      try {
        const target = { org: 'acme', site };
        const page = `https://main--${site}--acme.aem.page/`;
        exchangeResponse = fail;
        await fetchSiteResource(page, target);
        exchangeResponse = tokenFor('site-token');
        await fetchSiteResource(page, target);

        assert.equal(exchanges().length, 2);
        assert.deepEqual(authorizations(), [null, 'token site-token']);
      } finally {
        warn.mock.restore();
      }
    });
  });

  it('does not exchange without an Adobe sign-in', async () => {
    ims.token = undefined;
    await fetchSiteResource('https://main--anon--acme.aem.page/', { org: 'acme', site: 'anon' });

    assert.deepEqual(requests.map(({ url }) => url), [proxied('https://main--anon--acme.aem.page/')]);
    assert.deepEqual(authorizations(), [null]);
  });
});
