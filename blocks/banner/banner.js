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

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'banner-close';
  close.setAttribute('aria-label', 'Dismiss announcement');
  close.addEventListener('click', () => {
    try {
      localStorage.setItem(DISMISSED_KEY, text);
    } catch {
      // without storage, the banner shows again on the next page
    }
    block.parentElement.remove();
  });
  block.append(close);
}
