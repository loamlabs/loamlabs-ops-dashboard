// Run with: npm test
// "Link Variants" (Component Library): for hubs a row that carries a spacing only matches a store variant with that spacing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { proposeLinksForProduct, hubRowHoles, rowSpacing, variantSpacing, productSpacingCount } = require('../lib/link-variants');

const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'link-variants-converted-hubs.json'), 'utf8'));
// Stand-in for the grid's value reader: an exact key or nothing. For today's hub rows the real reader also returns nothing
// for 'Hole Count' and 'Spoke Count' (the count sits in "Option1 Value"), which is what the matcher has to cope with.
const get = (row, key) => (row && row[key] !== undefined && row[key] !== null ? row[key] : '');
const withRid = (rows) => rows.map((r, i) => ({ ...r, _rid: 'r' + i }));
const V = (id, options, spacingField) => ({ id: String(id), full_id: 'gid://shopify/ProductVariant/' + id, title: Object.values(options).join(' / '), options, metafields: spacingField ? [{ key: 'wheel_spec_hub_spacing', value: spacingField }] : [] });
const hubRow = (rid, count, spacing, extra = {}) => ({ _rid: rid, Title: 'Test Hub', 'Option1 Name': 'Spoke Count', 'Option1 Value': count, ...(spacing ? { hub_spacing: spacing } : {}), ...extra });
const link = (components, variants, tab = 'hubs') => proposeLinksForProduct({ tab, components, variants, productTitle: 'Test product', get });

test('the 11 converted rows and their bases: forced re-link, one row at a time, offers only the row\'s own variant', () => {
  assert.equal(fx.pairs.length, 11);
  const rows = withRid(fx.rows);
  const ids = new Set(); fx.pairs.forEach((p) => { ids.add(String(p.variant_id)); ids.add(String(p.base_variant_id)); });
  assert.equal(ids.size, 19);                                    // 11 copies + 8 bases
  for (const id of ids) {
    const row = rows.find((r) => String(r.shopify_variant_id) === id);
    assert.ok(row, 'row for ' + id);
    const product = fx.products[String(row.shopify_product_id)];
    const out = link([row], product.variants);
    assert.equal(out.length, 1, id);
    assert.equal(out[0].needsLook, undefined);
    assert.equal(out[0].newVariantId, id, `${row.Title} ${row['Option1 Value']} ${row.hub_spacing}`);
    assert.equal(out[0].matchLabel, `${String(row['Option1 Value']).replace(/\D/g, '')}h, ${row.hub_spacing}`);
  }
});

test('the same products, all their rows selected together: every row gets its own variant, none twice', () => {
  const rows = withRid(fx.rows);
  for (const [pid, product] of Object.entries(fx.products)) {
    const mine = rows.filter((r) => String(r.shopify_product_id) === pid);
    const out = link(mine, product.variants);
    assert.equal(out.length, mine.length);
    for (const r of mine) assert.equal(out.find((o) => o.rid === r._rid).newVariantId, String(r.shopify_variant_id));
    assert.equal(new Set(out.map((o) => o.newVariantId)).size, out.length);
  }
});

test('the old rule (spoke count only, first match) would have offered the base variant for a converted row', () => {
  const p = fx.pairs[0];
  const product = fx.products[p.product_id];
  const row = withRid(fx.rows).find((r) => String(r.shopify_variant_id) === String(p.variant_id));
  const { hub_spacing, ...noSpacing } = row;                    // a row without spacing behaves as before
  const out = link([noSpacing], product.variants);
  const count = String(row['Option1 Value']).replace(/\D/g, '');
  const first = product.variants.find((v) => Object.values(v.options).some((o) => String(o).replace(/\D/g, '') === count));
  assert.equal(out[0].newVariantId, first.id);
  assert.notEqual(first.id, String(p.variant_id));
});

test('a hub with one spacing: unchanged, first variant with the spoke count, whatever the row says', () => {
  const variants = [V(1, { 'Spoke Count': '28h', Color: 'Black', 'Hub Spacing': '12x148mm (Boost)' }), V(2, { 'Spoke Count': '32h', Color: 'Black', 'Hub Spacing': '12x148mm (Boost)' }), V(3, { 'Spoke Count': '32h', Color: 'Red', 'Hub Spacing': '12x148mm (Boost)' })];
  assert.equal(productSpacingCount(variants), 1);
  assert.equal(link([hubRow('a', '32h', '12x148mm (Boost)')], variants)[0].newVariantId, '2');
  assert.equal(link([hubRow('a', '32h', 'some other text')], variants)[0].newVariantId, '2');
  assert.equal(link([hubRow('a', '32h', '')], variants)[0].newVariantId, '2');
  // no spacing anywhere on the product
  const plain = [V(5, { 'Spoke Count': '24h' }), V(6, { 'Spoke Count': '28h' })];
  assert.equal(link([hubRow('a', '28h', '12x100mm')], plain)[0].newVariantId, '6');
});

test('a row without spacing on a product with several spacings: unchanged, first variant with the spoke count', () => {
  const variants = [V(1, { 'Spoke Count': '24h', 'Hub Spacing': '12x100mm' }), V(2, { 'Spoke Count': '24h', 'Hub Spacing': '9x100mm QR' })];
  const out = link([hubRow('a', '24h', '')], variants);
  assert.equal(out[0].newVariantId, '1');
  assert.equal(out[0].needsLook, undefined);
});

test('spacing decides, colour is still ignored (first colour), and the spacing text is compared without case or extra spaces', () => {
  const variants = [
    V(1, { 'Spoke Count': '24h', Color: 'Silver', 'Hub Spacing': '12x100mm' }), V(2, { 'Spoke Count': '24h', Color: 'Black', 'Hub Spacing': '12x100mm' }),
    V(3, { 'Spoke Count': '24h', Color: 'Silver', 'Hub Spacing': '9x100mm QR' }), V(4, { 'Spoke Count': '24h', Color: 'Black', 'Hub Spacing': '9x100mm QR' }),
  ];
  assert.equal(link([hubRow('a', '24h', '9x100mm QR')], variants)[0].newVariantId, '3');
  assert.equal(link([hubRow('a', '24h', ' 9X100MM  qr ')], variants)[0].newVariantId, '3');
  // two rows of the same count and spacing: the second gets the next colour, never the same variant
  const two = link([hubRow('a', '24h', '9x100mm QR'), hubRow('b', '24h', '9x100mm QR')], variants);
  assert.deepEqual(two.map((o) => o.newVariantId), ['3', '4']);
});

test('the variant spacing is read from the spacing option, else from custom.wheel_spec_hub_spacing', () => {
  const variants = [V(1, { 'Spoke Count': '24h' }, '12x100mm'), V(2, { 'Spoke Count': '24h', Size: 'B' }, '15x100mm')];
  assert.equal(variantSpacing(variants[1]), '15x100mm');
  assert.equal(link([hubRow('a', '24h', '15x100mm')], variants)[0].newVariantId, '2');
});

test('ambiguous: two variants fit after the spacing and differ in more than colour -> needs a look, nothing is linked', () => {
  const variants = [
    V(1, { 'Spoke Count': '28h', 'Hub Spacing': '12x142mm', Freehub: 'XD-R' }), V(2, { 'Spoke Count': '28h', 'Hub Spacing': '12x142mm', Freehub: 'HG-R' }),
    V(3, { 'Spoke Count': '28h', 'Hub Spacing': '10x135mm QR', Freehub: 'XD-R' }),
  ];
  const out = link([hubRow('a', '28h', '12x142mm'), hubRow('b', '28h', '10x135mm QR')], variants);
  assert.equal(out.length, 2);
  assert.equal(out[0].needsLook, true);
  assert.equal(out[0].newVariantId, undefined);
  assert.deepEqual(out[0].candidates.map((c) => c.id), ['1', '2']);
  assert.equal(out[0].matchLabel, '28h, 12x142mm');
  assert.match(out[0].reason, /2 variants fit/);
  assert.equal(out[1].newVariantId, '3');                        // the clear one still links
});

test('a spacing the product does not have: no proposal at all (it used to offer the first variant with the count)', () => {
  const variants = [V(1, { 'Spoke Count': '24h', 'Hub Spacing': '12x100mm' }), V(2, { 'Spoke Count': '24h', 'Hub Spacing': '9x100mm QR' })];
  assert.deepEqual(link([hubRow('a', '24h', '15x110mm')], variants), []);
});

test('spoke count: the grid names first, then the row\'s own "Spoke Count" option; no count = no match', () => {
  assert.equal(hubRowHoles({ 'Hole Count': '32' }, get), '32');
  assert.equal(hubRowHoles({ 'Option1 Name': 'Spoke Count', 'Option1 Value': '28h' }, get), '28');
  assert.equal(hubRowHoles({ 'Option 2 Name': 'Spoke Count', 'Option 2 Value': '36h' }, get), '36');
  assert.equal(hubRowHoles({ 'Option1 Name': 'Color', 'Option1 Value': 'Black' }, get), '');
  assert.deepEqual(link([{ _rid: 'a', Title: 'x', hub_spacing: '12x100mm' }], [V(1, { 'Spoke Count': '24h', 'Hub Spacing': '12x100mm' })]), []);
  assert.equal(rowSpacing({ 'Option2 Name': 'Hub Spacing', 'Option2 Value': '12x148mm (Boost)' }), '12x148mm (Boost)');
});

test('rims with the old columns, spokes and nipples still match', () => {
  const rimVariants = [{ ...V(1, { Size: '27.5"', 'Spoke Count': '32h' }), metafields: [{ key: 'rim_erd', value: '560' }] }, { ...V(2, { Size: '29"', 'Spoke Count': '28h' }), metafields: [{ key: 'rim_erd', value: '599' }] }, { ...V(3, { Size: '29"', 'Spoke Count': '32h' }), metafields: [{ key: 'rim_erd', value: '599' }] }];
  const rims = link([{ _rid: 'a', Title: 'Rim', 'Rim Size': '29"', 'Hole Count': '32', 'Rim Erd': '599' }, { _rid: 'b', Title: 'Rim', 'Rim Size': '29', 'Hole Count': '28h', 'Rim Erd': '590' }, { _rid: 'c', Title: 'Rim', 'Rim Size': '', 'Hole Count': '32' }], rimVariants, 'rims');
  // row b fits on size and count but its ERD is 9 mm off: since the rim fix it is shown as "needs a look" and not linked (see link-variants-rims.test.js)
  assert.deepEqual(rims.map((o) => [o.rid, o.newVariantId, !!o.needsLook]), [['a', '3', false], ['b', undefined, true]]);
  assert.equal(rims[0].matchLabel, '');
  const spokes = link([{ _rid: 's', Title: 'Spoke' }], [V(7, { Length: '260mm' }), V(8, { Length: '-' })], 'spokes');
  assert.equal(spokes[0].newVariantId, '8');
  const nipples = link([{ _rid: 'n', Title: 'Nipple' }, { _rid: 'm', Title: 'Nipple' }], [V(9, { Color: 'Black' }), V(10, { Color: 'Red' })], 'nipples');
  assert.deepEqual(nipples.map((o) => o.newVariantId), ['9', '10']);
});
