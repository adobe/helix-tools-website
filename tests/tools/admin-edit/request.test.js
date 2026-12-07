import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  methodUsesBody,
  canSend,
  buildRequest,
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
