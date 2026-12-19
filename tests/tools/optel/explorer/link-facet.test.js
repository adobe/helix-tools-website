import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import LinkFacet from '../../../../tools/optel/explorer/elements/link-facet.js';

customElements.define('explorer-link-facet', LinkFacet);

describe('optel/explorer: organization domain links', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  function domainLink(query) {
    window.history.replaceState({}, '', `/tools/optel/explorer/explorer.html?${query}`);
    const facet = document.createElement('explorer-link-facet');
    const container = document.createElement('div');
    container.innerHTML = facet.createLabelHTML('emigrationbrewing.com');
    return new URL(container.querySelector('a').href);
  }

  it('does not carry organization host types into individual domain links', () => {
    const url = domainLink('domain=aem.live:all&view=month&domainkey=open&type=helix&type=aemcs&checkpoint=click&checkpoint=enter&startDate=2026-11-01&endDate=2026-11-30');

    assert.equal(url.pathname, '/tools/optel/explorer/explorer.html');
    assert.equal(url.searchParams.get('domain'), 'emigrationbrewing.com');
    assert.equal(url.searchParams.has('type'), false);
    assert.equal(url.searchParams.has('domainkey'), false);
    assert.equal(url.searchParams.get('view'), 'month');
    assert.deepEqual(url.searchParams.getAll('checkpoint'), ['click', 'enter']);
    assert.equal(url.searchParams.get('startDate'), '2026-11-01');
    assert.equal(url.searchParams.get('endDate'), '2026-11-30');
  });

  it('still generates domain links for other organizations without a type filter', () => {
    const url = domainLink('domain=example:all&view=week&domainkey=incognito');

    assert.equal(url.searchParams.get('domain'), 'emigrationbrewing.com');
    assert.equal(url.searchParams.get('view'), 'week');
    assert.equal(url.searchParams.has('domainkey'), false);
  });
});
