// Run with: npm test
// Batch 1: Product Lab vendor buttons, Duplicate flag, Variant-tab hub geometry, Component Library guards. No network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { filterLabRules, vendorsForCategory, isLabItem } = require('../lib/product-lab-filter');
const { fieldId, splitFields, buildRequests } = require('../lib/meta-edit');
const { readFile, saveFiles } = require('../lib/components-store');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/* ---------- 1. vendor buttons ---------- */
const R = (vendor, tags, title = vendor + ' thing', id) => ({ vendor_name: vendor, tags, title, shopify_variant_id: id || Math.random() });
const rules = [
  R('Hope', ['component:hub']), R('DT Swiss', ['component:hub']), R('Hope', ['component:rim']),
  R('Sapim', ['component:spoke']), R('Sapim', ['component:nipple']), R('Reserve', ['component:rim']),
  R('Hidden', ['component:hub', 'lab-ignore']), R('Tyres Inc', ['tire']),
];
const ALL = Array.from(new Set(rules.map((r) => r.vendor_name))).sort();

test('no type chosen: the vendor buttons are exactly what they were', () => {
  assert.deepEqual(vendorsForCategory(rules, 'all', ALL, []), ALL);
});
test('Hubs: only vendors with a hub (lab-ignore and non-lab products do not count)', () => {
  assert.deepEqual(vendorsForCategory(rules, 'component:hub', ALL, []), ['DT Swiss', 'Hope']);
});
test('Rims, Spokes, Nipples each show their own vendors', () => {
  assert.deepEqual(vendorsForCategory(rules, 'component:rim', ALL, []), ['Hope', 'Reserve']);
  assert.deepEqual(vendorsForCategory(rules, 'component:spoke', ALL, []), ['Sapim']);
  assert.deepEqual(vendorsForCategory(rules, 'component:nipple', ALL, []), ['Sapim']);
});
test('a ticked vendor stays visible so it can be unticked', () => {
  assert.deepEqual(vendorsForCategory(rules, 'component:spoke', ALL, ['Reserve']), ['Reserve', 'Sapim']);
});
test('the search box does not change the button list, but it does change the product list', () => {
  const a = vendorsForCategory(rules, 'component:hub', ALL, []);
  assert.deepEqual(a, ['DT Swiss', 'Hope']);
  assert.equal(filterLabRules(rules, { category: 'component:hub', search: 'hope' }).length, 1);
});
test('the list and the buttons use the same filter: every listed vendor is a button and every button has a listed product', () => {
  for (const cat of ['component:hub', 'component:rim', 'component:spoke', 'component:nipple']) {
    const listVendors = new Set(filterLabRules(rules, { category: cat }).map((r) => r.vendor_name));
    assert.deepEqual(vendorsForCategory(rules, cat, ALL, []), Array.from(listVendors).sort());
  }
  assert.equal(isLabItem(R('X', ['tire'])), false);
});
test('the list filter keeps the old vendor test and search', () => {
  assert.equal(filterLabRules(rules, { category: 'all', selectedVendors: ['Hope'] }).length, 2);
  assert.equal(filterLabRules(rules, { category: 'all', selectedVendors: ['Hope'], search: 'zzz' }).length, 0);
});
test('ProductLab.js uses the shared filter (no second inline copy)', () => {
  const s = read('components/tabs/ProductLab.js');
  assert.ok(s.includes('filterLabRules(') && s.includes('vendorsForCategory('));
  assert.ok(!s.includes("const labTags = ["));
  assert.ok(s.includes('vendorButtonNames.map'));
});

/* ---------- 2. Duplicate flag ---------- */
test('Duplicate button no longer follows the page-wide loading flag', () => {
  const s = read('components/tabs/ProductLab.js');
  assert.ok(!s.includes("{loading ? 'Processing...' : 'Duplicate'}"));
  assert.ok(s.includes("isDupBusy(product) ? 'Processing...' : 'Duplicate'") && s.includes('disabled={duplicating}'));
  const i = read('pages/index.js');
  const exec = i.slice(i.indexOf('const executeDuplication'), i.indexOf('const bulkSetAutoSync'));
  assert.ok(exec.includes('setDuplicating(true)') && exec.includes('setDuplicating(false)') && !exec.includes('setLoading'));
});

/* ---------- 3. Variant-tab hub geometry ---------- */
// the registry holds BOTH a product copy (built in) and a variant copy (from Shopify's definitions) of the same keys
const KEYS = ['hub_flange_diameter_left', 'hub_flange_diameter_right', 'hub_flange_offset_left', 'hub_flange_offset_right', 'hub_spoke_hole_diameter', 'berd_compatible'];
const registry = [].concat(...KEYS.map((k) => [{ key: k, target: 'product', type: 'number_decimal' }, { key: k, target: 'variant', type: 'number_decimal' }]), [{ key: '_variant_image_url', target: 'variant', type: 'url' }]);
const varFields = () => Object.fromEntries(KEYS.map((k, i) => [fieldId({ key: k, target: 'variant' }), String(10 + i)]));
const prodFields = () => Object.fromEntries(KEYS.map((k, i) => [fieldId({ key: k, target: 'product' }), String(50 + i)]));

test('variants only selected: the values typed on the Variant tab are sent (they used to be dropped)', () => {
  const { requests, empty } = buildRequests({ fields: varFields(), registry, selectedProducts: [], selectedVariants: ['v1', 'v2'], firstVariantProductId: 'p9' });
  assert.equal(empty, false); assert.equal(requests.length, 1);
  assert.equal(requests[0].targetType, 'ProductVariant'); assert.deepEqual(requests[0].ids, ['v1', 'v2']); assert.equal(requests[0].productId, 'p9');
  assert.deepEqual(requests[0].metafields.map((m) => m.key), KEYS); assert.equal(requests[0].metafields[0].value, '10');
});
test('products only selected: product-tab values go to the products', () => {
  const { requests } = buildRequests({ fields: prodFields(), registry, selectedProducts: ['p1'], selectedVariants: [] });
  assert.equal(requests.length, 1); assert.equal(requests[0].targetType, 'Product'); assert.equal(requests[0].metafields[0].value, '50');
});
test('both selected: each tab value goes to its own level, nothing crosses', () => {
  const { requests } = buildRequests({ fields: { ...varFields(), ...prodFields() }, registry, selectedProducts: ['p1'], selectedVariants: ['v1'], firstVariantProductId: 'p1' });
  assert.equal(requests.length, 2);
  const p = requests.find((r) => r.targetType === 'Product'), v = requests.find((r) => r.targetType === 'ProductVariant');
  assert.equal(p.metafields.find((m) => m.key === 'hub_spoke_hole_diameter').value, '54');
  assert.equal(v.metafields.find((m) => m.key === 'hub_spoke_hole_diameter').value, '14');
});
test('only a Variant-tab value with both selected writes only variants (no product write)', () => {
  const { requests } = buildRequests({ fields: varFields(), registry, selectedProducts: ['p1'], selectedVariants: ['v1'] });
  assert.equal(requests.length, 1); assert.equal(requests[0].targetType, 'ProductVariant');
});
test('empty, conflict and untouched fields are skipped; the thumbnail url goes as imageUrl', () => {
  const f = { [fieldId({ key: KEYS[0], target: 'variant' })]: '_CONFLICT_', [fieldId({ key: KEYS[1], target: 'variant' })]: '', [fieldId({ key: '_variant_image_url', target: 'variant' })]: 'https://x/y.png' };
  const r = buildRequests({ fields: f, registry, selectedProducts: [], selectedVariants: ['v1'] });
  assert.equal(r.requests.length, 1); assert.deepEqual(r.requests[0].metafields, []); assert.equal(r.requests[0].imageUrl, 'https://x/y.png');
  assert.equal(buildRequests({ fields: {}, registry, selectedProducts: ['p'], selectedVariants: [] }).empty, true);
});
test('a key that exists at one level only still works; old product_/variant_ prefixes are stripped', () => {
  const reg = [{ key: 'product_foo', target: 'product', type: 'single_line_text_field' }, { key: 'variant_bar', target: 'variant', type: 'single_line_text_field' }];
  const s = splitFields({ [fieldId(reg[0])]: 'a', [fieldId(reg[1])]: 'b' }, reg);
  assert.equal(s.productFields[0].key, 'foo'); assert.equal(s.variantFields[0].key, 'bar');
});
test('index.js uses the level-aware id everywhere in the editor and no longer looks fields up by key alone', () => {
  const i = read('pages/index.js');
  assert.ok(i.includes('buildMetaRequests(') && i.includes('metaFieldId('));
  assert.ok(!i.includes('metaEditFields[m.key]'));
  assert.ok(!i.includes('trackValue(reg.key'));
});

/* ---------- 4. Component Library guards ---------- */
const sha = (t) => crypto.createHash('sha1').update(t).digest('hex');
function fakeGithub(rowsIn) {
  let text = JSON.stringify(rowsIn, null, 2); let s = sha(text); const commits = [];
  const fetchFn = async (url, init = {}) => {
    const m = /contents\/component-data\/([\w-]+)\.json/.exec(url);
    if (m && (init.method || 'GET') === 'GET') return m[1] === 'rims' ? { ok: true, status: 200, json: async () => ({ sha: s, size: text.length }), text: async () => text } : { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    const b = /git\/blobs\/(\w+)/.exec(url);
    if (b) return { ok: true, status: 200, text: async () => text };
    if (m && init.method === 'PUT') { const body = JSON.parse(init.body); commits.push(m[1]); if (m[1] === 'rims') { text = Buffer.from(body.content, 'base64').toString('utf8'); s = sha(text); } return { ok: true, status: 200, json: async () => ({ content: { sha: s } }) }; }
    throw new Error('unexpected ' + url);
  };
  return { fetchFn, commits };
}
const mk = (n) => ({ shopify_variant_id: String(1000 + n), Title: `Rim ${n}`, Vendor: 'Acme', 'Option1 Value': '29"', 'Option2 Value': '28h', 'Variant Metafield: custom.rim_erd [number_decimal]': 600 });
const many = (n) => Array.from({ length: n }, (_, i) => mk(i + 1));
test('a delete is REFUSED and nothing is written when the live Shopify check is missing or fails', async () => {
  for (const statusLookup of [null, async () => { throw new Error('Shopify 429'); }]) {
    const g = fakeGithub(many(10)); const ctx = { fetchFn: g.fetchFn, repo: 'o/r', pat: 'x' };
    const cur = await readFile({ ...ctx, name: 'rims' });
    const res = await saveFiles({ ...ctx, confirmDelete: true, statusLookup, changes: { rims: many(10).filter((r, i) => i !== 4) }, baseShas: { rims: cur.sha } });
    assert.equal(res.status, 502); assert.equal(res.body.code, 'STATUS_UNKNOWN'); assert.deepEqual(g.commits, []);
  }
});
test('the API route gives a plain message with the reason, and the filter text is fixed', () => {
  const c = read('pages/api/components.js');
  assert.ok(c.includes("result.body.code === 'STATUS_UNKNOWN'") && c.includes('lookupWhy'));
  const l = read('components/tabs/ComponentLibrary.js');
  assert.ok(!l.includes('customers see all rows') && l.includes('hidden from customers'));
});
