/**
 * Pure helpers for the site `webhooks` config collection
 * (`/{org}/sites/{site}/config/webhooks.json`; items: `{ id, url, secretId? }`).
 */

export const MAX_WEBHOOKS = 2;

/**
 * Validates a webhook URL: must parse and use https.
 * @param {string} value
 * @returns {string} error message, or '' when valid
 */
export const validateWebhookUrl = (value) => {
  const trimmed = (value || '').trim();
  if (!trimmed) return 'URL is required';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return 'Enter a valid URL';
  }
  if (parsed.protocol !== 'https:') return 'URL must use https';
  return '';
};

/**
 * Builds the request body for creating/updating a webhook.
 * @param {{ url: string, secretId?: string }} input empty secretId = no secret
 * @returns {{ url: string, secretId?: string }}
 */
export const buildWebhookBody = ({ url, secretId } = {}) => {
  const body = { url: (url || '').trim() };
  if (secretId) body.secretId = secretId;
  return body;
};

/**
 * Normalizes a webhooks read response (array, or object keyed by id) to a list.
 * @param {*} data
 * @returns {Array<{ id: string, url: string, secretId: string }>}
 */
export const normalizeWebhooks = (data) => {
  let list = [];
  if (Array.isArray(data)) list = data;
  else if (data && typeof data === 'object') {
    list = Object.entries(data).map(([key, value]) => ({ id: key, ...value }));
  }
  return list
    .filter((w) => w && typeof w.url === 'string' && w.url)
    .map((w) => ({
      id: typeof w.id === 'string' ? w.id : '',
      url: w.url,
      secretId: typeof w.secretId === 'string' ? w.secretId : '',
    }));
};

/**
 * @param {number} count current number of webhooks
 * @returns {boolean} whether another webhook may be added
 */
export const canAddWebhook = (count) => count < MAX_WEBHOOKS;
