import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePath,
  classifySequenceStatus,
  hasSourceListing,
  needsSourceLookup,
  fetchContentSourceType,
  buildDiffUrl,
  csvCellValue,
} from '../../../tools/page-status/utils.js';

describe('validatePath', () => {
  it('returns /* for empty input', () => assert.equal(validatePath(''), '/*'));
  it('returns /* for null', () => assert.equal(validatePath(null), '/*'));
  it('returns /* for undefined', () => assert.equal(validatePath(undefined), '/*'));

  it('appends /* to a bare path', () => assert.equal(validatePath('/blog'), '/blog/*'));
  it('normalises a path that already ends with /', () => assert.equal(validatePath('/blog/'), '/blog/*'));
  it('handles a multi-segment path', () => assert.equal(validatePath('/a/b/c'), '/a/b/c/*'));

  it('extracts path from a URL without protocol', () => {
    assert.equal(validatePath('example.com/foo/bar'), '/foo/bar/*');
  });

  it('extracts path from a URL with protocol', () => {
    assert.equal(validatePath('https://example.com/foo/bar'), '/foo/bar/*');
  });
});

describe('buildDiffUrl', () => {
  const BASE = 'https://tools.aem.live/tools/page-status/index.html';

  it('points Helix 5 results at their status job', () => {
    const url = buildDiffUrl(BASE, {
      org: 'adobe', site: 'site', job: 'job-1', folder: '/blog/',
    });
    assert.equal(url.pathname, '/tools/page-status/diff.html');
    assert.deepEqual([...url.searchParams], [['org', 'adobe'], ['site', 'site'], ['job', 'job-1']]);
  });

  it('points Helix 6 results, which have no job, at the listed folder', () => {
    const url = buildDiffUrl(BASE, { org: 'adobe', site: 'site', folder: '/blog/' });
    assert.deepEqual([...url.searchParams], [['org', 'adobe'], ['site', 'site'], ['folder', '/blog/']]);
  });
});

describe('classifySequenceStatus', () => {
  const OLD = '2024-01-01T00:00:00Z';
  const MID = '2024-06-01T00:00:00Z';
  const NEW = '2024-12-01T00:00:00Z';

  it('No source / negative when edit is invalid', () => {
    const r = classifySequenceStatus('not-a-date', MID, NEW);
    assert.equal(r.label, 'No source');
    assert.equal(r.modifier, 'negative');
  });

  it('Not previewed / positive when only edit date is valid', () => {
    const r = classifySequenceStatus(OLD, '', '');
    assert.equal(r.label, 'Not previewed');
    assert.equal(r.modifier, 'positive');
  });

  it('Not published / positive when edit ≤ preview, no publish', () => {
    const r = classifySequenceStatus(OLD, MID, '');
    assert.equal(r.label, 'Not published');
    assert.equal(r.modifier, 'positive');
  });

  it('Current / positive when edit ≤ preview ≤ publish', () => {
    const r = classifySequenceStatus(OLD, MID, NEW);
    assert.equal(r.label, 'Current');
    assert.equal(r.modifier, 'positive');
  });

  it('Pending changes / positive when preview > publish', () => {
    const r = classifySequenceStatus(OLD, NEW, MID);
    assert.equal(r.label, 'Pending changes');
    assert.equal(r.modifier, 'positive');
  });

  it('Pending changes / positive when edit > publish', () => {
    const r = classifySequenceStatus(NEW, MID, OLD);
    assert.equal(r.label, 'Pending changes');
    assert.equal(r.modifier, 'positive');
  });

  [undefined, null].forEach((edit) => {
    it(`No source / negative when edit is ${edit} and source is expected`, () => {
      const r = classifySequenceStatus(edit, MID, NEW);
      assert.equal(r.label, 'No source');
      assert.equal(r.modifier, 'negative');
    });
  });

  describe('without source listing', () => {
    const opts = { sourceExpected: false };
    [undefined, null].forEach((edit) => {
      it(`Not published when only preview exists [edit=${edit}]`, () => {
        const r = classifySequenceStatus(edit, MID, undefined, opts);
        assert.equal(r.label, 'Not published');
        assert.equal(r.modifier, 'positive');
      });

      it(`Current when only publish exists [edit=${edit}]`, () => {
        const r = classifySequenceStatus(edit, undefined, MID, opts);
        assert.equal(r.label, 'Current');
        assert.equal(r.modifier, 'positive');
      });

      it(`Current when preview ≤ publish [edit=${edit}]`, () => {
        const r = classifySequenceStatus(edit, MID, NEW, opts);
        assert.equal(r.label, 'Current');
        assert.equal(r.modifier, 'positive');
      });

      it(`Pending changes when preview > publish [edit=${edit}]`, () => {
        const r = classifySequenceStatus(edit, NEW, MID, opts);
        assert.equal(r.label, 'Pending changes');
        assert.equal(r.modifier, 'positive');
      });

      it(`No source when nothing exists [edit=${edit}]`, () => {
        const r = classifySequenceStatus(edit, undefined, undefined, opts);
        assert.equal(r.label, 'No source');
        assert.equal(r.modifier, 'negative');
      });
    });

    it('still uses edit date when present', () => {
      const r = classifySequenceStatus(NEW, MID, OLD, opts);
      assert.equal(r.label, 'Pending changes');
    });
  });

  describe('with unknown publish state', () => {
    const opts = { publishKnown: false };

    it('Publish unknown / notice when previewed after edit', () => {
      const r = classifySequenceStatus(OLD, MID, undefined, opts);
      assert.equal(r.label, 'Publish unknown');
      assert.equal(r.modifier, 'notice');
    });

    it('Publish unknown / notice when previewed without source listing', () => {
      const r = classifySequenceStatus(undefined, MID, undefined, {
        ...opts, sourceExpected: false,
      });
      assert.equal(r.label, 'Publish unknown');
      assert.equal(r.modifier, 'notice');
    });

    it('Pending changes when edit is newer than preview', () => {
      const r = classifySequenceStatus(NEW, MID, undefined, opts);
      assert.equal(r.label, 'Pending changes');
      assert.equal(r.modifier, 'positive');
    });

    it('Not previewed when only edit exists', () => {
      const r = classifySequenceStatus(OLD, undefined, undefined, opts);
      assert.equal(r.label, 'Not previewed');
    });

    it('No source when source is expected and missing', () => {
      const r = classifySequenceStatus(undefined, MID, undefined, opts);
      assert.equal(r.label, 'No source');
      assert.equal(r.modifier, 'negative');
    });
  });
});

describe('hasSourceListing', () => {
  it('bulk status lists google and onedrive', () => {
    assert.equal(hasSourceListing('google', false), true);
    assert.equal(hasSourceListing('onedrive', false), true);
  });

  it('bulk status does not list markup', () => {
    assert.equal(hasSourceListing('markup', false), false);
  });

  it('folder listings list sourcebus only', () => {
    assert.equal(hasSourceListing('sourcebus', true), true);
    assert.equal(hasSourceListing('google', true), false);
    assert.equal(hasSourceListing('onedrive', true), false);
    assert.equal(hasSourceListing('markup', true), false);
  });

  it('defaults to listed when type is unknown', () => {
    assert.equal(hasSourceListing(undefined, false), true);
    assert.equal(hasSourceListing(undefined, true), true);
  });
});

describe('needsSourceLookup', () => {
  it('folder listings need lookups for google, onedrive and unknown', () => {
    assert.equal(needsSourceLookup('google', true), true);
    assert.equal(needsSourceLookup('onedrive', true), true);
    assert.equal(needsSourceLookup(undefined, true), true);
  });

  it('folder listings do not for sourcebus and markup', () => {
    assert.equal(needsSourceLookup('sourcebus', true), false);
    assert.equal(needsSourceLookup('markup', true), false);
  });

  it('bulk status never does', () => {
    assert.equal(needsSourceLookup('google', false), false);
    assert.equal(needsSourceLookup(undefined, false), false);
  });
});

describe('classifySequenceStatus with unknown source', () => {
  it('Unknown / notice before the source is checked', () => {
    const r = classifySequenceStatus(undefined, '2024-01-01T00:00:00Z', undefined, {
      sourceKnown: false,
    });
    assert.equal(r.label, 'Unknown');
    assert.equal(r.modifier, 'notice');
  });
});

describe('fetchContentSourceType', () => {
  const mockAdmin = (responses) => {
    const calls = [];
    const resource = (name) => (...args) => {
      assert.equal(args.length, 0);
      return {
        read: async () => {
          calls.push(name);
          const res = responses[name];
          if (res instanceof Error) throw res;
          return res;
        },
      };
    };
    return { calls, aggregated: resource('aggregated'), sidekick: resource('sidekick') };
  };
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  const denied = { ok: false, status: 403 };

  it('reads the content source type from the sidekick config', async () => {
    const admin = mockAdmin({ sidekick: ok({ contentSourceType: 'markup' }) });
    assert.equal(await fetchContentSourceType(admin), 'markup');
    assert.deepEqual(admin.calls, ['sidekick']);
  });

  it('falls back to the aggregated config when the sidekick config has no source type', async () => {
    const admin = mockAdmin({
      sidekick: ok({}),
      aggregated: ok({ content: { source: { type: 'sourcebus' } } }),
    });
    assert.equal(await fetchContentSourceType(admin), 'sourcebus');
    assert.deepEqual(admin.calls, ['sidekick', 'aggregated']);
  });

  it('falls back to the aggregated config when the sidekick config fails', async () => {
    const admin = mockAdmin({
      sidekick: denied,
      aggregated: ok({ content: { source: { type: 'google' } } }),
    });
    assert.equal(await fetchContentSourceType(admin), 'google');
  });

  it('reads only the aggregated config for the browse flow', async () => {
    const admin = mockAdmin({ aggregated: ok({ content: { source: { type: 'sourcebus' } } }) });
    assert.equal(await fetchContentSourceType(admin, true), 'sourcebus');
    assert.deepEqual(admin.calls, ['aggregated']);
  });

  it('returns undefined when both configs fail', async () => {
    const admin = mockAdmin({ aggregated: denied, sidekick: new Error('boom') });
    assert.equal(await fetchContentSourceType(admin), undefined);
  });

  it('returns undefined when both requests throw', async () => {
    const admin = mockAdmin({ aggregated: new Error('boom'), sidekick: new Error('boom') });
    assert.equal(await fetchContentSourceType(admin), undefined);
  });
});

describe('csvCellValue', () => {
  const cell = (html) => {
    const td = document.createElement('td');
    td.innerHTML = html;
    return td;
  };
  const DATE = 'Mon, 01 Jan 2024 00:00:00 GMT';

  it('exports unchecked, failed and in-progress sources as Unknown', () => {
    assert.equal(csvCellValue(cell('<button class="check-source">Check</button>')), 'Unknown');
    assert.equal(csvCellValue(cell('<button class="check-source">Retry</button>')), 'Unknown');
    assert.equal(csvCellValue(cell('<span class="source-checking">Checking…</span>')), 'Unknown');
  });

  it('exports linked and plain dates as date strings', () => {
    const expected = new Date(DATE).toString();
    assert.equal(csvCellValue(cell(`<a href="#">${DATE}</a>`)), expected);
    assert.equal(csvCellValue(cell(DATE)), expected);
  });

  it('exports other text as is', () => {
    assert.equal(csvCellValue(cell('/blog/post')), '/blog/post');
    assert.equal(csvCellValue(cell('-')), '-');
  });
});
