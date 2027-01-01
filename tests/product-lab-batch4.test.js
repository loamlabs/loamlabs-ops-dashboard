// Run with: npm test
// Batch 4: Global Edit field list from live definitions, safer Duplicate, the honest Create button. No network: Shopify is a fake.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../lib/metafield-panel');
const D = require('../lib/duplicate-copy');
const E = require('../lib/meta-edit');
const APPLIES = require('../lib/metafield-applies-to.json').appliesTo;
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const def = (key, type = 'single_line_text_field', owner = 'PRODUCT', validations = []) => ({ namespace: 'custom', key, type: { name: type }, validations, ownerType: owner });

/* ---------- 1. the field list comes from the live definitions ---------- */
test('registry: built from the definitions, grouped by Backend 1 "applies to", a field for several types appears under each', () => {
  const reg = P.buildRegistry([def('hub_flange_diameter_left', 'number_decimal'), def('rim_depth_mm', 'number_decimal'), def('pairing_key'), def('wheel_spec_model'), def('vendor_logo', 'file_reference')]);
  const by = (k) => reg.find((r) => r.key === k);
  assert.deepEqual(by('hub_flange_diameter_left').categories, ['HUB']);
  assert.deepEqual(by('rim_depth_mm').categories, ['RIM']);
  assert.deepEqual(by('pairing_key').categories.sort(), ['ACCESSORY', 'HUB', 'RIM']);              // "rim, hub, accessory"
  assert.ok(['RIM', 'HUB', 'SPOKE', 'NIPPLE', 'VALVESTEM', 'FREEHUB', 'ADDON', 'ACCESSORY'].every((g) => by('wheel_spec_model').categories.includes(g)));   // "all parts"
  assert.ok(by('vendor_logo').defined);
});
test('registry: a definition added next month shows up by itself (General until it is sorted); other namespaces are left out', () => {
  const reg = P.buildRegistry([def('brand_new_thing', 'number_integer'), { namespace: 'shopify', key: 'material', type: { name: 'list.metaobject_reference' }, ownerType: 'PRODUCT', validations: [] }, { namespace: 'reviews', key: 'rating', type: { name: 'rating' }, ownerType: 'PRODUCT', validations: [] }]);
  const n = reg.find((r) => r.key === 'brand_new_thing'); assert.deepEqual(n.categories, ['GENERAL']); assert.equal(n.type, 'number_integer');
  assert.ok(!reg.some((r) => r.key === 'material' || r.key === 'rating'));
});
test('registry: the same key at product and variant level gives two entries (so a value keeps its level); helpers stay', () => {
  const reg = P.buildRegistry([def('hub_flange_offset_left', 'number_decimal', 'PRODUCT'), def('hub_flange_offset_left', 'number_decimal', 'PRODUCTVARIANT')]);
  assert.deepEqual(reg.filter((r) => r.key === 'hub_flange_offset_left').map((r) => r.target).sort(), ['product', 'variant']);
  assert.ok(reg.some((r) => r.key === 'shopify_variant_id' && r.helper) && reg.some((r) => r.key === '_variant_image_url'));
});
test('registry: choices from the definition become the options; freehub fields also sit with the freehub bodies', () => {
  const reg = P.buildRegistry([def('hub_type', 'single_line_text_field', 'PRODUCT', [{ name: 'choices', value: '["Straight Pull","J-Bend"]' }]), def('freehub_variant_map', 'json', 'PRODUCTVARIANT')]);
  assert.deepEqual(reg.find((r) => r.key === 'hub_type').options, ['Straight Pull', 'J-Bend']);
  assert.ok(reg.find((r) => r.key === 'freehub_variant_map').categories.includes('FREEHUB') && reg.find((r) => r.key === 'freehub_variant_map').categories.includes('HUB'));
});
test('stale fields (acc_rim_width_min/max, model, hub_spoke_distribution, spoke_rounding_rule) drop out; a group someone ticked in Admin is kept; real accessory width fields are present', () => {
  const prev = ['acc_rim_width_min', 'acc_rim_width_max', 'model', 'hub_spoke_distribution', 'spoke_rounding_rule'].map((key) => ({ key, label: key, categories: ['RIM'], target: 'product', type: 'single_line_text_field' }))
    .concat([{ key: 'freehub', label: 'x', categories: ['SPOKE'], target: 'variant', type: 'list.single_line_text_field' }]);
  const reg = P.buildRegistry([def('accessory_compatible_rim_width_min_mm', 'number_decimal', 'PRODUCTVARIANT'), def('accessory_compatible_rim_width_max_mm', 'number_decimal', 'PRODUCTVARIANT'), def('wheel_spec_model'), def('freehub', 'list.single_line_text_field', 'PRODUCTVARIANT')], prev);
  for (const stale of ['acc_rim_width_min', 'acc_rim_width_max', 'model', 'hub_spoke_distribution', 'spoke_rounding_rule']) assert.ok(!reg.some((r) => r.key === stale), stale);
  assert.ok(reg.some((r) => r.key === 'accessory_compatible_rim_width_min_mm') && reg.some((r) => r.key === 'wheel_spec_model'));
  assert.ok(reg.find((r) => r.key === 'freehub' && r.target === 'variant').categories.includes('SPOKE'));
});
test('every definition Backend 1 listed lands in at least one group; the hub geometry fields are under Hub', () => {
  const defs = Object.keys(APPLIES).map((k) => def(k));
  const reg = P.buildRegistry(defs); const counts = P.groupCounts(reg);
  assert.equal(Object.keys(APPLIES).length, reg.filter((r) => r.defined).length);
  assert.ok(reg.filter((r) => r.defined).every((r) => r.categories.length >= 1));
  for (const k of ['hub_flange_diameter_left', 'hub_flange_diameter_right', 'hub_flange_offset_left', 'hub_flange_offset_right', 'hub_spoke_hole_diameter']) assert.ok(reg.find((r) => r.key === k).categories.includes('HUB'), k);
  assert.ok(counts.HUB.product > 5 && counts.RIM.product > 5 && counts.PRESET.product > 5);
});
test('input kind follows the definition type', () => {
  const k = (type, options) => P.inputKind({ type, options });
  assert.equal(k('boolean'), 'boolean'); assert.equal(k('number_decimal'), 'number'); assert.equal(k('number_integer'), 'number');
  assert.equal(k('single_line_text_field', ['a']), 'choice'); assert.equal(k('list.single_line_text_field', ['a']), 'list-choice'); assert.equal(k('list.single_line_text_field'), 'list');
  assert.equal(k('json'), 'json'); assert.equal(k('file_reference'), 'file'); assert.equal(k('list.variant_reference'), 'list'); assert.equal(k('variant_reference'), 'text'); assert.equal(k('single_line_text_field'), 'text');
});
test('values: lists are saved as a proper JSON list, JSON and numbers are checked, file fields are never sent', () => {
  const R = (type) => ({ key: 'f', type });
  assert.deepEqual(P.prepareValue(R('list.single_line_text_field'), 'a, b ,c'), { ok: true, value: '["a","b","c"]' });
  assert.deepEqual(P.prepareValue(R('list.single_line_text_field'), '["x","y"]'), { ok: true, value: '["x","y"]' });
  assert.equal(P.prepareValue(R('list.number_integer'), '1, 2').value, '[1,2]'); assert.equal(P.prepareValue(R('list.number_integer'), '1, x').ok, false);
  assert.equal(P.prepareValue(R('json'), '{"a":1}').ok, true); assert.equal(P.prepareValue(R('json'), '{a:').ok, false);
  assert.equal(P.prepareValue(R('number_decimal'), '12.5').value, '12.5'); assert.equal(P.prepareValue(R('number_decimal'), 'abc').ok, false); assert.equal(P.prepareValue(R('number_integer'), '2.5').ok, false);
  const reg = [{ key: 'vendor_logo', target: 'product', type: 'file_reference' }, { key: 'pairing_key', target: 'product', type: 'single_line_text_field' }, { key: 'rim_depth_mm', target: 'product', type: 'number_decimal' }];
  const r = E.buildRequests({ fields: { [E.fieldId(reg[0])]: 'gid://x', [E.fieldId(reg[1])]: 'K', [E.fieldId(reg[2])]: 'no' }, registry: reg, selectedProducts: ['1'], selectedVariants: [] });
  assert.deepEqual(r.requests[0].metafields.map((m) => m.key), ['pairing_key']); assert.equal(r.errors.length, 1); assert.match(r.errors[0], /not a number/);
});
test('Add New Metafield: a defined name is added with its real type; an undefined one is refused with a plain sentence', () => {
  const reg = P.buildRegistry([def('rim_width_band', 'list.single_line_text_field')]);
  const ok = P.addDefinedField(reg, 'custom.rim_width_band', 'HUB'); assert.equal(ok.ok, true);
  const f = ok.registry.find((r) => r.key === 'rim_width_band'); assert.equal(f.type, 'list.single_line_text_field'); assert.ok(f.categories.includes('HUB') && f.categories.includes('RIM'));
  const no = P.addDefinedField(reg, 'my_own_thing', 'RIM'); assert.equal(no.ok, false); assert.match(no.message, /Only metafields that are defined in Shopify can be added/); assert.equal(no.registry, reg);
});
test('page wiring: the registry is rebuilt from the live definitions, the old hand list is not merged in, new groups and input kinds are in the panel', () => {
  const i = read('pages/index.js');
  assert.ok(i.includes('buildRegistry(d.definitions, prev)') && i.includes('GROUP_ORDER') && i.includes('addDefinedField('));
  assert.ok(!i.includes("const newDefs = d.definitions"));
  assert.ok(i.includes('file-note') && i.includes("'number' : 'text'"));
});

/* ---------- 2. Duplicate ---------- */
const mf = (key, value = 'v', ns = 'custom', type = 'single_line_text_field') => ({ namespace: ns, key, value, type });
test('copy plan: BTI and stock-guard fields and the four add-on links are skipped by default; the box copies exactly the four add-on fields', () => {
  const src = [mf('bti_part_number'), mf('bti_sync_authority'), mf('build_guard_state'), mf('build_guard_off'), mf('optional_addon_gids'), mf('required_addon_variants'), mf('required_addon_by_freehub'), mf('addon_exclusive_group'), mf('pairing_key'), mf('weight_g'), mf('material', 'x', 'shopify')];
  const off = D.planCopy(src, { level: 'variant' });
  assert.deepEqual(off.copy.map((m) => m.key), ['pairing_key', 'weight_g']); assert.equal(off.skipped.length, 8);
  const on = D.planCopy(src, { level: 'variant', copyAddons: true });
  assert.deepEqual(on.copy.map((m) => m.key).sort(), ['addon_exclusive_group', 'optional_addon_gids', 'pairing_key', 'required_addon_by_freehub', 'required_addon_variants', 'weight_g']);
  assert.deepEqual(on.skipped.map((s) => s.key).sort(), ['bti_part_number', 'bti_sync_authority', 'build_guard_off', 'build_guard_state']);
  assert.ok(!D.planCopy(src, { level: 'product' }).copy.some((m) => m.key === 'weight_g'), 'the retired product-level weight is still never copied');
});

// a fake Shopify: pages of 100 metafields, variants, metafieldsSet with optional failures, metafieldsDelete
function fakeShop({ sourceProductMeta, sourceVariants, newCarried = {}, failKeys = [], failAll = false }) {
  const sets = []; const deletes = [];
  const owners = { 'gid://src': sourceProductMeta };
  sourceVariants.forEach((v) => { owners[v.id] = v.metafields; });
  const gql = async (query, vars) => {
    if (query === D.VARIANTS_QUERY) return { data: { product: { variants: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: sourceVariants.map((v) => ({ id: v.id, title: v.title, metafields: { pageInfo: { hasNextPage: v.metafields.length > 100, endCursor: v.metafields.length > 100 ? '100' : null }, nodes: v.metafields.slice(0, 100) } })) } } } };
    if (query === D.OWNER_QUERY) { const all = owners[vars.id] || newCarried[vars.id] || []; const start = vars.after ? Number(vars.after) : 0; const page = all.slice(start, start + 100); const more = start + 100 < all.length; return { data: { node: { metafields: { pageInfo: { hasNextPage: more, endCursor: more ? String(start + 100) : null }, nodes: page } } } }; }
    if (query === D.SET_MUTATION) {
      sets.push(vars.metafields);
      if (failAll) return { errors: [{ message: 'Throttled' }] };
      const userErrors = vars.metafields.map((m, i) => (failKeys.includes(m.key) ? { field: ['metafields', String(i), 'value'], elementIndex: i, message: 'Value is invalid' } : null)).filter(Boolean);
      return { data: { metafieldsSet: { metafields: [], userErrors } } };
    }
    if (query === D.DELETE_MUTATION) { deletes.push(...vars.metafields); return { data: { metafieldsDelete: { deletedMetafields: [], userErrors: [] } } }; }
    throw new Error('unexpected query');
  };
  return { gql, sets, deletes };
}
const newProduct = { id: 'gid://new', variants: { edges: [{ node: { id: 'gid://nv1', title: 'A' } }] } };

test('a source with 120 product metafields is copied in full (no cap at 50)', async () => {
  const many = Array.from({ length: 120 }, (_, i) => mf('field_' + i));
  const shop = fakeShop({ sourceProductMeta: many, sourceVariants: [{ id: 'gid://sv1', title: 'A', metafields: [mf('pairing_key')] }] });
  const r = await D.copyMetafields({ gql: shop.gql, sourceId: 'gid://src', newProduct });
  assert.equal(r.attempted, 121); assert.equal(r.copied, 121); assert.equal(r.failed.length, 0);
  assert.equal(shop.sets.flat().filter((m) => m.ownerId === 'gid://new').length, 120);
  assert.ok(shop.sets.every((b) => b.length <= 25), 'sent in batches of 25');
  const described = D.describeResult(r); assert.equal(described.warn, false); assert.match(described.text, /121 metafields copied/);
});
test('a variant with 130 metafields is read in full too', async () => {
  const many = Array.from({ length: 130 }, (_, i) => mf('vf_' + i));
  const shop = fakeShop({ sourceProductMeta: [], sourceVariants: [{ id: 'gid://sv1', title: 'A', metafields: many }] });
  const r = await D.copyMetafields({ gql: shop.gql, sourceId: 'gid://src', newProduct }); assert.equal(r.copied, 130);
});
test('skipped fields are reported by name, copied when the box is ticked, and removed from the copy when Shopify carried them over itself', async () => {
  const src = [mf('bti_part_number', 'X1'), mf('build_guard_state'), mf('optional_addon_gids', '[]', 'custom', 'list.single_line_text_field'), mf('pairing_key')];
  const carried = { 'gid://new': [mf('bti_part_number', 'X1'), mf('pairing_key')], 'gid://nv1': [mf('bti_sync_authority', 'true')] };
  const off = fakeShop({ sourceProductMeta: src, sourceVariants: [{ id: 'gid://sv1', title: 'A', metafields: [] }], newCarried: carried });
  const r = await D.copyMetafields({ gql: off.gql, sourceId: 'gid://src', newProduct });
  assert.deepEqual(off.sets.flat().map((m) => m.key), ['pairing_key']);
  assert.deepEqual(r.skipped.map((s) => s.key).sort(), ['bti_part_number', 'build_guard_state', 'optional_addon_gids']);
  assert.deepEqual(off.deletes.map((d) => d.ownerId + ':' + d.key).sort(), ['gid://new:bti_part_number', 'gid://nv1:bti_sync_authority']); assert.equal(r.cleaned, 2);
  const text = D.describeResult(r).text; assert.match(text, /Deliberately not copied: .*bti_part_number/);
  const on = fakeShop({ sourceProductMeta: src, sourceVariants: [{ id: 'gid://sv1', title: 'A', metafields: [] }] });
  await D.copyMetafields({ gql: on.gql, sourceId: 'gid://src', newProduct, copyAddons: true });
  assert.deepEqual(on.sets.flat().map((m) => m.key).sort(), ['optional_addon_gids', 'pairing_key']);
});
test('a failed metafieldsSet field gives the amber notice with names and reasons, not plain success', async () => {
  const shop = fakeShop({ sourceProductMeta: [mf('pairing_key'), mf('rim_depth_mm', 'abc', 'custom', 'number_decimal'), mf('lead_time_days')], sourceVariants: [], failKeys: ['rim_depth_mm'] });
  const r = await D.copyMetafields({ gql: shop.gql, sourceId: 'gid://src', newProduct });
  assert.equal(r.failed.length, 1); assert.equal(r.failed[0].key, 'custom.rim_depth_mm'); assert.equal(r.copied, 2);
  const d = D.describeResult(r); assert.equal(d.warn, true); assert.match(d.text, /^Copied, but 1 field did not copy: custom\.rim_depth_mm \(Value is invalid\)/);
  const all = await D.copyMetafields({ gql: fakeShop({ sourceProductMeta: [mf('a'), mf('b')], sourceVariants: [], failAll: true }).gql, sourceId: 'gid://src', newProduct });
  assert.equal(all.failed.length, 2); assert.match(D.describeResult(all).text, /Copied, but 2 fields did not copy/);
  const broke = D.describeResult({ copied: 0, failed: [], skipped: [], cleanFailed: [] }, { copyError: 'read failed' }); assert.equal(broke.warn, true); assert.match(broke.text, /Nothing was copied across/);
});
test('the route and window: the checkbox option, the status note, the notice, and the SKU step still runs if the metafield copy breaks', () => {
  const route = read('pages/api/duplicate-product.js');
  assert.ok(route.includes('copyAddons') && route.includes('copyMetafields(') && route.includes('describeResult('));
  assert.ok(route.indexOf('copyError = String') < route.indexOf('await clearCopyIdentifiers'), 'a copy error does not skip the SKU clearing');
  const i = read('pages/index.js');
  assert.ok(i.includes('Also copy the add-on links') && i.includes('data-testid="copy-addons"') && i.includes('copyAddons: false') && i.includes('DUPLICATE_SKIP_NOTES.map') && i.includes(': STATUS_NOTE}'));
  assert.ok(i.includes('data-testid="dup-notice"') && i.includes('data.warn'));
  assert.equal(D.STATUS_NOTE, 'A copy starts without BTI sync; set the part number before it sells.');
  assert.ok(D.DUPLICATE_SKIP_NOTES[0].startsWith('BTI part number, BTI sync and stock-guard fields are never copied'));
  assert.ok(!i.includes("status: 'ACTIVE'"), 'no ACTIVE default left in the window (see the batch 5 draft test)');
});

/* ---------- 3. the dead Create button ---------- */
test('Create New Product opens the honest message', () => {
  assert.equal(D.CREATE_NEW_MESSAGE, 'New products are made with Duplicate: find a similar product in the list and press Duplicate.');
  const s = read('components/tabs/ProductLab.js');
  assert.ok(s.includes('onClick={() => setCreateNote') && s.includes('{CREATE_NEW_MESSAGE}') && s.includes('data-testid="create-note"'));
});
