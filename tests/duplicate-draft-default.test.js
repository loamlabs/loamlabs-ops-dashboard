// Run with: npm test
// A Product Lab Duplicate copy starts as a DRAFT, and the window says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../lib/duplicate-copy');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('the default status is DRAFT and the line under the status choice is the agreed sentence', () => {
  assert.equal(D.DEFAULT_STATUS, 'DRAFT');
  assert.equal(D.DRAFT_NOTE, 'The copy is saved as a draft. Turn it on in Shopify when it is ready.');
});
test('the window starts on DRAFT (first open and every later open) and shows the draft line; choosing ACTIVE shows the BTI note instead', () => {
  const i = read('pages/index.js');
  assert.equal((i.match(/status: DEFAULT_STATUS/g) || []).length, 2, 'initial state and openDupModal');
  assert.ok(!/status: 'ACTIVE'/.test(i));
  assert.ok(i.includes("dupOptions.status === 'DRAFT' ? DRAFT_NOTE : STATUS_NOTE"));
});
test('the server also defaults to DRAFT when no status is sent, and still passes an explicit choice through', () => {
  const r = read('pages/api/duplicate-product.js');
  assert.ok(r.includes('newStatus: status || DEFAULT_STATUS') && !r.includes("status || 'ACTIVE'"));
  assert.ok(r.includes('const { newTitle, status, includeMedia, copyAddons } = options'));
});
