import { BODY, documentedMethods, methodNames } from './routes.js';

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
 * One-line guidance on the request payload for the selected method and URL.
 * Informational only, it never changes what is sent.
 * @param {{method: string, url: string}} request
 * @returns {string}
 */
export function payloadHint({ method, url }) {
  const methods = documentedMethods(url);
  if (methods && !(method in methods)) {
    return `${method} is not documented for this URL, documented: ${methodNames(methods).join(', ')}.`;
  }
  if (method === 'GET') return 'The response is shown in the editor.';
  if (method === 'DELETE') return 'No request payload.';
  if (!methods) return 'The request payload is optional, leave the editor empty to send none.';
  return methods[method] === BODY
    ? 'This call takes a request payload, see the admin docs for its format.'
    : 'No request payload for this call, leave the editor empty.';
}

/**
 * Guidance appended to the console error column for responses the user can
 * act on by changing the request.
 * @param {{status: number, url: string}} response
 * @returns {string} hint, or '' if there is nothing to add
 */
export function failureHint({ status, url }) {
  if (status !== 405) return '';
  const methods = documentedMethods(url);
  return methods
    ? `Method not allowed for this URL, documented: ${methodNames(methods).join(', ')}.`
    : 'Method not allowed for this URL, choose another method.';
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
