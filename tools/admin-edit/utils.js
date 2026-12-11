// @ts-check
// This is the only tool that takes a raw admin URL, so it picks the backend
// from the typed host instead of going through admin-compat.
import h5Admin from '../../scripts/helix-admin.js';
import h6Admin from '../../scripts/aem-admin.js';

/**
 * @param {string} url
 */
export default function adminForURL(url) {
  try {
    return new URL(url).hostname === 'admin.hlx.page' ? h5Admin : h6Admin;
  } catch {
    return h6Admin;
  }
}
