const ADMIN_BASE = 'https://api.aem.live';
const VERSION_PARAM_KEY = 'aem-api-version';

const CONTENT_TYPES = {
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
  txt: 'text/plain',
  html: 'text/html',
};

function leafExtension(url) {
  return url.match(/\.([^./]+)$/)?.[1];
}

function deriveContentType(url) {
  const ext = leafExtension(url);
  const ct = ext && CONTENT_TYPES[ext];
  if (!ct) {
    throw new Error(`aem-admin: cannot derive content-type for "${url}"`);
  }
  return ct;
}

/**
 * Normalized response envelope returned by every admin API call.
 *
 * @typedef {import('./admin-types.js').AdminResponse} AdminResponse
 */

/**
 * Parse org and site coords from an H6 admin API URL.
 * /{org}/sites/{site}/... → {org, site}; all other paths → {org, site: null}.
 *
 * @param {string} url - Full H6 admin URL
 * @returns {{org: string|null, site: string|null}}
 */
function coordsFromURL(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    const org = parts[0] ?? null;
    if (!org) return { org: null, site: null };
    if (parts[1] === 'sites' && parts[2]) {
      return { org, site: parts[2].replace(/\.json$/, '') };
    }
    return { org, site: null };
  } catch {
    return { org: null, site: null };
  }
}

/**
 * Create the admin client with optional default request init values.
 *
 * @param {RequestInit & {params?: Record<string, string>}} [defaults]
 *   `params` is merged under every call's own `opts.params` (call-site wins
 *   on key collisions); everything else is merged into every request's init.
 *   Explicit operation methods take precedence over defaults.
 */
function createAdmin(defaults = {}) {
  const { params: defaultParams, ...initDefaults } = defaults;

  async function request({
    method, url, body, contentType, params,
  }) {
    const mergedParams = { ...defaultParams, ...params };
    const inUrl = new URLSearchParams(url.split('?')[1] || '');
    let finalUrl = url;
    if (Object.keys(mergedParams).some((k) => !inUrl.has(k))) {
      const qs = new URLSearchParams();
      Object.entries(mergedParams).forEach(([k, v]) => {
        if (!inUrl.has(k)) qs.set(k, v);
      });
      finalUrl = `${url}${url.includes('?') ? '&' : '?'}${qs.toString()}`;
    }
    const init = { ...initDefaults, method };
    if (body !== undefined && body !== null) {
      init.body = body;
      if (contentType) {
        const headers = new Headers(init.headers);
        headers.set('content-type', contentType);
        init.headers = headers;
      }
    }
    try {
      const resp = await fetch(finalUrl, init);
      return {
        ok: resp.ok,
        status: resp.status,
        text: () => resp.text(),
        json: () => resp.json(),
        error: resp.headers.get('x-error') || '',
        request: { method, url: finalUrl },
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        text: () => Promise.reject(err),
        json: () => Promise.reject(err),
        error: err.message,
        request: { method, url: finalUrl },
      };
    }
  }

  // The published H6 access schema has no admin.requireAuth (H5-only field), so drop it.
  function stripUnsupported(url, body) {
    if (typeof body !== 'string' || !/\/access\.json$/.test(url.split('?')[0])) return body;
    try {
      const parsed = JSON.parse(body);
      if (!parsed?.admin || !('requireAuth' in parsed.admin)) return body;
      const { requireAuth, ...admin } = parsed.admin;
      return JSON.stringify({ ...parsed, admin });
    } catch {
      return body;
    }
  }

  function bindConfig(url) {
    const write = (method, body, opts) => {
      const init = { method, url, params: opts?.params };
      if (body !== undefined && body !== null) {
        init.body = stripUnsupported(url, body);
        init.contentType = deriveContentType(url);
      }
      return request(init);
    };
    return {
      select(subpath) {
        const clean = String(subpath).replace(/^\/+|\/+$/g, '');
        const dirUrl = url.replace(/\.[^./]+$/, '');
        return bindConfig(`${dirUrl}/${clean}`);
      },
      read: (opts) => request({ method: 'GET', url, params: opts?.params }),
      update: (body, opts) => write('POST', body, opts),
      create: (body, opts) => write('PUT', body, opts),
      remove: (opts) => request({ method: 'DELETE', url, params: opts?.params }),
      url,
    };
  }

  /**
   * H6 config URL pattern:
   *   org:     /{org}/config.json
   *   site:    /{org}/sites/{site}/config.json
   *   profile: /{org}/profiles/{profile}/config.json
   *
   * @param {{org: string, site?: string, profile?: string}} coords
   */
  function config({ org, site, profile }) {
    if (site && profile) {
      throw new Error('aem-admin: config coords cannot include both site and profile');
    }
    let base;
    if (site) base = `${ADMIN_BASE}/${org}/sites/${site}/config.json`;
    else if (profile) base = `${ADMIN_BASE}/${org}/profiles/${profile}/config.json`;
    else base = `${ADMIN_BASE}/${org}/config.json`;
    return bindConfig(base);
  }

  // H6 URL pattern: /{org}/sites/{site}/{op} — ref segment is gone
  function opBase(op, { org, site }) {
    return `${ADMIN_BASE}/${org}/sites/${site}/${op}`;
  }

  /**
   * @param {URL} url
   * @param {import('./admin-types.js').BoundCoordinates} coords
   * @returns {boolean}
   */
  function isInScope(url, coords) {
    const root = new URL(opBase('', coords)).pathname;
    return url.origin === ADMIN_BASE
      && (url.pathname === root.slice(0, -1) || url.pathname.startsWith(root));
  }

  function bindOperation(baseUrl, caps) {
    function join(path = '') {
      const p = String(path).replace(/^\//, '');
      return p ? `${baseUrl}/${p}` : baseUrl;
    }
    const all = {
      get: (path, opts) => request({ method: 'GET', url: join(path), params: opts?.params }),
      update: (path, body, opts) => {
        const init = { method: 'POST', url: join(path), params: opts?.params };
        if (body !== undefined && body !== null) {
          init.body = body;
          init.contentType = opts?.contentType ?? 'application/json';
        }
        return request(init);
      },
      remove: (path, opts) => request({ method: 'DELETE', url: join(path), params: opts?.params }),
      // H6 rejects `/*`: bulk must POST to the operation root. forceAsync lifts the sync limit.
      bulk: (payload, opts) => request({
        method: 'POST',
        url: `${baseUrl}/`,
        body: JSON.stringify({ ...payload, forceAsync: true }),
        contentType: opts?.contentType ?? 'application/json',
        params: opts?.params,
      }),
    };
    return { ...Object.fromEntries(caps.map((c) => [c, all[c]])), url: baseUrl };
  }

  function status(coords) { return bindOperation(opBase('status', coords), ['get', 'update']); }
  function preview(coords) { return bindOperation(opBase('preview', coords), ['get', 'update', 'remove', 'bulk']); }
  function live(coords) { return bindOperation(opBase('live', coords), ['get', 'update', 'remove', 'bulk']); }
  function code(coords) { return bindOperation(opBase('code', coords), ['get', 'update', 'remove']); }
  function log(coords) { return bindOperation(opBase('log', coords), ['get', 'update']); }
  function index(coords) { return bindOperation(opBase('index', coords), ['get', 'update', 'remove']); }
  function sitemap(coords) { return bindOperation(opBase('sitemap', coords), ['update']); }
  // H6 serves jobs under the plural `jobs` segment: /{org}/sites/{site}/jobs
  function job(coords) { return bindOperation(opBase('jobs', coords), ['get', 'remove']); }
  function psi(coords) { return bindOperation(opBase('psi', coords), ['get']); }
  // Org-level list of sites: /{org}/sites
  function sites({ org }) { return bindOperation(`${ADMIN_BASE}/${org}/sites`, ['get']); }
  function snapshot(coords) { return bindOperation(opBase('snapshot', coords), ['get', 'update', 'remove']); }

  /**
   * Read-only view of the site config merged with its inherited values.
   * H6 URL: /{org}/sites/{site}/config.json?aggregated=true
   *
   * @param {{org: string, site: string}} coords
   */
  function aggregated({ org, site }) {
    const url = `${ADMIN_BASE}/${org}/sites/${site}/config.json?aggregated=true`;
    return {
      read: (opts) => request({ method: 'GET', url, params: opts?.params }),
      url,
    };
  }

  function sidekick({ org, site }) {
    // Effective config preserves profile inheritance without introducing a second config API.
    const resource = aggregated({ org, site });
    const sidekickResource = {
      url: resource.url,
      async get(path, opts) {
        // H6 only exposes the aggregated site config; there is no per-path sidekick resource.
        if (String(path).replace(/^\//, '') !== 'config.json') {
          throw new Error(`aem-admin: unsupported sidekick path "${path}"`);
        }
        return sidekickResource.read(opts);
      },
      async read(opts) {
        const response = await resource.read(opts);
        if (!response.ok) return response;
        const json = async () => {
          const effectiveConfig = await response.json();
          if (!effectiveConfig || typeof effectiveConfig !== 'object' || Array.isArray(effectiveConfig)
            || (effectiveConfig.sidekick !== undefined && (!effectiveConfig.sidekick
              || typeof effectiveConfig.sidekick !== 'object'
              || Array.isArray(effectiveConfig.sidekick)))) {
            throw new Error('aem-admin: invalid effective Sidekick config');
          }
          const sidekickConfig = { ...effectiveConfig.sidekick };
          if (typeof sidekickConfig.editUrlPattern === 'string') {
            const sourceUrl = effectiveConfig.content?.source?.url;
            sidekickConfig.editUrl = typeof sourceUrl === 'string'
              ? sidekickConfig.editUrlPattern.replaceAll('{{contentSourceUrl}}', () => sourceUrl)
              : sidekickConfig.editUrlPattern;
          }
          return sidekickConfig;
        };
        return { ...response, json, text: async () => JSON.stringify(await json()) };
      },
    };
    return sidekickResource;
  }
  function medialog(coords) { return bindOperation(opBase('medialog', coords), ['get']); }

  /**
   * Return well-known admin URL suggestions for the given coords, suitable
   * for populating a datalist. Callers receive H6 URLs so no URL knowledge
   * is needed in the tool itself.
   *
   * @param {{org: string, site?: string}} coords
   * @returns {Array<{url: string, label: string}>}
   */
  function suggestions({ org, site }) {
    if (site) {
      return [
        { url: opBase('status', { org, site }), label: 'Status' },
        { url: opBase('preview', { org, site }), label: 'Preview' },
        { url: opBase('live', { org, site }), label: 'Live' },
        { url: `${ADMIN_BASE}/${org}/sites/${site}/config.json`, label: 'Site Config' },
        { url: `${ADMIN_BASE}/${org}/config.json`, label: 'Org Config' },
        { url: `${ADMIN_BASE}/${org}/profiles.json`, label: 'Profiles' },
        { url: `${ADMIN_BASE}/${org}/sites.json`, label: 'Sites' },
      ];
    }
    return [
      { url: `${ADMIN_BASE}/${org}/config.json`, label: 'Org Config' },
      { url: `${ADMIN_BASE}/${org}/profiles.json`, label: 'Profiles' },
      { url: `${ADMIN_BASE}/${org}/sites.json`, label: 'Sites' },
    ];
  }

  function raw(method, urlOrPath, body, opts) {
    const url = urlOrPath.startsWith('/') ? `${ADMIN_BASE}${urlOrPath}` : urlOrPath;
    const init = { method, url, params: opts?.params };
    if (body !== undefined && body !== null) {
      init.body = body;
      init.contentType = opts?.contentType ?? 'application/json';
    }
    return request(init);
  }

  function withRequestInit(extra) {
    return createAdmin({ ...defaults, ...extra });
  }

  /**
   * Derive a client that pins every request to the given admin API version.
   * Preserves other default params; no version removes only the version pin.
   * Non-mutating, like `withRequestInit` — the original client is unaffected.
   *
   * @param {string} [version]
   */
  function pinVersion(version) {
    const params = { ...defaultParams };
    if (version) params[VERSION_PARAM_KEY] = version;
    else delete params[VERSION_PARAM_KEY];
    return withRequestInit({ params });
  }

  return {
    config,
    aggregated,
    status,
    preview,
    live,
    code,
    log,
    index,
    sitemap,
    job,
    psi,
    sites,
    snapshot,
    sidekick,
    medialog,
    raw,
    isInScope,
    suggestions,
    coordsFromURL,
    withRequestInit,
    pinVersion,
  };
}

const admin = createAdmin();

export default admin;
