// Run with: npm test
// Auto-discovery against a fake database and a fake Shopify. Reproduces the Nov 28 case: an approval of 2 rules of a 54-rule product whose rules point at different pages
// must leave the other 52 rules exactly as they were. Also: a selective call never reaches discovery, and discovery still adds a really new variant.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runAutoDiscovery } = require('../lib/auto-discovery-run');
const { isSelectiveSync } = require('../lib/auto-discovery');

const PID = '15472282304819';
const PAGE_A = 'https://project321.com/products/g3-front-hub-center-lock-110x15';
const PAGE_B = 'https://project321.com/products/g3-front-hub-100x12-1';
const OWN_TAGS = ['price-max-color', 'polite', 'auto-approve-oos', '15x110', 'Centerlock'];
const PRODUCT_TAGS = ['15x110', 'calc:visible', 'Centerlock', 'component:hub', 'fronthub'];

// 54 rules: 24 on the 12x100 page, 30 on the 15x110 page, each with its own tags (what the real product looked like)
const makeRules = () => Array.from({ length: 54 }, (_, i) => ({
    id: `rule-${i}`, shopify_product_id: PID, shopify_variant_id: String(1000 + i), title: `Hub (v${i})`, vendor_name: 'Project321',
    vendor_url: i < 24 ? PAGE_B : PAGE_A, tags: [...OWN_TAGS, `own-${i}`], option_values: { Color: `C${i}`, 'Spoke Count': '28h Spokes' }, auto_update: true, price_adjustment_factor: 1,
}));
// fake supabase: upsert honours ignoreDuplicates; delete().in() removes rows
function fakeDb(rows, { honourIgnoreDuplicates = true } = {}) {
    const store = new Map(rows.map((r) => [String(r.shopify_variant_id), JSON.parse(JSON.stringify(r))]));
    const calls = { upserts: [], deletes: [] };
    return {
        store, calls,
        from() {
            return {
                upsert: async (list, opts) => { calls.upserts.push({ n: list.length, opts }); for (const r of list) { const k = String(r.shopify_variant_id); if (store.has(k) && honourIgnoreDuplicates && opts && opts.ignoreDuplicates) continue; store.set(k, { ...(store.get(k) || {}), ...r, id: (store.get(k) || {}).id || `new-${k}` }); } return {}; },
                delete: () => ({ in: async (col, ids) => { calls.deletes.push(ids); for (const id of ids) store.delete(String(id)); return {}; } }),
            };
        },
    };
}
// fake Shopify Admin API: one product with `n` variants
const fakeFetch = (n) => async () => ({
    json: async () => ({ data: { product: { title: 'Project321 G3 Front Hub - Centerlock', vendor: 'Project321', tags: PRODUCT_TAGS, variants: {
        pageInfo: { hasNextPage: false },
        edges: Array.from({ length: n }, (_, i) => ({ cursor: `c${i}`, node: { id: `gid://shopify/ProductVariant/${1000 + i}`, title: `v${i}`, sku: null, selectedOptions: [{ name: 'Color', value: `C${i}` }, { name: 'Spoke Count', value: '28h' }], metafields: { edges: [] } } })),
    } } } }),
});

test('Nov 28 case: discovery handed only the 2 clicked rules of a 54-rule product leaves the other 52 rules exactly as they were (link, tags, options, settings)', async () => {
    const rules = makeRules();
    const before = JSON.parse(JSON.stringify(rules));
    const db = fakeDb(rules);
    const clicked = rules.filter((r) => r.id === 'rule-0' || r.id === 'rule-1');   // two rules of the 12x100 page, the way a selective sync loads them
    await runAutoDiscovery('token', db, clicked, { fetch: fakeFetch(54), shop: 'x' });
    assert.equal(db.store.size, 54, 'no rule added or removed');
    for (const r of before) assert.deepEqual(db.store.get(r.shopify_variant_id), r, `rule ${r.id} unchanged`);
    assert.ok(db.calls.upserts.every((u) => u.opts && u.opts.ignoreDuplicates === true), 'every write is insert-only');
    assert.deepEqual(db.calls.deletes, [], 'nothing deleted');
});

test('the old write would have damaged them: with an upsert that overwrites, the same call rewrites the 52 rules (so the test above is a real guard)', async () => {
    const rules = makeRules();
    const db = fakeDb(rules, { honourIgnoreDuplicates: false });
    await runAutoDiscovery('token', db, rules.slice(0, 2), { fetch: fakeFetch(54), shop: 'x' });
    const damaged = [...db.store.values()].filter((r) => JSON.stringify(r.tags) === JSON.stringify(PRODUCT_TAGS));
    assert.equal(damaged.length, 52, 'a database that overwrites resets 52 rules to the product tags, which is exactly what happened');
    assert.ok(damaged.every((r) => r.vendor_url === PAGE_B), 'and points them at the clicked rules\' page');
});

test('a selective call (ruleIds, id or productId) never reaches discovery; whole-vendor and cron calls still do', () => {
    assert.equal(isSelectiveSync({ body: { ruleIds: ['rule-0', 'rule-1'], force_approve: true } }), true);
    assert.equal(isSelectiveSync({ body: {}, query: { id: 'rule-0' } }), true);
    assert.equal(isSelectiveSync({ body: { productId: PID } }), true);
    assert.equal(isSelectiveSync({ body: {}, query: { productId: PID } }), true);
    assert.equal(isSelectiveSync({ body: {}, query: { vendor: 'Project321' } }), false);
    assert.equal(isSelectiveSync({ body: {}, query: {} }), false);
});

test('discovery still works for a really new variant: a complete list plus one store variant without a rule gets one rule, with the first rule\'s page and the product tags', async () => {
    const rules = makeRules();
    const db = fakeDb(rules);
    await runAutoDiscovery('token', db, rules, { fetch: fakeFetch(55), shop: 'x' });   // the store now has a 55th variant
    assert.equal(db.store.size, 55);
    const added = db.store.get('1054');
    assert.equal(added.vendor_url, rules[0].vendor_url); assert.deepEqual(added.tags, PRODUCT_TAGS); assert.equal(added.auto_update, true);
    for (const r of makeRules()) assert.deepEqual(db.store.get(r.shopify_variant_id), r);
});

test('orphans: a rule whose store variant is gone is still removed (cleanup unchanged), and a link-less rule counts as existing', async () => {
    const rules = makeRules();
    rules[5].vendor_url = null;                                   // a link-less rule: the vendor does not make it; never re-created, never touched
    const db = fakeDb(rules);
    await runAutoDiscovery('token', db, rules, { fetch: fakeFetch(53), shop: 'x' });   // variant 1053 is gone from the store
    assert.equal(db.store.has('1053'), false);
    assert.deepEqual(db.store.get('1005'), rules[5]);
    assert.equal(db.store.size, 53);
});
