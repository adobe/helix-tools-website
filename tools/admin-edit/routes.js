const H5_ADMIN_HOST = 'admin.hlx.page';

export const BODY = 'body';
export const NONE = 'none';

/**
 * @typedef {'body'|'none'} Payload whether a method takes a request payload
 * @typedef {{GET?: Payload, POST?: Payload, PUT?: Payload, DELETE?: Payload}} RouteMethods
 */

/**
 * Compiles a route template. `:name` matches one path segment, `{path}`
 * matches the rest of the path, and `*` is a literal (bulk operations).
 * @param {string} template
 * @param {RouteMethods} methods
 * @returns {{pattern: RegExp, methods: RouteMethods}}
 */
function route(template, methods) {
  const source = template
    .split('/')
    .map((part) => (part === '{path}'
      ? '.+'
      : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[a-zA-Z]+/g, '[^/]+')))
    .join('/');
  return { pattern: new RegExp(`^${source}$`), methods };
}

const READ = { GET: NONE };
const READ_DELETE = { GET: NONE, DELETE: NONE };
const CRUD = {
  GET: NONE, POST: BODY, PUT: BODY, DELETE: NONE,
};

/**
 * Config routes of one scope (org, site or profile).
 * @param {string} base
 * @param {{org?: boolean, content?: boolean}} [scope]
 */
function configRoutes(base, { org = false, content = false } = {}) {
  const routes = [
    route(`${base}.json`, CRUD),
    route(`${base}/secrets.json`, { GET: NONE, POST: BODY }),
    route(`${base}/secrets/:id.json`, READ_DELETE),
    route(`${base}/apiKeys.json`, { GET: NONE, POST: BODY }),
    route(`${base}/apiKeys/:id.json`, READ_DELETE),
    route(`${base}/versions.json`, READ),
    route(`${base}/versions/:id.json`, READ_DELETE),
  ];
  if (org) {
    routes.push(
      route(`${base}/users.json`, { GET: NONE, POST: BODY }),
      route(`${base}/users/:id.json`, READ_DELETE),
      route(`${base}/sites.json`, READ),
      route(`${base}/profiles.json`, READ),
    );
  } else {
    routes.push(
      route(`${base}/robots.txt`, { GET: NONE, POST: BODY }),
      route(`${base}/tokens.json`, { GET: NONE, POST: NONE }),
      route(`${base}/tokens/:id.json`, READ_DELETE),
    );
  }
  if (content) {
    routes.push(
      route(`${base}/content/query.yaml`, CRUD),
      route(`${base}/content/sitemap.yaml`, CRUD),
    );
  }
  return routes;
}

/**
 * Documented admin.hlx.page routes, from https://www.aem.live/docs/admin.html.
 * More specific templates come first. This is advisory: it guides the user but
 * never blocks a request, so it can lag behind the API.
 */
const ROUTES = [
  route('/status/:org/:site/:ref/*', { POST: BODY }),
  route('/status/:org/:site/:ref/{path}', READ),
  route('/live/:org/:site/:ref/*', { POST: BODY }),
  route('/live/:org/:site/:ref/{path}', { GET: NONE, POST: NONE, DELETE: NONE }),
  route('/preview/:org/:site/:ref/*', { POST: BODY }),
  route('/preview/:org/:site/:ref/{path}', { GET: NONE, POST: NONE, DELETE: NONE }),
  route('/index/:org/:site/:ref/*', { POST: BODY }),
  route('/index/:org/:site/:ref/{path}', { GET: NONE, POST: NONE, DELETE: NONE }),
  route('/code/:owner/:repo/:ref', { POST: BODY }),
  route('/code/:owner/:repo/:ref/{path}', { GET: NONE, POST: NONE, DELETE: NONE }),
  // the path is optional for cache purge
  route('/cache/:org/:site/:ref', { POST: NONE }),
  route('/cache/:org/:site/:ref/{path}', { POST: NONE }),
  route('/sitemap/:org/:site/:ref/{path}', { POST: NONE }),
  route('/log/:org/:site/:ref', { GET: NONE, POST: BODY }),
  route('/snapshot/:org/:site/main', READ),
  route('/snapshot/:org/:site/main/:id', { GET: NONE, POST: BODY, DELETE: NONE }),
  route('/snapshot/:org/:site/main/:id/*', { POST: BODY }),
  route('/snapshot/:org/:site/main/:id/{path}', { GET: NONE, POST: NONE, DELETE: NONE }),
  route('/job/:org/:site/:ref/:topic', READ),
  route('/job/:org/:site/:ref/:topic/:name', READ_DELETE),
  route('/job/:org/:site/:ref/:topic/:name/details', READ),
  route('/login', READ),
  route('/login/:org/:site/:ref', READ),
  route('/logout', READ),
  route('/profile', READ),
  route('/config/:org/aggregated/:site.json', READ),
  ...configRoutes('/config/:org', { org: true }),
  ...configRoutes('/config/:org/sites/:site', { content: true }),
  ...configRoutes('/config/:org/profiles/:profile'),
];

const METHOD_ORDER = ['GET', 'POST', 'PUT', 'DELETE'];

/**
 * Looks up what the docs say about an admin URL.
 * @param {string} url
 * @returns {RouteMethods|undefined} undefined when the URL is not a documented route
 */
export function documentedMethods(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return undefined; }
  if (parsed.hostname !== H5_ADMIN_HOST) return undefined;

  const found = ROUTES.find(({ pattern }) => pattern.test(parsed.pathname));
  if (!found) return undefined;

  // these query parameters turn the update into an action without a payload
  const { searchParams } = parsed;
  const isAction = searchParams.get('publish') === 'true'
    || searchParams.has('review')
    || searchParams.has('restoreVersion');
  return isAction && found.methods.POST ? { ...found.methods, POST: NONE } : found.methods;
}

/**
 * @param {RouteMethods} methods
 * @returns {string[]} the documented methods, in display order
 */
export function methodNames(methods) {
  return METHOD_ORDER.filter((m) => m in methods);
}
