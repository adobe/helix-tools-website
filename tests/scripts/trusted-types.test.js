/* eslint-env node */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const ROOT = new URL('../../', import.meta.url);

describe('pages with a CSP', () => {
  execFileSync('git', ['ls-files', '*.html'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((path) => [path, readFileSync(new URL(path, ROOT), 'utf8')])
    .filter(([, html]) => html.includes('http-equiv="Content-Security-Policy"'))
    .forEach(([path, html]) => {
      it(`${path} requires Trusted Types and loads the default policy first`, () => {
        const { document } = new JSDOM(html).window;
        const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
        assert.match(csp.content, /require-trusted-types-for 'script'/);
        assert.equal(
          document.querySelector('script').outerHTML,
          '<script nonce="aem" src="/scripts/trusted-types.js"></script>',
        );
      });
    });
});

describe('scripts/trusted-types.js', () => {
  const policies = {};
  const dom = new JSDOM('', { runScripts: 'outside-only' });
  dom.window.trustedTypes = {
    createPolicy(name, rules) {
      policies[name] = rules;
      return rules;
    },
  };
  dom.window.eval(readFileSync(new URL('scripts/trusted-types.js', ROOT), 'utf8'));
  const { createHTML, createScript, createScriptURL } = policies.default;

  it('passes markup, scripts and script URLs through', () => {
    const html = '<p>hi</p><script>run()</script>';
    assert.equal(createHTML(html, 'TrustedHTML', 'Element innerHTML'), html);
    assert.equal(createScript('run()', 'TrustedScript', 'eval'), 'run()');
    assert.equal(createScriptURL('/x.js', 'TrustedScriptURL', 'HTMLScriptElement src'), '/x.js');
  });

  it('removes srcdoc from iframes', () => {
    const html = '<iframe srcdoc="<script>run()</script>"></iframe>';
    assert.equal(createHTML(html, 'TrustedHTML', 'Element innerHTML'), '<iframe></iframe>');
  });

  it('removes scripts from contextual fragments and document.write', () => {
    ['Range createContextualFragment', 'Document write'].forEach((sink) => {
      assert.equal(createHTML('<p>hi</p><script>run()</script>', 'TrustedHTML', sink), '<p>hi</p>');
    });
  });
});
