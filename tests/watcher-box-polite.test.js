// Run with: npm test   (no network)
// BOX (boxcomponents.com) is read the polite way, like Project321: an honest user agent, one try, no retry after a block, 5 seconds between pages,
// and its own call (?vendor=BOX) because polite rules are left out of the full morning run.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/watcher-fetch');

test('a rule whose vendor is BOX is polite, whatever the capitals or spaces', () => {
  for (const name of ['BOX', 'Box', 'box', ' BOX ']) assert.equal(F.isPoliteRule({ vendor_name: name, tags: [] }), true, name);
});

test('BOX rules wait 5 seconds between pages; other vendors keep their 1 second', () => {
  assert.equal(F.gapMs(F.isPoliteRule({ vendor_name: 'BOX' })), 5000);
  assert.equal(F.gapMs(F.isPoliteRule({ vendor_name: 'e*thirteen' })), 1000);
});

test('the vendors that were polite before still are, and the others are not', () => {
  assert.equal(F.isPoliteRule({ vendor_name: 'Project321' }), true);
  assert.equal(F.isPoliteRule({ vendor_name: 'Berd' }), false);
  assert.equal(F.isPoliteRule({ vendor_name: 'Boxxer Parts' }), false);
  assert.equal(F.isPoliteRule({ vendor_name: 'Berd', tags: ['polite'] }), true);
});

test('a polite fetch for BOX sends the honest agent and does not retry after a 429', async () => {
  let calls = 0, agent = null;
  const fetchFn = async (url, init) => { calls++; agent = init.headers['User-Agent']; return { ok: false, status: 429, text: async () => '' }; };
  await assert.rejects(() => F.fetchVendorText({ url: 'https://boxcomponents.com/products/x.js', polite: F.isPoliteRule({ vendor_name: 'BOX' }), fetchFn, sleep: async () => {} }), (e) => e.status === 429 && e.blocked === true);
  assert.equal(calls, 1);
  assert.equal(agent, F.HONEST_UA);
});
