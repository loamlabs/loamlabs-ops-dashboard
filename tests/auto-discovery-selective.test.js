// Run with: npm test
// Selective sync calls (the dashboard's Approve / "Run live sync for this item") must not run auto-discovery, and discovery only ever INSERTS rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isSelectiveSync } = require('../lib/auto-discovery');

test('isSelectiveSync: ruleIds with at least one id, or a single rule id, is selective', () => {
    assert.equal(isSelectiveSync({ body: { ruleIds: ['a'] }, query: {} }), true);
    assert.equal(isSelectiveSync({ body: { ruleIds: ['a', 'b'], force_approve: true } }), true);
    assert.equal(isSelectiveSync({ body: {}, query: { id: 'abc' } }), true);
});

test('isSelectiveSync: whole-vendor, full and cron calls are complete, so discovery still runs (one product counts as selective)', () => {
    assert.equal(isSelectiveSync({ body: {}, query: { vendor: 'Project321' } }), false);
    assert.equal(isSelectiveSync({ body: { productId: '123' }, query: {} }), true);
    assert.equal(isSelectiveSync({ body: undefined, query: undefined }), false);
    assert.equal(isSelectiveSync({}), false);
    assert.equal(isSelectiveSync(undefined), false);
    assert.equal(isSelectiveSync({ body: { ruleIds: [] }, query: {} }), false, 'an empty list selects nothing special');
});

test('sync.js: discovery is skipped for a selective call and the upsert can only insert (an existing rule keeps its link, tags and settings)', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'sync.js'), 'utf8');
    const run = fs.readFileSync(path.join(__dirname, '..', 'lib', 'auto-discovery-run.js'), 'utf8');   // runAutoDiscovery moved here unchanged
    assert.match(src, /import \{ isSelectiveSync \} from '\.\.\/\.\.\/lib\/auto-discovery'/);
    assert.match(src, /import \{ runAutoDiscovery \} from '\.\.\/\.\.\/lib\/auto-discovery-run'/);
    assert.match(src, /if \(rules\.length > 0 && !isSelectiveSync\(req\)\) \{/);
    assert.match(run, /upsert\(newVariants, \{ onConflict: 'shopify_variant_id', ignoreDuplicates: true \}\)/);
    assert.equal(/upsert\(newVariants, \{ onConflict: 'shopify_variant_id' \}\)/.test(run), false);
});
