const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../lib/rules-reload');

const MIN = 60000;
const at = (over) => R.shouldReload({ tab: 'vendors', visible: true, now: 100 * MIN, loadedAt: 70 * MIN, triedAt: 70 * MIN, ...over });

test('rules reload by themselves only on a rules screen, in front, and 30 minutes old', () => {
  assert.equal(at(), true);
  assert.equal(at({ loadedAt: 71 * MIN }), false);
  assert.equal(at({ visible: false }), false);
  for (const tab of R.RULE_TABS) assert.equal(at({ tab }), true, tab);
  for (const tab of ['social', 'component_library', 'currency_pricing', 'order_sheet', 'admin']) assert.equal(at({ tab }), false, tab);
});

test('a reload that failed is tried again after 5 minutes, not every minute', () => {
  assert.equal(at({ triedAt: 99 * MIN }), false);
  assert.equal(at({ triedAt: 95 * MIN }), true);
});

test('a whole day on a rules screen is 48 reloads (it was 288)', () => {
  let loadedAt = 0, count = 0;
  for (let now = 0; now <= 24 * 60 * MIN; now += R.LOOK_EVERY_MS) if (R.shouldReload({ tab: 'vendors', visible: true, now, loadedAt, triedAt: loadedAt })) { loadedAt = now; count++; }
  assert.equal(count, 48);
});

test('the page uses these rules, has no other timed reload, and reloads after the bulk field save', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'pages', 'index.js'), 'utf8');
  assert.match(page, /shouldReload\(\{ tab: activeTab/);
  assert.doesNotMatch(page, /5 \* 60 \* 1000|3 \* 60 \* 1000/);
  assert.match(page.slice(page.indexOf('const saveBulkMetafields'), page.indexOf('const openMetafieldEditor')), /fetchRules\(\)/);
});
