import { loadSections } from '../../scripts/aem.js';
import { decorateMain } from '../../scripts/scripts.js';

const DISMISSED_KEY = 'aem-banner-dismissed';

function getDismissed() {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export default async function decorate(block) {
  // remember the dismissed text, so a new announcement shows again
  const text = block.textContent.trim();
  if (getDismissed() === text) {
    block.parentElement.remove();
    return;
  }

  decorateMain(block);
  await loadSections(block);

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
      localStorage.setItem(DISMISSED_KEY, text);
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
