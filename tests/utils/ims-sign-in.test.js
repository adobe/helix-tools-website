/* eslint-env node */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const ROOT = new URL('../../', import.meta.url);
// static and dynamic imports, and script elements
const LOADS = /(?:\bfrom|\bimport\s*\(?|<script\b[^>]*\bsrc=)\s*['"]([^'"]+)['"]/g;

// the repository paths of a page and of every script it loads, transitively
function scriptsLoadedBy(url, seen = new Set()) {
  const path = url.pathname.slice(ROOT.pathname.length);
  if (seen.has(path)) return seen;
  seen.add(path);
  if (!existsSync(url)) return seen;
  [...readFileSync(url, 'utf8').matchAll(LOADS)]
    .map(([, specifier]) => specifier)
    .filter((specifier) => /^\.{0,2}\//.test(specifier))
    .forEach((specifier) => {
      const base = specifier.startsWith('/') ? ROOT : url;
      scriptsLoadedBy(new URL(specifier.replace(/^\//, './'), base), seen);
    });
  return seen;
}

describe('utils/ims-sign-in.html', () => {
  it('never loads aem.js, whose RUM would report the token in the page URL', () => {
    const scripts = scriptsLoadedBy(new URL('utils/ims-sign-in.html', ROOT));
    assert.equal(scripts.has('utils/ims.js'), true);
    assert.equal(scripts.has('scripts/aem.js'), false);
  });
});
