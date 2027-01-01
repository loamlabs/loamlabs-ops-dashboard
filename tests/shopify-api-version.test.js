// Run with: npm test
// Batch 2: one Shopify API version constant; the daily-audit copy is gone; the Build Guard quantity call matches 2026-10.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SHOPIFY_API_VERSION } = require('../lib/shopify-api-version');
const root = path.join(__dirname, '..');
function walk(d, out = []) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (f.name === 'node_modules' || f.name.startsWith('.')) continue; const p = path.join(d, f.name); if (f.isDirectory()) walk(p, out); else if (/\.js$/.test(f.name)) out.push(p); } return out; }
const SOURCE = ['pages', 'lib', 'components'].flatMap((d) => walk(path.join(root, d))).filter((f) => !/shopify-api-version\.js$/.test(f));

test('the constant is a real quarterly version (YYYY-01/04/07/10) and is 2026-10', () => {
  assert.match(SHOPIFY_API_VERSION, /^20\d\d-(01|04|07|10)$/);
  assert.equal(SHOPIFY_API_VERSION, '2026-10');
});
test('no file in pages, lib or components spells out an Admin API version', () => {
  const bad = [];
  for (const f of SOURCE) {
    const s = fs.readFileSync(f, 'utf8');
    if (/admin\/api\/20\d\d-\d\d/.test(s) || /['"]20\d\d-(01|04|07|10)['"]/.test(s)) bad.push(path.relative(root, f));
  }
  assert.deepEqual(bad, []);
});
test('every file that uses the constant imports it from lib/shopify-api-version', () => {
  const bad = [];
  for (const f of SOURCE) {
    const s = fs.readFileSync(f, 'utf8');
    if (s.includes('SHOPIFY_API_VERSION') && !/shopify-api-version/.test(s)) bad.push(path.relative(root, f));
  }
  assert.deepEqual(bad, []);
});
test('the stale dashboard copy of the daily job and its only helper are gone, and nothing calls them', () => {
  assert.ok(!fs.existsSync(path.join(root, 'pages/api/run-daily-tasks.js')));
  assert.ok(!fs.existsSync(path.join(root, 'lib/weight-rule.js')));
  for (const f of SOURCE) assert.ok(!/run-daily-tasks/.test(fs.readFileSync(f, 'utf8')), f);
});
test('the Run Daily Audit button is gone; Shop Health says the job runs by itself', () => {
  const s = fs.readFileSync(path.join(root, 'components/tabs/ShopHealth.js'), 'utf8');
  assert.ok(!/runManualAuditReport|Run Daily Audit/.test(s)); assert.ok(s.includes('run by themselves at 9:00 am EST'));
  assert.ok(!/runManualAuditReport/.test(fs.readFileSync(path.join(root, 'pages/index.js'), 'utf8')));
});
test('Build Guard inventorySetQuantities: ignoreCompareQuantity is gone (2026-10 has no such field) and each quantity opts out with changeFromQuantity null', () => {
  const s = fs.readFileSync(path.join(root, 'lib/build-guard-shopify.js'), 'utf8');
  assert.ok(!s.includes('ignoreCompareQuantity'));
  assert.ok(s.includes('changeFromQuantity: null'));
});
test('the unused nipple-rules-create helper is removed', () => { assert.ok(!fs.existsSync(path.join(root, 'lib/nipple-rules-create.js'))); });
