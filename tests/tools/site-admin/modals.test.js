/* eslint-env node */
import {
  describe, it, before, beforeEach, mock,
} from 'node:test';
import assert from 'node:assert/strict';

mock.module('../../../blocks/modal/modal.js', {
  namedExports: {
    createModal: async () => {
      const block = document.createElement('div');
      block.innerHTML = '<dialog><div class="modal-content"></div></dialog>';
      document.querySelector('main').append(block);
      return { block, showModal: () => {} };
    },
  },
});

describe('site-admin:modals.js', () => {
  let openAddSiteModal;

  before(async () => {
    ({ openAddSiteModal } = await import('../../../tools/site-admin/helpers/modals.js'));
  });

  beforeEach(() => {
    document.body.innerHTML = '<main></main>';
  });

  it('starts the Add Site modal with built-in content selected when requested', async () => {
    await openAddSiteModal('org', '', '', null, null, 'sourcebus');

    const checkbox = document.querySelector('.content-sourcebus');
    const urlField = document.querySelector('.content-url-field');
    const urlInput = urlField.querySelector('input');
    assert.equal(checkbox.checked, true);
    assert.equal(urlField.getAttribute('aria-hidden'), 'true');
    assert.equal(urlInput.required, false);
    assert.equal(urlInput.disabled, true);
  });
});
