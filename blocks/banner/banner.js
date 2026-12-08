import { loadSections } from '../../scripts/aem.js';
import { decorateMain } from '../../scripts/scripts.js';

const DISMISSED_KEY = 'aem-banner-dismissed';
const TYPES = ['info', 'warn', 'error'];

function getDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

/**
 * Whether the banner was dismissed, i.e. it isn't newer than the last dismissal.
 * A missing or unparseable banner date counts as not newer; a missing or
 * unparseable dismissal value (e.g. from an earlier version) counts as none.
 *
 * @param {string|null} dismissed the stored dismissal date
 * @param {string} lastModified the banner's Last-Modified date
 * @returns {boolean}
 */
export function isDismissed(dismissed, lastModified) {
  const dismissedAt = Date.parse(dismissed);
  if (Number.isNaN(dismissedAt)) return false;
  return !(Date.parse(lastModified) > dismissedAt);
}

export default async function decorate(block) {
  // a newer banner shows again after a dismissal
  const { lastModified } = block.dataset;
  if (isDismissed(getDismissed(), lastModified)) {
    block.parentElement.remove();
    return;
  }

  decorateMain(block);
  await loadSections(block);

  // the type comes from the "Banner Type" section metadata, defaulting to info
  const type = block.querySelector('.section[data-banner-type]')?.dataset.bannerType.trim().toLowerCase();
  block.parentElement.classList.add(`banner-${TYPES.includes(type) ? type : 'info'}`);

  // keep the current page (e.g. a tool in use) open when following a banner link
  block.querySelectorAll('a[href]').forEach((a) => {
    a.target = '_blank';
  });

  const content = document.createElement('div');
  content.className = 'banner-content';
  content.append(...block.children);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'button outline banner-close';
  const label = document.createElement('span');
  label.className = 'banner-close-label';
  label.textContent = 'OK';
  close.append(label);
  close.setAttribute('aria-label', 'OK, dismiss announcement');
  close.addEventListener('click', () => {
    try {
      // without a Last-Modified header, remember when it was dismissed instead
      localStorage.setItem(DISMISSED_KEY, lastModified || new Date().toUTCString());
    } catch {
      // without storage, the banner shows again on the next page
    }
    // move keyboard focus on to the header, which follows the banner in the tab order
    const next = document.querySelector('header .header :is(a[href], button, [tabindex="0"])');
    block.parentElement.remove();
    next?.focus();
  });
  block.append(content, close);
}
