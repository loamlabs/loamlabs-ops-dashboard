// Run with: npm test
// "Link Variants" (Component Library), rims: the size and hole count are read from the row's own options when the grid reader
// finds none, each is compared with the variant's own option of that kind, and an ERD that is more than 2 mm off is never linked.
const test = require('node:test');
const assert = require('node:assert/strict');
const { proposeLinksForProduct, rimRowSize, rimRowHoles } = require('../lib/link-variants');

// Stand-in for the grid's value reader: an exact key or nothing. For today's rim rows the real reader returns nothing for
// 'Rim Size' and 'Hole Count' (they sit in "Option1 Value" / "Option2 Value") and does find the ERD.
const ERD = 'Variant Metafield: custom.rim_erd [number_decimal]';
const get = (row, key) => { if (key === 'Rim Erd') return row[ERD] !== undefined ? row[ERD] : ''; return row && row[key] !== undefined && row[key] !== null ? row[key] : ''; };
const V = (id, size, count, color = 'Black', erd) => ({ id: String(id), full_id: 'gid://shopify/ProductVariant/' + id, title: [size, count, color].join(' / '), options: { Size: size, 'Spoke Count': count, Color: color }, metafields: erd ? [{ key: 'rim_erd', value: String(erd) }] : [] });
const row = (rid, size, count, erd) => ({ _rid: rid, Title: 'Test Rim', 'Option1 Name': 'Size', 'Option1 Value': size, 'Option2 Name': 'Spoke Count', 'Option2 Value': count, ...(erd !== undefined ? { [ERD]: erd } : {}) });
const link = (components, variants) => proposeLinksForProduct({ tab: 'rims', components, variants, productTitle: 'Test product', get });

test('size and hole count come from the row\'s own options when the grid reader returns nothing', () => {
  const r = row('a', '29"', '32h');
  assert.equal(get(r, 'Rim Size'), '');
  assert.equal(get(r, 'Hole Count'), '');
  assert.equal(rimRowSize(r, get), '29');                       // quotes are dropped by the matcher's clean-up, as before
  assert.equal(rimRowHoles(r, get), '32h');
  assert.equal(rimRowSize({ 'Rim Size': '27.5"', 'Option1 Name': 'Size', 'Option1 Value': '29"' }, get), '27.5'); // the old column still wins
  const variants = [V(1, '27.5"', '32h'), V(2, '29"', '28h'), V(3, '29"', '32h'), V(4, '29"', '32h', 'Silver')];
  const out = link([r], variants);
  assert.equal(out.length, 1);
  assert.equal(out[0].newVariantId, '3');                       // colour is still ignored: first colour
  assert.equal(out[0].needsLook, undefined);
});

test('a row without a size or without a count matches nothing', () => {
  const variants = [V(1, '700c', '24h')];
  assert.deepEqual(link([row('a', '700c', '')], variants), []);
  assert.deepEqual(link([row('a', '', '24h')], variants), []);
  assert.deepEqual(link([{ _rid: 'a', Title: 'x' }], variants), []);
});

test('a size is compared with the size option only: a 20" 20h row no longer matches a 700c 20h variant', () => {
  const variants = [V(1, '700c', '20h'), V(2, '26"', '20h'), V(3, '26"', '24h'), V(4, '20"', '20h'), V(5, '24"', '24h')];
  assert.equal(link([row('a', '20"', '20h')], variants)[0].newVariantId, '4');
  assert.equal(link([row('a', '24"', '24h')], variants)[0].newVariantId, '5');
  // and when the product has no such size at all: nothing, not the first variant with that count
  assert.deepEqual(link([row('a', '20"', '20h')], variants.slice(0, 3)), []);
  assert.deepEqual(link([row('a', '24"', '32h')], [V(1, '29"', '32h'), V(2, '27.5"', '32h'), V(3, '26"', '32h')]), []);
});

test('sizes written a little differently still meet: 29 and 29", 700c and 700C, 27.5 and 27.5"', () => {
  assert.equal(link([row('a', '29', '32h')], [V(1, '29"', '32h')])[0].newVariantId, '1');
  assert.equal(link([row('a', '700C', '24h')], [V(1, '650b', '24h'), V(2, '700c', '24h')])[0].newVariantId, '2');
  assert.equal(link([row('a', '27.5', '28h')], [V(1, '29"', '28h'), V(2, '27.5"', '28h')])[0].newVariantId, '2');
});

test('a store count with extra text ("24h 2:1") is found by a plain 24h row, but an exact count wins when both exist', () => {
  assert.equal(link([row('a', '29"', '24h')], [V(1, '29"', '28h'), V(2, '29"', '24h 2:1')])[0].newVariantId, '2');
  assert.equal(link([row('a', '29"', '24h')], [V(1, '29"', '24h 2:1'), V(2, '29"', '24h')])[0].newVariantId, '2');
  assert.equal(link([row('a', '29"', '24h 2:1')], [V(1, '29"', '24h'), V(2, '29"', '24h 2:1')])[0].newVariantId, '2');
  assert.deepEqual(link([row('a', '29"', '24h')], [V(1, '29"', '240h')]), []);
});

test('a variant is offered to one row only', () => {
  const variants = [V(1, '29"', '32h'), V(2, '29"', '32h', 'Silver')];
  assert.deepEqual(link([row('a', '29"', '32h'), row('b', '29"', '32h'), row('c', '29"', '32h')], variants).map((o) => [o.rid, o.newVariantId]), [['a', '1'], ['b', '2']]);
});

test('ERD more than 2 mm away from the row: shown as needs a look, never linked, the variant stays free', () => {
  const variants = [V(1, '29"', '32h', 'Black', 599)];
  const off = link([row('a', '29"', '32h', '590')], variants);
  assert.equal(off.length, 1);
  assert.equal(off[0].needsLook, true);
  assert.equal(off[0].newVariantId, undefined);
  assert.deepEqual(off[0].candidates, [{ id: '1', title: '29" / 32h / Black' }]);
  assert.match(off[0].reason, /ERD differs by more than 2 mm \(row 590, store 599\)/);
  // within 2 mm, or no ERD on one side: linked as before
  assert.equal(link([row('a', '29"', '32h', '597.5')], variants)[0].newVariantId, '1');
  assert.equal(link([row('a', '29"', '32h')], variants)[0].newVariantId, '1');
  assert.equal(link([row('a', '29"', '32h', '590')], [V(1, '29"', '32h')])[0].newVariantId, '1');
  // the flagged row does not take the variant away from a row that fits
  const two = link([row('a', '29"', '32h', '590'), row('b', '29"', '32h', '599')], variants);
  assert.deepEqual(two.map((o) => [o.rid, !!o.needsLook, o.newVariantId]), [['a', true, undefined], ['b', false, '1']]);
});

test('a product whose options are not named Size / Spoke Count: compared with every option, as before', () => {
  const v = { id: '9', full_id: 'gid://shopify/ProductVariant/9', title: '29" / 32h', options: { Diameter: '29"', Drilling: '32h' }, metafields: [] };
  assert.equal(link([row('a', '29"', '32h')], [v])[0].newVariantId, '9');
});
