export const DEFAULT_METHOD = 'GET';

const BODY_METHODS = ['POST', 'PUT'];

/**
 * @param {string} method
 * @returns {boolean} true if the editor contents are sent as the request body
 */
export function methodUsesBody(method) {
  return BODY_METHODS.includes(method);
}

/**
 * @param {string} url
 * @returns {boolean}
 */
function isYamlUrl(url) {
  return url.endsWith('.yaml');
}

/**
 * Whether the request can be sent. Only POST and PUT carry the editor contents,
 * so only they require a valid body: an empty body is fine, and YAML endpoints
 * skip JSON validation.
 * @param {{method: string, url: string, body: string}} request
 * @returns {boolean}
 */
export function canSend({ method, url, body }) {
  if (!methodUsesBody(method) || !body.trim() || isYamlUrl(url)) return true;
  try {
    JSON.parse(body);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds the arguments for `admin.raw()`. The body is only sent for POST and
 * PUT, and only when the editor has non-whitespace content.
 * @param {{method: string, url: string, body: string}} request
 * @returns {{method: string, url: string, body?: string, opts?: {contentType?: string}}}
 */
export function buildRequest({ method, url, body }) {
  if (!methodUsesBody(method) || !body.trim()) return { method, url };
  return {
    method,
    url,
    body,
    opts: { contentType: isYamlUrl(url) ? 'text/yaml' : undefined },
  };
}
