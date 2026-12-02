import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  methodUsesBody,
  canSend,
  buildRequest,
  failureHint,
  payloadHint,
} from '../../../tools/admin-edit/request.js';

const JSON_URL = 'https://admin.hlx.page/config/org/sites/site.json';
const YAML_URL = 'https://admin.hlx.page/config/org/sites/site.yaml';

describe('admin-edit:request.js', () => {
  describe('methodUsesBody', () => {
    it('is true only for POST and PUT', () => {
      const methods = ['GET', 'POST', 'PUT', 'DELETE'];
      assert.deepEqual(methods.filter(methodUsesBody), ['POST', 'PUT']);
    });
  });

  describe('canSend', () => {
    it('allows GET and DELETE regardless of the editor contents', () => {
      ['GET', 'DELETE'].forEach((method) => {
        assert.equal(canSend({ method, url: JSON_URL, body: '{ not json' }), true);
      });
    });

    it('allows a body-less POST and PUT', () => {
      ['POST', 'PUT'].forEach((method) => {
        assert.equal(canSend({ method, url: JSON_URL, body: '' }), true);
        assert.equal(canSend({ method, url: JSON_URL, body: '  \n' }), true);
      });
    });

    it('allows POST and PUT with valid JSON', () => {
      ['POST', 'PUT'].forEach((method) => {
        assert.equal(canSend({ method, url: JSON_URL, body: '{"a":1}' }), true);
      });
    });

    it('blocks POST and PUT with invalid JSON', () => {
      ['POST', 'PUT'].forEach((method) => {
        assert.equal(canSend({ method, url: JSON_URL, body: '{ not json' }), false);
      });
    });

    it('skips JSON validation for YAML urls', () => {
      assert.equal(canSend({ method: 'POST', url: YAML_URL, body: 'a: 1' }), true);
    });
  });

  describe('failureHint', () => {
    const url = 'https://admin.hlx.page/cache/o/s/main';

    it('lists the documented methods for a 405 on a known route', () => {
      assert.equal(
        failureHint({ status: 405, url }),
        'Method not allowed for this URL, documented: POST.',
      );
    });

    it('suggests another method for a 405 on an unknown route', () => {
      assert.match(failureHint({ status: 405, url: 'https://example.com/x' }), /choose another method/);
    });

    it('stays empty for other statuses', () => {
      [200, 401, 404, 500].forEach((status) => assert.equal(failureHint({ status, url }), ''));
    });
  });

  describe('payloadHint', () => {
    const base = 'https://admin.hlx.page';
    const NONE = /^No request payload for this call/;
    const TAKES = /^This call takes a request payload/;
    const OPTIONAL = /^The request payload is optional/;

    it('says GET shows the response and DELETE sends no payload', () => {
      assert.match(payloadHint({ method: 'GET', url: `${base}/preview/o/s/main/x` }), /response is shown/);
      assert.equal(payloadHint({ method: 'DELETE', url: `${base}/preview/o/s/main/x` }), 'No request payload.');
    });

    it('points out methods that are not documented for the route', () => {
      assert.equal(
        payloadHint({ method: 'GET', url: `${base}/cache/o/s/main` }),
        'GET is not documented for this URL, documented: POST.',
      );
      assert.equal(
        payloadHint({ method: 'DELETE', url: `${base}/config/o/sites/s/tokens.json` }),
        'DELETE is not documented for this URL, documented: GET, POST.',
      );
    });

    it('knows the single-resource operations take no payload', () => {
      [
        '/cache/o/s/main',
        '/cache/o/s/main/foo/bar',
        '/preview/o/s/main/foo',
        '/live/o/s/main/foo/bar',
        '/index/o/s/main/foo',
        '/sitemap/o/s/main/sitemap.xml',
        '/code/o/r/main/src/a.js',
        '/snapshot/o/s/main/snap/foo',
        '/snapshot/o/s/main/snap?publish=true',
        '/snapshot/o/s/main/snap/foo?publish=true',
        '/snapshot/o/s/main/snap?review=request',
        '/config/o/sites/s/tokens.json',
        '/config/o/profiles/p/tokens.json',
        '/config/o/sites/s.json?restoreVersion=3',
      ].forEach((path) => {
        assert.match(payloadHint({ method: 'POST', url: `${base}${path}` }), NONE, path);
      });
    });

    it('knows bulk, batch and config updates take a payload', () => {
      [
        '/status/o/s/main/*',
        '/preview/o/s/main/*',
        '/live/o/s/main/*',
        '/index/o/s/main/*',
        '/code/o/r/main',
        '/snapshot/o/s/main/snap',
        '/snapshot/o/s/main/snap/*',
        '/log/o/s/main',
        '/config/o.json',
        '/config/o/sites/s.json',
        '/config/o/sites/s/robots.txt',
        '/config/o/sites/s/content/query.yaml',
        '/config/o/sites/s/secrets.json',
      ].forEach((path) => {
        assert.match(payloadHint({ method: 'POST', url: `${base}${path}` }), TAKES, path);
      });
    });

    it('does not make claims for unknown routes, other hosts or invalid urls', () => {
      [
        `${base}/unknown/o/s/main/x`,
        `${base}/config/o/other`,
        'https://api.aem.live/o/sites/s/preview/foo',
        'not a url',
        '',
      ].forEach((url) => {
        assert.match(payloadHint({ method: 'POST', url }), OPTIONAL, url);
      });
    });
  });

  describe('buildRequest', () => {
    it('sends no body for GET and DELETE, even if the editor has content', () => {
      ['GET', 'DELETE'].forEach((method) => {
        assert.deepEqual(
          buildRequest({ method, url: JSON_URL, body: '{"a":1}' }),
          { method, url: JSON_URL },
        );
      });
    });

    it('sends no body for POST and PUT when the editor is empty or blank', () => {
      ['POST', 'PUT'].forEach((method) => {
        assert.deepEqual(
          buildRequest({ method, url: JSON_URL, body: '' }),
          { method, url: JSON_URL },
        );
        assert.deepEqual(
          buildRequest({ method, url: JSON_URL, body: ' \n ' }),
          { method, url: JSON_URL },
        );
      });
    });

    it('sends the editor contents for POST and PUT, leaving the content type to the client', () => {
      ['POST', 'PUT'].forEach((method) => {
        assert.deepEqual(
          buildRequest({ method, url: JSON_URL, body: '{"a":1}' }),
          {
            method, url: JSON_URL, body: '{"a":1}', opts: { contentType: undefined },
          },
        );
      });
    });

    it('uses text/yaml for YAML urls', () => {
      assert.deepEqual(
        buildRequest({ method: 'POST', url: YAML_URL, body: 'a: 1' }),
        {
          method: 'POST', url: YAML_URL, body: 'a: 1', opts: { contentType: 'text/yaml' },
        },
      );
    });
  });
});
