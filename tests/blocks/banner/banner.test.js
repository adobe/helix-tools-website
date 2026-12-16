/* eslint-env node */
import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

// only the pure dismissal check is under test; keep the page bootstrap out of it
mock.module('../../../scripts/scripts.js', { namedExports: { decorateMain: () => {} } });
mock.module('../../../scripts/aem.js', { namedExports: { loadSections: async () => {} } });
const { isDismissed } = await import('../../../blocks/banner/banner.js');

const DISMISSED = 'Sat, 05 Dec 2026 19:05:31 GMT';

describe('banner:isDismissed', () => {
  it('shows a banner that was never dismissed', () => {
    assert.equal(isDismissed(null, DISMISSED), false);
  });

  it('hides the same banner after a dismissal', () => {
    assert.equal(isDismissed(DISMISSED, DISMISSED), true);
  });

  it('hides an older banner and shows a newer one', () => {
    assert.equal(isDismissed(DISMISSED, 'Fri, 04 Dec 2026 10:00:00 GMT'), true);
    assert.equal(isDismissed(DISMISSED, 'Sat, 05 Dec 2026 19:05:32 GMT'), false);
  });

  it('keeps a dismissed banner hidden when its date is missing', () => {
    assert.equal(isDismissed(DISMISSED, ''), true);
    assert.equal(isDismissed(DISMISSED, undefined), true);
  });

  it('ignores a stored value that is not a date', () => {
    assert.equal(isDismissed('Important: We are changing how you sign in', DISMISSED), false);
  });
});
