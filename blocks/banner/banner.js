import { loadSections } from '../../scripts/aem.js';
import { decorateMain } from '../../scripts/scripts.js';

export default async function decorate(block) {
  decorateMain(block);
  await loadSections(block);
}
