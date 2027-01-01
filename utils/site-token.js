// @ts-check
import { getImsToken, waitForIms } from './ims.js';

export const CORS_PROXY_ORIGIN = 'https://da-etc.adobeaem.workers.dev';
const EXCHANGE_URL = 'https://admin.hlx.page/auth/adobe/exchange';
// renew a site token this long before it expires, so a long run doesn't fail midway
const MIN_TOKEN_VALIDITY = 5 * 60 * 1000;

/**
 * @typedef {{ org: string, site: string }} SiteTarget
 * @typedef {{ accessToken: string, until: number, token: Promise<string|undefined> }} CachedToken
 */

/** @type {Map<string, CachedToken>} */
const cache = new Map();

/** @param {string} value */
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether a host serves the site's preview, live or review content
 * (`{ref}--{site}--{org}.aem.page|live|reviews`): the only hosts a site token may go to.
 * @param {string} hostname
 * @param {SiteTarget} target
 * @returns {boolean}
 */
export function isSiteHost(hostname, { org, site }) {
  return new RegExp(
    `^[a-z0-9-]+--${escapeRegExp(site)}--${escapeRegExp(org)}\\.aem\\.(page|live|reviews)$`,
    'i',
  ).test(hostname);
}

/**
 * Exchanges the Adobe (IMS) token for a token to a site that requires sign-in.
 * @param {string} key
 * @param {CachedToken} entry
 * @param {SiteTarget} target
 * @returns {Promise<string|undefined>}
 */
async function exchange(key, entry, { org, site }) {
  // a transient failure must not stick: the next request tries again
  const forget = () => {
    if (cache.get(key) === entry) cache.delete(key);
  };
  try {
    const resp = await fetch(EXCHANGE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ org, site, accessToken: entry.accessToken }),
    });
    if (!resp.ok) {
      // a 4xx (e.g. 403: the account may not access the site) won't change, a 5xx may
      if (resp.status >= 500) forget();
      return undefined;
    }
    // no token for a public site
    const { siteToken, siteTokenExpiry } = await resp.json();
    if (!siteToken) return undefined;
    entry.until = Number(siteTokenExpiry) - MIN_TOKEN_VALIDITY;
    return siteToken;
  } catch (error) {
    forget();
    // eslint-disable-next-line no-console
    console.warn(`Could not get a site token for ${org}/${site}`, error);
    return undefined;
  }
}

/**
 * Returns a token for a site that requires sign-in, once per site and Adobe account.
 * @param {SiteTarget} target
 * @returns {Promise<string|undefined>} undefined if the site is public, the account may not
 *   access it, or the user isn't signed in
 */
export async function getSiteToken({ org, site }) {
  await waitForIms();
  const accessToken = getImsToken();
  if (!accessToken) return undefined;
  const key = `${org}/${site}`.toLowerCase();
  const cached = cache.get(key);
  if (cached?.accessToken === accessToken && cached.until > Date.now()) return cached.token;
  /** @type {CachedToken} */
  const entry = { accessToken, until: Infinity, token: Promise.resolve(undefined) };
  cache.set(key, entry);
  entry.token = exchange(key, entry, { org, site });
  return entry.token;
}

/**
 * Fetches a URL through a CORS proxy, as sites don't allow cross-origin reads. Adds the
 * site token if the URL is on one of the site's own hosts, so sites that require sign-in work.
 * @param {string|URL} url
 * @param {SiteTarget} target the site the user works on
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
export async function fetchSiteResource(url, target, init = {}) {
  const href = String(url);
  const headers = new Headers(init.headers);
  if (isSiteHost(new URL(href).hostname, target)) {
    const token = await getSiteToken(target);
    if (token) headers.set('authorization', `token ${token}`);
  }
  return fetch(`${CORS_PROXY_ORIGIN}/cors?url=${encodeURIComponent(href)}`, { ...init, headers });
}
