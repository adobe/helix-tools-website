import { loadSections } from '../../scripts/aem.js';
import { decorateMain } from '../../scripts/scripts.js';

export default async function decorate(block) {
  const response = await fetch('/banner.plain.html');
  if (response.status !== 200) {
    block.parentElement.remove();
    return;
  }
  const html = await response.text();
  const main = document.createElement('main');
  main.innerHTML = html;
  if (!main.textContent.trim()) {
    block.parentElement.remove();
    return;
  }
  block.replaceChildren(...main.childNodes);
  decorateMain(block);
  await loadSections(block);

  block.parentElement.hidden = false;
}
