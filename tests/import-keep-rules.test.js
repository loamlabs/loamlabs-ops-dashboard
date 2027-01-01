const test = require('node:test'); const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { splitImportBatch, REFRESH_FIELDS } = require('../lib/import-keep-rules');

test('existing rule keeps title, options and tags; new variant gets a full row', () => {
  const batch = [
    { shopify_variant_id: '1', title: 'New title', option_values: { a: 1 }, tags: ['x'], rim_erd: '600', bti_part_number: null },
    { shopify_variant_id: '2', title: 'Fresh', option_values: {}, tags: [] },
  ];
  const { fresh, refresh } = splitImportBatch(batch, new Set(['1']));
  assert.deepStrictEqual(fresh.map(r => r.shopify_variant_id), ['2']);
  assert.deepStrictEqual(refresh, [{ shopify_variant_id: '1', fields: { rim_erd: '600' } }]);
  for (const k of ['title', 'option_values', 'tags', 'vendor_name']) assert.ok(!REFRESH_FIELDS.includes(k), k);
});

test('the import route uses the split and no longer upserts over existing rules', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'import-catalog.js'), 'utf8');
  assert.ok(src.includes('splitImportBatch('));
  assert.ok(!/ignoreDuplicates:\s*false/.test(src));
});
