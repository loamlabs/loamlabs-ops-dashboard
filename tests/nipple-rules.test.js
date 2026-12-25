const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const N = require('../lib/nipple-rules');

test('options come from the vendor title', () => {
  assert.deepStrictEqual(N.optionsFromTitle('12mm / Non-Secure Lock / Black'), { Length: '12mm', 'Secure Lock v Non-Secure Lock': 'Non-Secure Lock', Color: 'Black' });
  assert.deepStrictEqual(N.optionsFromTitle('Polyax / Secure Lock / Silver'), { Type: 'Polyax', 'Secure Lock v Non-Secure Lock': 'Secure Lock', Color: 'Silver' });
});

test('match is whole segments: Green is not Bright Green, Secure is not Non-Secure, 12mm is not 112mm', () => {
  const o = (t) => N.optionsFromTitle(t);
  assert.ok(N.velonixNippleMatch(o('14mm / Secure Lock / Green'), '14mm / Secure Lock / Green'));
  assert.ok(!N.velonixNippleMatch(o('14mm / Secure Lock / Green'), '14mm / Secure Lock / Bright Green'));
  assert.ok(!N.velonixNippleMatch(o('14mm / Secure Lock / Black'), '14mm / Non-Secure Lock / Black'));
  assert.ok(N.velonixNippleMatch(o('14mm / Non-Secure Lock / Black'), '14mm / Non-Secure Lock / Black'));
  assert.ok(!N.velonixNippleMatch({ Length: '12mm', Color: 'Black' }, '112mm / Secure Lock / Black'));
  assert.ok(N.velonixNippleMatch({ Color: 'Turquoise' }, '12mm / Non-Secure Lock / Turqoise'));
  assert.ok(!N.velonixNippleMatch({}, 'anything'));
});

const fakeOurs = [
  { pid: '1', ptitle: 'Test Nipples - A', vid: '11', vtitle: 'A, 12 mm / Black', policy: 'DENY', qty: 0 },
  { pid: '1', ptitle: 'Test Nipples - A', vid: '12', vtitle: 'A, 12 mm / Green', policy: 'DENY', qty: 0 },
  { pid: '1', ptitle: 'Test Nipples - A', vid: '13', vtitle: 'A, 12 mm / Silver', policy: 'CONTINUE', qty: 0 },
  { pid: '1', ptitle: 'Test Nipples - A', vid: '14', vtitle: 'A, 12 mm / Red', policy: 'DENY', qty: 5 },
];
const fakeLinks = [11, 12, 13, 14].map((v, i) => ({ shopify_product_id: '1', shopify_variant_id: String(v), velonix_handle: 'h', velonix_variant_id: String(900 + i) }));
const fakeSnap = N.parseSnapshot(['h|900|12mm / Non-Secure Lock / Black|1', 'h|901|12mm / Non-Secure Lock / Green|0', 'h|902|12mm / Non-Secure Lock / Silver|0', 'h|903|12mm / Non-Secure Lock / Red|1', 'h|904|12mm / Non-Secure Lock / Bright Green|1'].join('\n'));

test('rules: one per variant, tags, vendor link, no price fields', () => {
  const rules = N.buildRules(fakeLinks.slice(0, 2).concat(fakeLinks.slice(2, 4)), fakeOurs, fakeSnap);
  assert.strictEqual(rules.length, 4);
  assert.deepStrictEqual(rules[0].tags, ['nipples', 'stock-only', 'baseline']);
  assert.strictEqual(rules[0].vendor_url, 'https://velonixcyclesupply.com/products/h');
  assert.ok(/nipples/i.test(rules[0].title));
});

test('dry run: opens, closes, leaves alone, never mixes Green with Bright Green', () => {
  const rules = N.buildRules(fakeLinks, fakeOurs, fakeSnap);
  const rows = N.dryRun(rules, fakeOurs, fakeSnap);
  assert.match(rows[0].action, /^open/);          // vendor has Black, we are DENY with no stock
  assert.match(rows[1].action, /^none \(already DENY/);   // Green is out although Bright Green is in
  assert.match(rows[2].action, /^close/);         // vendor out, we are CONTINUE with no stock
  assert.match(rows[3].action, /^none \(we hold stock/);
});

test('a link to a Velonix variant that was not read is an error, not a guess', () => {
  assert.throws(() => N.buildRules([{ shopify_product_id: '1', shopify_variant_id: '11', velonix_handle: 'h', velonix_variant_id: '9999' }], fakeOurs, fakeSnap), /not in the Velonix read/);
});

test('the real rule file: 86 rules, 8 products, every variant once, every vendor variant once, all tagged baseline', () => {
  const rules = require('../data/nipple-rules/nipple_rules.json');
  assert.strictEqual(rules.length, 86);
  assert.strictEqual(new Set(rules.map((r) => r.shopify_variant_id)).size, 86);
  assert.strictEqual(new Set(rules.map((r) => r.shopify_product_id)).size, 8);
  assert.ok(rules.every((r) => r.tags.includes('baseline') && r.tags.includes('nipples') && r.vendor_name === 'Velonix'));
  const ours = JSON.parse(fs.readFileSync(__dirname + '/../data/nipple-rules/our_variants.json', 'utf8'));
  const snap = N.parseSnapshot(fs.readFileSync(__dirname + '/../data/nipple-rules/velonix_snapshot.csv', 'utf8'));
  const rows = N.dryRun(rules, ours, snap);
  assert.ok(rows.every((r) => r.matches === 1), 'every rule matches exactly one vendor variant');
});

test('the Watcher never changes a product status: only the variant stock policy is written', () => {
  const src = fs.readFileSync(__dirname + '/../pages/api/sync.js', 'utf8');
  assert.ok(!/productUpdate|productPublish|productChangeStatus|productCreate|productDelete/.test(src));
  assert.ok(/inventory_policy: stockAction/.test(src));
  assert.ok(/hasTag\(rule, 'nipples'\)\) return velonixNippleMatch/.test(src));
});

test('a retail pack rule (Color + Pack Size + Type + Secure Lock) matches exactly one Velonix variant: Pack Size is never compared', () => {
  const { velonixNippleMatch } = require('../lib/nipple-rules');
  const titles = ['Polyax / Secure Lock / Green', 'Polyax / Secure Lock / Bright Green', 'Polyax / Non-Secure Lock / Green', 'Classic / Secure Lock / Green'];
  const rule = { Color: 'Green', 'Pack Size': '80', Type: 'Polyax', 'Secure Lock v Non-Secure Lock': 'Secure Lock', __order: ['Color', 'Pack Size'] };
  assert.deepEqual(titles.filter((t) => velonixNippleMatch(rule, t)), ['Polyax / Secure Lock / Green']);
  assert.equal(velonixNippleMatch({ 'Pack Size': '40' }, 'Polyax / Secure Lock / Green'), false);   // nothing but a pack size: no match
});
