import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getContentSourceType,
  getScoreClass,
  isExpired,
  getDAEditorURL,
  compareSites,
  buildSiteConfig,
  getAccessScope,
  getAccessSecretIds,
  buildAccess,
  addAccessSecretId,
  removeAccessSecretId,
  validateSecretName,
  renderManageItem,
} from '../../../tools/site-admin/helpers/utils.js';

describe('site-admin:utils.js', () => {
  describe('getContentSourceType', () => {
    it('returns loading state when isLoading is true', () => {
      assert.deepEqual(getContentSourceType('', '', true), { type: 'loading', label: '...' });
    });

    it('returns unknown when both contentUrl and contentSourceType are empty', () => {
      assert.deepEqual(getContentSourceType('', ''), { type: 'unknown', label: '?' });
    });

    it('returns unknown when both are null/undefined', () => {
      assert.deepEqual(getContentSourceType(null, null), { type: 'unknown', label: '?' });
    });

    it('recognizes google source type', () => {
      assert.deepEqual(getContentSourceType('', 'google'), { type: 'google', label: 'Google Drive' });
    });

    it('recognizes onedrive source type', () => {
      assert.deepEqual(getContentSourceType('', 'onedrive'), { type: 'sharepoint', label: 'Sharepoint' });
    });

    it('displays sourcebus as AEM without a content URL', () => {
      assert.deepEqual(
        getContentSourceType(undefined, 'sourcebus'),
        { type: 'aem', label: 'AEM' },
      );
    });

    it('recognizes DA content URL with markup type', () => {
      assert.deepEqual(
        getContentSourceType('https://content.da.live/org/repo', 'markup'),
        { type: 'da', label: 'DA' },
      );
    });

    it('recognizes AEM content URL with markup type', () => {
      assert.deepEqual(
        getContentSourceType('https://author.adobeaemcloud.com/content', 'markup'),
        { type: 'aem', label: 'AEM' },
      );
    });

    it('recognizes the api.aem.live connector as AEM (helix 6)', () => {
      assert.deepEqual(
        getContentSourceType('https://api.aem.live/org/site/main', 'markup'),
        { type: 'aem', label: 'AEM' },
      );
    });

    it('falls back to BYOM for markup type with unrecognized URL', () => {
      assert.deepEqual(
        getContentSourceType('https://example.com/content', 'markup'),
        { type: 'byom', label: 'BYOM' },
      );
    });

    it('returns unknown for unrecognized source type', () => {
      assert.deepEqual(getContentSourceType('https://example.com', 'unknown-type'), { type: 'unknown', label: '?' });
    });
  });

  describe('getScoreClass', () => {
    it('returns good for scores >= 90', () => {
      assert.equal(getScoreClass(90), 'good');
      assert.equal(getScoreClass(100), 'good');
    });

    it('returns average for scores between 50 and 89', () => {
      assert.equal(getScoreClass(50), 'average');
      assert.equal(getScoreClass(89), 'average');
    });

    it('returns poor for scores below 50', () => {
      assert.equal(getScoreClass(49), 'poor');
      assert.equal(getScoreClass(0), 'poor');
    });
  });

  describe('isExpired', () => {
    it('returns false for null/undefined', () => {
      assert.equal(isExpired(null), false);
      assert.equal(isExpired(undefined), false);
    });

    it('returns true for a date in the past', () => {
      assert.equal(isExpired('2020-01-01T00:00:00Z'), true);
    });

    it('returns false for a date in the future', () => {
      assert.equal(isExpired('2099-01-01T00:00:00Z'), false);
    });
  });

  describe('compareSites', () => {
    const s = (name) => ({ name });

    it('places the selected site before all others', () => {
      assert.equal(compareSites(s('alpha'), s('selected'), 'selected', []), 1);
      assert.equal(compareSites(s('selected'), s('alpha'), 'selected', []), -1);
    });

    it('when both are non-selected, favorites come before non-favorites', () => {
      assert.equal(compareSites(s('fav'), s('plain'), null, ['fav']), -1);
      assert.equal(compareSites(s('plain'), s('fav'), null, ['fav']), 1);
    });

    it('when both are favorites, falls back to alphabetical order', () => {
      assert.ok(compareSites(s('alpha'), s('beta'), null, ['alpha', 'beta']) < 0);
      assert.ok(compareSites(s('beta'), s('alpha'), null, ['alpha', 'beta']) > 0);
    });

    it('when neither is a favorite, sorts alphabetically', () => {
      assert.ok(compareSites(s('apple'), s('banana'), null, []) < 0);
      assert.ok(compareSites(s('banana'), s('apple'), null, []) > 0);
    });

    it('ignores selected-site logic when selectedSite is null', () => {
      // 'selected' is just a normal non-favorite when selectedSite is null
      assert.ok(compareSites(s('selected'), s('apple'), null, []) > 0);
    });

    it('selected site sorts before favorites', () => {
      assert.equal(compareSites(s('selected'), s('fav'), 'selected', ['fav']), -1);
      assert.equal(compareSites(s('fav'), s('selected'), 'selected', ['fav']), 1);
    });
  });

  describe('buildSiteConfig', () => {
    describe('GitHub code source', () => {
      it('extracts owner and repo from a GitHub URL', () => {
        const result = buildSiteConfig({}, 'https://github.com/my-org/my-repo', 'https://content.da.live/org/repo');
        assert.equal(result.code.owner, 'my-org');
        assert.equal(result.code.repo, 'my-repo');
        assert.equal(result.code.source.type, 'github');
        assert.equal(result.code.source.url, 'https://github.com/my-org/my-repo');
      });

      it('only uses the first two path segments, ignoring trailing paths', () => {
        const result = buildSiteConfig({}, 'https://github.com/my-org/my-repo/tree/main', 'https://content.da.live/org/repo');
        assert.equal(result.code.owner, 'my-org');
        assert.equal(result.code.repo, 'my-repo');
      });
    });

    describe('BYOGIT code source', () => {
      it('uses the BYOGIT fixed source config when byogit is provided', () => {
        const result = buildSiteConfig({}, '', 'https://content.da.live/org/repo', { owner: 'prog-123', repo: 'repo-456' });
        assert.equal(result.code.owner, 'prog-123');
        assert.equal(result.code.repo, 'repo-456');
        assert.equal(result.code.source.type, 'byogit');
        assert.equal(result.code.source.secretId, 'cm-byog');
      });

      it('does not parse the code URL when byogit is provided', () => {
        assert.doesNotThrow(() => buildSiteConfig({}, '', 'https://content.da.live/org/repo', { owner: 'o', repo: 'r' }));
      });
    });

    describe('content source type detection', () => {
      it('creates a sourcebus source without a URL', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', '', null, 'sourcebus');
        assert.deepEqual(result.content, { source: { type: 'sourcebus' } });
      });

      it('removes the old source URL and id when switching to sourcebus', () => {
        const url = 'https://drive.google.com/drive/folders/OLD_FOLDER';
        const existing = { content: { source: { type: 'google', url, id: 'OLD_FOLDER' } } };
        const result = buildSiteConfig(existing, 'https://github.com/o/r', url, null, 'sourcebus');
        assert.deepEqual(result.content, { source: { type: 'sourcebus' } });
      });

      it('ignores a stale SharePoint URL when sourcebus is selected', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', 'https://company.sharepoint.com/site', null, 'sourcebus');
        assert.deepEqual(result.content.source, { type: 'sourcebus' });
      });

      it('supports sourcebus together with BYOGIT', () => {
        const result = buildSiteConfig({}, '', undefined, { owner: 'o', repo: 'r' }, 'sourcebus');
        assert.deepEqual(result.content.source, { type: 'sourcebus' });
        assert.equal(result.code.source.type, 'byogit');
      });

      it('switches from sourcebus back to a URL-based source', () => {
        const existing = { content: { source: { type: 'sourcebus' } } };
        const url = 'https://content.da.live/org/repo';
        const result = buildSiteConfig(existing, 'https://github.com/o/r', url);
        assert.deepEqual(result.content.source, { type: 'markup', url });
      });

      it('sets type to google and extracts folder id for Google Drive URLs', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', 'https://drive.google.com/drive/folders/FOLDER_ID_123');
        assert.equal(result.content.source.type, 'google');
        assert.equal(result.content.source.id, 'FOLDER_ID_123');
      });

      it('sets type to onedrive for SharePoint URLs', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', 'https://mycompany.sharepoint.com/sites/mysite');
        assert.equal(result.content.source.type, 'onedrive');
      });

      it('leaves type as markup for generic content URLs', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', 'https://content.da.live/org/repo');
        assert.equal(result.content.source.type, 'markup');
        assert.equal(result.content.source.url, 'https://content.da.live/org/repo');
      });

      it('does not set source.id for non-Google-Drive URLs', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', 'https://content.da.live/org/repo');
        assert.equal(result.content.source.id, undefined);
      });
    });

    describe('overlay configuration', () => {
      it('adds an overlay for URL-based content', () => {
        const url = 'https://example.com/overlay';
        const result = buildSiteConfig({}, 'https://github.com/o/r', 'https://content.da.live/o/r', null, '', url);
        assert.deepEqual(result.content.overlay, { type: 'markup', url });
      });

      it('supports an overlay with BYOGIT and built-in content', () => {
        const url = 'https://example.com/overlay';
        const result = buildSiteConfig({}, '', '', { owner: 'o', repo: 'r' }, 'sourcebus', url);
        assert.deepEqual(result.content.overlay, { type: 'markup', url });
        assert.deepEqual(result.content.source, { type: 'sourcebus' });
        assert.equal(result.code.source.type, 'byogit');
      });

      it('updates the overlay URL without mutating existing settings', () => {
        const overlay = { type: 'markup', url: 'https://example.com/old', suffix: '.html' };
        const existing = { content: { overlay, contentBusId: 'existing-bus' } };
        const url = 'https://example.com/new';
        const result = buildSiteConfig(existing, 'https://github.com/o/r', '', null, 'sourcebus', url);
        assert.deepEqual(result.content.overlay, { type: 'markup', url, suffix: '.html' });
        assert.equal(result.content.contentBusId, 'existing-bus');
        assert.equal(overlay.url, 'https://example.com/old');
      });

      it('removes an overlay when its URL is cleared', () => {
        const existing = { content: { overlay: { url: 'https://example.com/overlay' } } };
        const result = buildSiteConfig(existing, 'https://github.com/o/r', '', null, 'sourcebus', '');
        assert.equal(Object.hasOwn(result.content, 'overlay'), false);
        assert.equal(existing.content.overlay.url, 'https://example.com/overlay');
      });

      it('does not add an overlay for an empty optional URL', () => {
        const result = buildSiteConfig({}, 'https://github.com/o/r', '', null, 'sourcebus', '');
        assert.equal(Object.hasOwn(result.content, 'overlay'), false);
      });

      it('preserves an existing overlay when the argument is omitted', () => {
        const overlay = { url: 'https://example.com/overlay' };
        const result = buildSiteConfig({ content: { overlay } }, 'https://github.com/o/r', '', null, 'sourcebus');
        assert.deepEqual(result.content.overlay, overlay);
      });
    });

    describe('existing site config merging', () => {
      it('preserves contentBusId and content settings when switching to sourcebus', () => {
        const existing = {
          content: {
            contentBusId: 'existing-content-bus',
            overlay: { url: 'https://example.com/overlay' },
            source: { type: 'google', url: 'https://drive.google.com/drive/folders/OLD', id: 'OLD' },
          },
        };
        const result = buildSiteConfig(existing, 'https://github.com/o/r', '', null, 'sourcebus');
        assert.deepEqual(result.content, {
          contentBusId: 'existing-content-bus',
          overlay: { url: 'https://example.com/overlay' },
          source: { type: 'sourcebus' },
        });
        assert.equal(existing.content.source.type, 'google');
      });

      it('preserves contentBusId when switching from sourcebus to a URL-based source', () => {
        const existing = {
          content: { contentBusId: 'existing-content-bus', source: { type: 'sourcebus' } },
        };
        const url = 'https://content.da.live/org/repo';
        const result = buildSiteConfig(existing, 'https://github.com/o/r', url);
        assert.deepEqual(result.content, {
          contentBusId: 'existing-content-bus',
          source: { type: 'markup', url },
        });
      });

      it('preserves existing site fields', () => {
        const result = buildSiteConfig({ name: 'my-site', extra: 'preserved' }, 'https://github.com/o/r', 'https://content.da.live/org/repo');
        assert.equal(result.name, 'my-site');
        assert.equal(result.extra, 'preserved');
      });

      it('overwrites code and content with newly built values', () => {
        const existing = { code: { owner: 'old' }, content: { source: { type: 'old' } } };
        const result = buildSiteConfig(existing, 'https://github.com/new-org/new-repo', 'https://content.da.live/org/repo');
        assert.equal(result.code.owner, 'new-org');
        assert.equal(result.content.source.type, 'markup');
      });
    });
  });

  describe('getDAEditorURL', () => {
    it('returns null for null input', () => {
      assert.equal(getDAEditorURL(null), null);
    });

    it('returns null for empty string', () => {
      assert.equal(getDAEditorURL(''), null);
    });

    it('transforms content.da.live URL to DA editor URL', () => {
      assert.equal(
        getDAEditorURL('https://content.da.live/org/repo/path'),
        'https://da.live/#/org/repo/path',
      );
    });

    it('transforms stage-content.da.live URL to DA editor URL', () => {
      assert.equal(
        getDAEditorURL('https://stage-content.da.live/org/repo/path'),
        'https://da.live/#/org/repo/path',
      );
    });

    it('returns non-DA URLs unchanged', () => {
      assert.equal(
        getDAEditorURL('https://docs.google.com/spreadsheets/d/abc'),
        'https://docs.google.com/spreadsheets/d/abc',
      );
    });
  });
  describe('getAccessScope', () => {
    it('returns none for empty access', () => {
      assert.equal(getAccessScope({}), 'none');
      assert.equal(getAccessScope(undefined), 'none');
    });

    it('prefers site over preview and live', () => {
      assert.equal(getAccessScope({ site: {}, preview: {} }), 'site');
      assert.equal(getAccessScope({ preview: {} }), 'preview');
      assert.equal(getAccessScope({ live: {} }), 'live');
    });
  });

  describe('getAccessSecretIds', () => {
    it('returns empty array when unprotected', () => {
      assert.deepEqual(getAccessSecretIds({ admin: { role: {} } }), []);
    });

    it('collects unique ids across scopes', () => {
      assert.deepEqual(
        getAccessSecretIds({ preview: { secretId: ['a', 'b'] }, live: { secretId: ['b', 'c'] } }),
        ['a', 'b', 'c'],
      );
    });
  });

  describe('buildAccess', () => {
    it('keeps every existing secretId', () => {
      const access = { site: { allow: ['*@x.com'], secretId: ['cdn', 'qa'] } };
      assert.deepEqual(
        buildAccess(access, 'site', ['*@y.com'], ['cdn', 'qa']),
        { site: { allow: ['*@y.com'], secretId: ['cdn', 'qa'] } },
      );
    });

    it('preserves admin and unrelated entry fields', () => {
      const access = {
        admin: { role: { admin: ['a@x.com'] } },
        site: { allow: ['*@x.com'], secretId: ['cdn'], apiKeyId: ['k'] },
      };
      assert.deepEqual(buildAccess(access, 'preview', ['*@x.com'], ['cdn']), {
        admin: { role: { admin: ['a@x.com'] } },
        preview: { allow: ['*@x.com'], secretId: ['cdn'], apiKeyId: ['k'] },
      });
    });

    it('drops scope entries when switching to none', () => {
      const access = { admin: { role: {} }, live: { allow: ['*@x.com'], secretId: ['cdn'] } };
      assert.deepEqual(buildAccess(access, 'none', [], ['cdn']), { admin: { role: {} } });
    });

    it('omits empty allow and secretId', () => {
      assert.deepEqual(buildAccess({}, 'site', [], []), { site: {} });
    });

    it('does not mutate input', () => {
      const access = { site: { allow: ['*@x.com'], secretId: ['cdn'] } };
      buildAccess(access, 'live', [], []);
      assert.deepEqual(access, { site: { allow: ['*@x.com'], secretId: ['cdn'] } });
    });
  });

  describe('addAccessSecretId', () => {
    it('appends to every protected scope without duplicates', () => {
      const access = { admin: {}, preview: { secretId: ['cdn'] }, live: { allow: ['*@x.com'] } };
      assert.deepEqual(addAccessSecretId(access, 'qa'), {
        admin: {},
        preview: { secretId: ['cdn', 'qa'] },
        live: { allow: ['*@x.com'], secretId: ['qa'] },
      });
      assert.deepEqual(addAccessSecretId({ site: { secretId: ['qa'] } }, 'qa'), { site: { secretId: ['qa'] } });
    });
  });

  describe('removeAccessSecretId', () => {
    it('removes the id and drops empty secretId lists', () => {
      const access = { site: { allow: ['*@x.com'], secretId: ['cdn', 'qa'] }, live: { secretId: ['qa'] } };
      assert.deepEqual(removeAccessSecretId(access, 'qa'), {
        site: { allow: ['*@x.com'], secretId: ['cdn'] },
        live: {},
      });
    });
  });
  describe('validateSecretName', () => {
    it('accepts a blank name even when existing secrets are unknown', () => {
      assert.equal(validateSecretName('', null), '');
    });

    it('accepts a valid unused name', () => {
      assert.equal(validateSecretName('qa-automation_1', ['cdn']), '');
    });

    it('rejects invalid characters', () => {
      assert.match(validateSecretName('QA token', []), /lowercase letters/);
    });

    it('rejects an existing name', () => {
      assert.match(validateSecretName('cdn', ['cdn']), /already exists/);
    });

    it('rejects a name when existing secrets could not be loaded', () => {
      assert.match(validateSecretName('qa', null), /could not be loaded/);
    });
  });

  describe('renderManageItem', () => {
    const options = { iconName: 'key', showExpiration: true };

    it('shows the description and the roles of an API key', () => {
      const html = renderManageItem({
        id: 'BtbM9b',
        description: 'CI/CD pipeline key',
        roles: ['admin'],
        created: '2026-11-23T10:00:00.000Z',
        expiration: '2099-11-23T10:00:00.000Z',
      }, options);
      assert.match(html, /<span class="item-id">BtbM9b<\/span>/);
      assert.match(html, /<span class="item-details">CI\/CD pipeline key · admin<\/span>/);
      assert.match(html, /Created /);
      assert.match(html, /Expires /);
    });

    it('lists several roles', () => {
      const html = renderManageItem({ id: 'k1', roles: ['view', 'config'] }, options);
      assert.match(html, /<span class="item-details">view, config<\/span>/);
    });

    it('shows only the roles when there is no description', () => {
      const html = renderManageItem({ id: 'k1', roles: ['publish'] }, options);
      assert.match(html, /<span class="item-details">publish<\/span>/);
    });

    it('escapes the description and the roles', () => {
      const html = renderManageItem({
        id: 'k1',
        description: '<img src=x onerror=alert(1)>',
        roles: ['<b>admin</b>'],
      }, options);
      assert.ok(!html.includes('<img'));
      assert.ok(!html.includes('<b>'));
      assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt; · &lt;b&gt;admin&lt;\/b&gt;/);
    });

    it('shows no details for an item without a description or roles, like a secret', () => {
      const html = renderManageItem({ id: 'cdn', created: '2026-11-23T10:00:00.000Z' }, { iconName: 'lock' });
      assert.ok(!html.includes('item-details'));
      assert.match(html, /<span class="item-id">cdn<\/span>/);
    });
  });
});
