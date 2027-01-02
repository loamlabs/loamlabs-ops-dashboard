const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const U = require('../lib/books/util');
const C = require('../lib/books/costs');
const S = require('../lib/books/shopify-read');
const { runSync } = require('../lib/books/sync');
const { applyCost } = require('../lib/books/costs-apply');
const R = require('../lib/books/reports');
const { handle } = require('../lib/books/handler');
const { withRetry } = require('../lib/books/gql');

// ---------- helpers ----------
const M = (v) => ({ shopMoney: { amount: String(v) } });
function orderNode(o) {
    return {
        id: `gid://shopify/Order/${o.id}`, name: o.name || `#${o.id}`, createdAt: o.createdAt || '2027-02-10T15:00:00Z', updatedAt: o.updatedAt || '2027-02-10T15:00:00Z',
        cancelledAt: o.cancelledAt || null, displayFinancialStatus: o.status || 'PAID', tags: o.tags || [], test: !!o.test, discountCodes: o.codes || [],
        totalPriceSet: M(o.total || 0), totalTaxSet: M(o.tax || 0), totalShippingPriceSet: M(o.ship || 0), totalDiscountsSet: M(0), totalRefundedSet: M(o.refunded || 0),
        shippingAddress: o.state ? { provinceCode: o.state, countryCodeV2: 'US' } : null,
        taxLines: o.taxLines || [],
        lineItems: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: (o.lines || []).map((l, i) => ({
            id: `gid://shopify/LineItem/${o.id}0${i}`, title: l.title || 'Item', quantity: l.qty || 1, currentQuantity: l.qty || 1, sku: l.sku || null, vendor: l.vendor || 'Acme', customAttributes: l.attrs || [],
            originalUnitPriceSet: M(l.price || 0), totalDiscountSet: M(l.disc || 0),
            product: l.noProduct ? null : { id: `gid://shopify/Product/${l.pid || 1}`, handle: l.handle || 'item', productType: l.type || 'Hub', vendor: l.vendor || 'Acme' },
            variant: l.noProduct ? null : { id: `gid://shopify/ProductVariant/${l.vid || 11}`, title: l.variant || 'Default Title', inventoryItem: { tracked: l.tracked !== false, unitCost: l.cost === undefined ? null : { amount: String(l.cost) } } },
        })) },
        refunds: o.refundsList || [],
    };
}
function fakeStore(init = {}) {
    const s = { orders: {}, lines: {}, taxes: [], refunds: {}, payouts: [], rules: init.rules || [], settings: { fallbackMarginPct: 30, ...(init.settings || {}) }, state: init.state || {}, auditRows: [], nextRule: 1 };
    return Object.assign(s, {
        async getSyncState() { return s.state; }, async setSyncState(v) { s.state = v; },
        async getSettings() { return s.settings; }, async getRules() { return s.rules; },
        async getExistingLines(ids) { const o = {}; ids.forEach((i) => { if (s.lines[i]) o[i] = s.lines[i]; }); return o; },
        async savePage({ orders, lines, taxes, refunds, orderIds, keep }) {
            orders.forEach((o) => { s.orders[o.shopify_order_id] = o; });
            lines.forEach((l) => { s.lines[l.shopify_line_id] = l; });
            for (const id of orderIds) for (const lid of Object.keys(s.lines)) if (String(s.lines[lid].shopify_order_id) === String(id) && !(keep[id] || []).includes(Number(lid))) delete s.lines[lid];
            s.taxes = s.taxes.filter((t) => !orderIds.includes(t.shopify_order_id)).concat(taxes);
            refunds.forEach((r) => { s.refunds[r.shopify_refund_id] = r; });
        },
        async upsertPayouts(rows) { s.payouts = rows; },
        async loadRange(from, to) { return { orders: Object.values(s.orders).filter((o) => o.order_date >= from && o.order_date <= to), lines: Object.values(s.lines).filter((l) => l.order_date >= from && l.order_date <= to), taxes: s.taxes.filter((t) => t.order_date >= from && t.order_date <= to), refunds: Object.values(s.refunds).filter((r) => r.refund_date >= from && r.refund_date <= to) }; },
        async loadPayments() { return s.payments || []; },
        async loadCostLines() { return Object.values(s.lines).filter((l) => !l.excluded); },
        async loadQueueLines() { return Object.values(s.lines).filter((l) => !l.excluded && (['missing', 'estimated_margin'].includes(l.cost_source) || l.needs_check)); },
        async loadReportTypes() { return { rules: s.rt || [], missing: false }; },
        async loadExcludedOrders() { return Object.values(s.orders).filter((o) => o.test_order || o.cancelled || o.excluded_reason); },
        async findLines({ handle, title, lineIds, onlyQueue, fromMonth }) {
            return Object.values(s.lines).filter((l) => !l.excluded && (lineIds ? lineIds.includes(l.shopify_line_id) : (handle ? l.product_handle === handle : (!l.product_handle && l.product_title === title))) && (!onlyQueue || ['missing', 'estimated_margin'].includes(l.cost_source) || l.needs_check) && (!fromMonth || l.order_date >= fromMonth + '-01'));
        },
        async updateLine(id, f) { Object.assign(s.lines[id], f); },
        async insertRule(r) { const row = { id: s.nextRule++, ...r }; s.rules.push(row); return { id: row.id }; },
        async audit(r) { s.auditRows.push(r); },
        async getSetting() { return null; }, async setSetting(k, v) { s.set = { ...(s.set || {}), [k]: v }; },
        async addTaxPayment(r) { const row = { id: 1, ...r }; (s.payments = s.payments || []).push(row); return row; }, async deleteTaxPayment() {},
    });
}
const gqlFor = (pages, scopes = ['read_orders', 'read_all_orders', 'read_products']) => async (query, vars) => {
    if (/accessScopes/.test(query)) return { currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } };
    if (/shopifyPaymentsAccount/.test(query)) return { shopifyPaymentsAccount: null };
    const i = vars.cursor ? Number(vars.cursor) : 0;
    const nodes = pages[i] || [];
    return { orders: { pageInfo: { hasNextPage: i + 1 < pages.length, endCursor: String(i + 1) }, nodes } };
};
const NOW = new Date('2027-02-12T16:00:00Z');

// ---------- money + dates ----------
test('money helpers work in whole cents and mills', () => {
    assert.equal(U.toCents('12.34'), 1234); assert.equal(U.toCents('$1,234.50'), 123450); assert.equal(U.toCents('-5.005'), -501); assert.equal(U.toCents(null), 0); assert.equal(U.toCents('abc'), 0);
    assert.equal(U.centsToStr(-5), '-0.05'); assert.equal(U.fmtMoney(123456), '$1,234.56');
    assert.equal(U.toMills('6.10'), 61000); assert.equal(U.lineCostCents(61000, 3), 1830); assert.equal(U.lineCostCents(6300, 1), 63);
});
test('an order just after midnight UTC on the 1st still belongs to the month before in New York', () => {
    assert.equal(U.nyDate('2027-03-01T03:30:00Z'), '2027-02-28');   // 10:30 pm EST on Feb 28
    assert.equal(U.nyDate('2027-03-01T05:00:00Z'), '2027-03-01');   // midnight EST
    assert.equal(U.nyDate('2026-07-01T03:59:00Z'), '2026-06-30');   // EDT
    assert.equal(U.monthOf('2027-02-28'), '2027-02');
});
test('quiet window is 8:50 to 9:20 am New York', () => {
    assert.equal(U.inQuietWindow(new Date('2027-02-12T13:49:00Z')), false);   // 8:49 EST
    assert.equal(U.inQuietWindow(new Date('2027-02-12T13:50:00Z')), true);
    assert.equal(U.inQuietWindow(new Date('2027-02-12T14:19:00Z')), true);
    assert.equal(U.inQuietWindow(new Date('2027-02-12T14:20:00Z')), false);
    assert.equal(U.inQuietWindow(new Date('2027-02-12T11:00:00Z')), false);   // the 6 am EST cron (11:00 UTC)
});
test('the daily cron runs at 11:00 UTC (6 am EST), outside the quiet window', () => {
    const v = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
    assert.equal(v.crons.length, 1); assert.equal(v.crons[0].schedule, '0 11 * * *'); assert.match(v.crons[0].path, /^\/api\/books/);
});

// ---------- cost order of choice ----------
const base = { variant_id: 11, sku: 'SKU1', product_handle: 'hub-a', vendor: 'Acme', product_type: 'Hub', product_title: 'Hub A', variant_title: 'x', unit_price_cents: 10000, quantity: 1, order_date: '2027-02-10', tracked: true };
test('cost choice: rule beats Shopify cost, Shopify cost beats the estimate', () => {
    const rules = [{ id: 1, match_handle: 'hub-a', rule_type: 'fixed_per_unit', value: '40.0000', active: true }];
    assert.deepEqual(pick(C.chooseCost({ ...base, shopify_cost_mills: 500000 }, { rules })), { m: 400000, s: 'rule' });
    assert.deepEqual(pick(C.chooseCost({ ...base, shopify_cost_mills: 500000 }, { rules: [] })), { m: 500000, s: 'shopify' });
    assert.deepEqual(pick(C.chooseCost({ ...base, shopify_cost_mills: 0 }, { rules: [], fallbackMarginPct: 30 })), { m: 700000, s: 'estimated_margin' });
    assert.deepEqual(pick(C.chooseCost({ ...base, shopify_cost_mills: null, tracked: false }, { rules: [] })), { m: 700000, s: 'missing' });
});
function pick(c) { return { m: c.unit_cost_mills, s: c.cost_source }; }
test('cost choice: 2026 orders use the cost Shopify has today and are marked shopify_backfill', () => {
    assert.equal(C.chooseCost({ ...base, order_date: '2026-11-05', shopify_cost_mills: 500000 }, {}).cost_source, 'shopify_backfill');
});
test('cost choice: the most specific rule wins (sku, then handle, then vendor + type)', () => {
    const rules = [
        { id: 1, match_vendor: 'Acme', match_product_type: 'Hub', rule_type: 'fixed_per_unit', value: '10', active: true },
        { id: 2, match_handle: 'hub-a', rule_type: 'fixed_per_unit', value: '20', active: true },
        { id: 3, match_sku: 'SKU1', rule_type: 'fixed_per_unit', value: '30', active: true },
        { id: 4, match_handle: 'hub-a', rule_type: 'fixed_per_unit', value: '99', active: false },
    ];
    assert.equal(C.chooseCost(base, { rules }).unit_cost_mills, 300000);
    assert.equal(C.chooseCost(base, { rules: rules.slice(0, 2) }).unit_cost_mills, 200000);
    assert.equal(C.chooseCost(base, { rules: rules.slice(0, 1) }).unit_cost_mills, 100000);
    assert.equal(C.chooseCost({ ...base, vendor: 'Other' }, { rules: rules.slice(0, 1) }).cost_source, 'estimated_margin');
});
test('percent and per-spoke rules', () => {
    assert.equal(C.chooseCost(base, { rules: [{ id: 1, match_handle: 'hub-a', rule_type: 'percent_of_price', value: '55', active: true }] }).unit_cost_mills, 550000);
    const spokes = { ...base, product_handle: 'i9-spokes', spoke_count: 28 };
    assert.equal(C.chooseCost(spokes, { rules: [{ id: 1, match_handle: 'i9-spokes', rule_type: 'per_spoke', value: '6.10', active: true }] }).unit_cost_mills, 61000 * 28);
    const noCount = C.chooseCost({ ...base, product_handle: 'i9-spokes' }, { rules: [{ id: 1, match_handle: 'i9-spokes', rule_type: 'per_spoke', value: '6.10', active: true }] });
    assert.equal(noCount.cost_source, 'estimated_margin');   // cannot use the rule without a count
});
test('Industry Nine System spokes are flagged unless it is the "-" builder line', () => {
    const i9 = { ...base, vendor: 'Industry Nine', product_title: 'Industry Nine SYSTEM Spokes', product_handle: 'i9-system-spokes', shopify_cost_mills: 61000 };
    assert.equal(C.chooseCost({ ...i9, variant_title: 'Orange / 28' }, {}).needs_check, true);
    assert.equal(C.chooseCost({ ...i9, variant_title: 'Orange / -' }, {}).needs_check, false);
    assert.equal(C.chooseCost({ ...i9, variant_title: 'Orange / -' }, {}).unit_cost_mills, 61000);   // recorded cost as is
    assert.equal(C.chooseCost({ ...base, product_title: 'Some Hub' }, {}).needs_check, false);
    assert.equal(C.spokeCountFromLine({ variantTitle: 'Orange / 60 spokes' }), 60);
    assert.equal(C.spokeCountFromLine({ customAttributes: [{ key: 'Hub hole count', value: '32' }] }), 32);
    assert.equal(C.spokeCountFromLine({ variantTitle: 'Orange / 28' }), null);
});

// ---------- sync: frozen costs, tests, refunds, tax ----------
test('sync saves orders once, freezes a real cost, and a re-sync never changes it', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    const node = orderNode({ id: 1, lines: [{ price: 100, qty: 2, cost: 40 }], total: 200 });
    await runSync({ store, gql: gqlFor([[node]]), now: NOW });
    const line = Object.values(store.lines)[0];
    assert.equal(line.unit_cost_at_sale, '40.0000'); assert.equal(line.cost_source, 'shopify'); assert.ok(line.cost_frozen_at);
    // Shopify cost changes later: the stored cost stays
    const node2 = orderNode({ id: 1, lines: [{ price: 100, qty: 2, cost: 55 }], total: 200 });
    await runSync({ store, gql: gqlFor([[node2]]), now: new Date('2027-02-13T16:00:00Z') });
    assert.equal(Object.values(store.lines)[0].unit_cost_at_sale, '40.0000');
    assert.equal(Object.keys(store.orders).length, 1);
});
test('an estimated cost is not frozen: it is replaced when Shopify gets a cost', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    await runSync({ store, gql: gqlFor([[orderNode({ id: 2, lines: [{ price: 100, cost: 0 }] })]]), now: NOW });
    assert.equal(Object.values(store.lines)[0].cost_source, 'estimated_margin');
    assert.equal(Object.values(store.lines)[0].cost_frozen_at, null);
    await runSync({ store, gql: gqlFor([[orderNode({ id: 2, lines: [{ price: 100, cost: 42 }] })]]), now: NOW });
    assert.equal(Object.values(store.lines)[0].unit_cost_at_sale, '42.0000');
});
test('test orders (code "test", #1457-#1460, tag, flag) and cancelled orders are marked and left out of every total', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    const nodes = [
        orderNode({ id: 10, lines: [{ price: 100, cost: 40 }], total: 100 }),
        orderNode({ id: 11, codes: ['TEST'], lines: [{ price: 999, cost: 1 }] }),
        orderNode({ id: 12, name: '#1458', lines: [{ price: 888, cost: 1 }] }),
        orderNode({ id: 13, tags: ['Test'], lines: [{ price: 777, cost: 1 }] }),
        orderNode({ id: 14, test: true, lines: [{ price: 666, cost: 1 }] }),
        orderNode({ id: 15, cancelledAt: '2027-02-11T00:00:00Z', lines: [{ price: 555, cost: 1 }] }),
    ];
    await runSync({ store, gql: gqlFor([nodes]), now: NOW });
    assert.deepEqual(Object.values(store.orders).filter((o) => o.test_order).map((o) => o.shopify_order_id).sort(), [11, 12, 13, 14]);
    assert.equal(store.orders[15].excluded_reason, 'cancelled');
    const data = await store.loadRange('2027-01-01', '2027-12-31');
    const months = R.buildMonthly(data);
    assert.equal(months['2027-02'].orders, 1); assert.equal(months['2027-02'].gross, 10000);
    assert.equal((await store.loadQueueLines()).length, 0);   // excluded lines never reach the queue
});
test('refunds count in the month of the refund; restocked lines give their cost back; tax split by who handles it', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-01-01T00:00:00Z' } });
    const refund = { id: 'gid://shopify/Refund/900', createdAt: '2027-03-05T15:00:00Z', totalRefundedSet: M(110), refundLineItems: { nodes: [{ quantity: 1, restockType: 'RETURN', subtotalSet: M(100), totalTaxSet: M(8), lineItem: { id: 'gid://shopify/LineItem/2000' } }] } };
    const ny = orderNode({ id: 20, createdAt: '2027-02-10T15:00:00Z', state: 'NY', ship: 10, tax: 8, total: 118, lines: [{ price: 100, qty: 1, cost: 60 }], taxLines: [{ title: 'New York State Tax', rate: 0.04, channelLiable: false, priceSet: M(4) }, { title: 'Suffolk County Tax', rate: 0.04, channelLiable: null, priceSet: M(4) }], refundsList: [refund] });
    const ca = orderNode({ id: 21, createdAt: '2027-02-11T15:00:00Z', state: 'CA', ship: 0, tax: 9, total: 109, lines: [{ price: 100, qty: 1, cost: 60 }], taxLines: [{ title: 'California State Tax', rate: 0.09, channelLiable: true, priceSet: M(9) }] });
    await runSync({ store, gql: gqlFor([[ny, ca]]), now: NOW });
    assert.deepEqual(store.taxes.map((t) => [t.jurisdiction, t.collected_by]).sort(), [['California State Tax', 'marketplace_withheld'], ['New York State Tax', 'loamlabs'], ['Suffolk County Tax', 'loamlabs']]);
    const data = await store.loadRange('2027-01-01', '2027-12-31');
    const m = R.buildMonthly(data);
    assert.equal(m['2027-02'].gross, 20000); assert.equal(m['2027-02'].returns, 0); assert.equal(m['2027-02'].shipping, 1000);
    assert.equal(m['2027-02'].cogs, 12000);
    assert.equal(m['2027-03'].returns, 10000);          // refund month
    assert.equal(m['2027-03'].cogs, -6000);             // restocked: cost comes back in the refund month
    assert.equal(m['2027-02'].tax, 1700); // tax collected shown, never revenue
    assert.equal(m['2027-02'].revenue, 20000 - 0 + 1000);
    const yr = R.sumMonths(m, Object.keys(m));
    assert.equal(yr.net, 20000 - 10000); assert.equal(yr.revenue, 11000); assert.equal(yr.profit, 11000 - 6000);
    const led = R.buildTaxLedger({ ...data, payments: [{ paid_date: '2027-03-20', amount: '3.00' }] });
    assert.equal(led.total.collected, 800); assert.equal(led.total.withheld, 900); assert.equal(led.total.refundedNy, 800); assert.equal(led.total.paid, 300);
    assert.equal(led.total.owedNy, 800 - 800 - 300);
    assert.equal(R.quarterOf('2027-03'), '2027-Q1'); assert.equal(R.quarterOf('2027-04'), '2027-Q2');
});
test('an order made at 10:30 pm New York on Feb 28 lands in February, not March', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-01-01T00:00:00Z' } });
    await runSync({ store, gql: gqlFor([[orderNode({ id: 30, createdAt: '2027-03-01T03:30:00Z', lines: [{ price: 50, cost: 20 }] })]]), now: NOW });
    const m = R.buildMonthly(await store.loadRange('2027-01-01', '2027-12-31'));
    assert.equal(m['2027-02'].orders, 1); assert.equal(m['2027-03'], undefined);
});
test('sync without the orders permission stops with plain words and reads nothing', async () => {
    const store = fakeStore();
    const out = await runSync({ store, gql: gqlFor([[]], ['read_products']), now: NOW });
    assert.equal(out.ok, false); assert.match(out.error, /cannot read orders/); assert.match(out.error, /read_orders/);
    assert.deepEqual(out.missingScopes.map((m) => m.handle).sort(), ['read_all_orders', 'read_orders', 'read_shopify_payments_accounts', 'read_shopify_payments_payouts']);
    assert.equal(Object.keys(store.orders).length, 0); assert.ok(store.state.lastError);
});
test('first sync without read_all_orders refuses, so 2026 is never silently skipped', async () => {
    const out = await runSync({ store: fakeStore(), gql: gqlFor([[]], ['read_orders']), now: NOW });
    assert.equal(out.ok, false); assert.match(out.error, /60 days/);
});
test('first sync reads the history in pages and resumes; payouts need their own permission', async () => {
    const store = fakeStore();
    const pages = [[orderNode({ id: 41, createdAt: '2026-01-05T15:00:00Z', lines: [{ price: 10, cost: 4 }] })], [orderNode({ id: 42, createdAt: '2026-02-05T15:00:00Z', lines: [{ price: 10, cost: 4 }] })]];
    const a = await runSync({ store, gql: gqlFor(pages), now: NOW, maxPages: 1 });
    assert.equal(a.done, false); assert.equal(store.state.run.cursor, '1');
    const b = await runSync({ store, gql: gqlFor(pages), now: NOW });
    assert.equal(b.done, true); assert.equal(store.state.initialDone, true); assert.equal(Object.keys(store.orders).length, 2);
    assert.equal(Object.values(store.lines)[0].cost_source, 'shopify_backfill');
    assert.match(store.state.payouts.error, /payouts/);
});
test('a line removed from an order is removed from the books', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    await runSync({ store, gql: gqlFor([[orderNode({ id: 50, lines: [{ price: 10, cost: 4 }, { price: 20, cost: 8 }] })]]), now: NOW });
    assert.equal(Object.keys(store.lines).length, 2);
    await runSync({ store, gql: gqlFor([[orderNode({ id: 50, lines: [{ price: 10, cost: 4 }] })]]), now: NOW });
    assert.equal(Object.keys(store.lines).length, 1);
});

// ---------- review queue + saving costs + rules ----------
test('queue groups estimated / missing / I9 lines by product; typing a cost updates lines, saves a rule, freezes, and audits', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    const nodes = [
        orderNode({ id: 60, createdAt: '2027-02-03T15:00:00Z', lines: [{ handle: 'wheelset-x', title: 'Wheelset X', price: 1000, tracked: false, type: 'Wheelset' }] }),
        orderNode({ id: 61, createdAt: '2027-02-04T15:00:00Z', lines: [{ handle: 'wheelset-x', title: 'Wheelset X', price: 1000, tracked: false, type: 'Wheelset' }, { handle: 'hub-ok', price: 100, cost: 40 }] }),
        orderNode({ id: 62, lines: [{ handle: 'i9-system-spokes', vendor: 'Industry Nine', title: 'Industry Nine SYSTEM Spokes', variant: 'Orange / 28', price: 150, cost: 6.1, qty: 1 }] }),
    ];
    await runSync({ store, gql: gqlFor([nodes]), now: NOW });
    const q = R.buildQueue(await store.loadQueueLines());
    assert.equal(q.groups.length, 2); assert.equal(q.totalLines, 3);
    const w = q.groups.find((g) => g.handle === 'wheelset-x');
    assert.equal(w.lines, 2); assert.equal(w.sales, 200000); assert.equal(w.estimatedCost, 2 * 70000);
    const out = await applyCost({ store, input: { handle: 'wheelset-x', method: 'per_unit', value: '650', saveRule: true }, now: NOW });
    assert.equal(out.ok, true); assert.equal(out.updated, 2); assert.ok(out.ruleId);
    const ls = Object.values(store.lines).filter((l) => l.product_handle === 'wheelset-x');
    assert.ok(ls.every((l) => l.unit_cost_at_sale === '650.0000' && l.cost_source === 'rule' && l.cost_frozen_at && !l.needs_check));
    assert.equal(store.auditRows.length, 1); assert.equal(store.auditRows[0].action, 'set_cost');
    assert.equal(store.rules.length, 1);
    // the next order of that product picks the rule up on the next sync
    await runSync({ store, gql: gqlFor([[orderNode({ id: 63, lines: [{ handle: 'wheelset-x', title: 'Wheelset X', price: 1000, tracked: false, type: 'Wheelset' }] })]]), now: NOW });
    assert.equal(Object.values(store.lines).find((l) => l.shopify_order_id === 63).cost_source, 'rule');
    // a later sync does not undo the typed cost
    await runSync({ store, gql: gqlFor([nodes]), now: NOW });
    assert.equal(Object.values(store.lines).find((l) => l.shopify_order_id === 60).unit_cost_at_sale, '650.0000');
});
test('per-spoke cost needs a spoke count; percent and bad numbers are refused in plain words', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    await runSync({ store, gql: gqlFor([[orderNode({ id: 70, lines: [{ handle: 'i9-system-spokes', vendor: 'Industry Nine', title: 'Industry Nine SYSTEM Spokes', variant: 'Orange / 28', price: 150, cost: 6.1 }] })]]), now: NOW });
    let out = await applyCost({ store, input: { handle: 'i9-system-spokes', method: 'per_spoke', value: '6.10' }, now: NOW });
    assert.equal(out.ok, false); assert.match(out.error, /how many spokes/);
    out = await applyCost({ store, input: { handle: 'i9-system-spokes', method: 'per_spoke', value: '6.10', spokes: '28' }, now: NOW });
    assert.equal(out.ok, true);
    assert.equal(Object.values(store.lines)[0].unit_cost_at_sale, (6.1 * 28).toFixed(4));
    assert.equal(Object.values(store.lines)[0].needs_check, false);
    assert.equal((await applyCost({ store, input: { handle: 'x', method: 'per_unit', value: 'abc' }, now: NOW })).ok, false);
    assert.equal((await applyCost({ store, input: { handle: 'x', method: 'percent', value: '5000' }, now: NOW })).ok, false);
    assert.equal((await applyCost({ store, input: { title: 'Custom', method: 'per_unit', value: '5', saveRule: true }, now: NOW })).ok, false);
});
test('"from this month on" replaces already-set costs of that product only from that month', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-01-01T00:00:00Z' } });
    await runSync({ store, gql: gqlFor([[orderNode({ id: 80, createdAt: '2027-02-03T15:00:00Z', lines: [{ handle: 'h', price: 100, cost: 40 }] }), orderNode({ id: 81, createdAt: '2027-04-03T15:00:00Z', lines: [{ handle: 'h', price: 100, cost: 40 }] })]]), now: NOW });
    const out = await applyCost({ store, input: { handle: 'h', method: 'per_unit', value: '45', scope: 'all_from_month', fromMonth: '2027-04' }, now: NOW });
    assert.equal(out.updated, 1);
    assert.equal(Object.values(store.lines).find((l) => l.shopify_order_id === 80).unit_cost_at_sale, '40.0000');
    assert.equal(Object.values(store.lines).find((l) => l.shopify_order_id === 81).unit_cost_at_sale, '45.0000');
});

// ---------- handler: login, cron, sync window, csv ----------
const env = { DASHBOARD_PASSWORD: 'dash-pass', CRON_SECRET: 'cron-pass' };
test('handler: wrong or missing password is refused; the cron secret may only run the daily sync', async () => {
    const store = fakeStore();
    assert.equal((await handle({ method: 'GET', query: { view: 'status' }, headers: {}, env, store })).status, 401);
    assert.equal((await handle({ method: 'GET', query: { view: 'status' }, headers: { 'x-dashboard-auth': 'nope' }, env, store })).status, 401);
    assert.equal((await handle({ method: 'GET', query: { view: 'sales' }, headers: { 'x-dashboard-auth': 'dash-pass' }, env, store, now: NOW })).status, 200);
    assert.equal((await handle({ method: 'POST', body: { action: 'set_cost' }, headers: { authorization: 'Bearer cron-pass' }, env, store })).status, 403);
    assert.equal((await handle({ method: 'GET', query: { view: 'cron-sync' }, headers: { 'x-dashboard-auth': 'dash-pass' }, env, store })).status, 403);
    const ok = await handle({ method: 'GET', query: { view: 'cron-sync' }, headers: { authorization: 'Bearer cron-pass' }, env, store, now: NOW, makeGql: async () => gqlFor([[orderNode({ id: 90, lines: [{ price: 5, cost: 2 }] })]]) });
    assert.equal(ok.status, 200); assert.equal(ok.json.ok, true);
});
test('handler: sync is refused inside 8:50 to 9:20 am (cron skips quietly, button says why)', async () => {
    const store = fakeStore(); const quiet = new Date('2027-02-12T14:00:00Z');   // 9:00 am EST
    const btn = await handle({ method: 'POST', body: { action: 'sync' }, headers: { 'x-dashboard-auth': 'dash-pass' }, env, store, now: quiet, makeGql: async () => { throw new Error('must not be called'); } });
    assert.equal(btn.status, 423); assert.match(btn.json.error, /8:50/);
    const cron = await handle({ method: 'GET', query: { view: 'cron-sync' }, headers: { 'x-loam-secret': 'cron-pass' }, env, store, now: quiet, makeGql: async () => { throw new Error('must not be called'); } });
    assert.ok(cron.json.skipped);
});
test('handler: tax payments are validated, saved and audited; CSV exports exist for every table', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-01-01T00:00:00Z' } });
    await runSync({ store, gql: gqlFor([[orderNode({ id: 95, state: 'NY', tax: 8, total: 108, lines: [{ price: 100, cost: 0, tracked: false }], taxLines: [{ title: 'New York State Tax', rate: 0.04, channelLiable: false, priceSet: M(8) }] }), orderNode({ id: 96, codes: ['test'], lines: [{ price: 5, cost: 1 }] })]]), now: NOW });
    const h = { 'x-dashboard-auth': 'dash-pass' };
    assert.equal((await handle({ method: 'POST', body: { action: 'add_tax_payment', paidDate: 'x', period: '2027-Q1', amount: '5' }, headers: h, env, store })).status, 400);
    assert.equal((await handle({ method: 'POST', body: { action: 'add_tax_payment', paidDate: '2027-03-20', period: '2027-Q1', amount: '0' }, headers: h, env, store })).status, 400);
    const good = await handle({ method: 'POST', body: { action: 'add_tax_payment', paidDate: '2027-03-20', period: '2027-Q1', amount: '5.00' }, headers: h, env, store });
    assert.equal(good.status, 200); assert.equal(store.auditRows.at(-1).action, 'add_tax_payment');
    for (const [q, head] of [[{ view: 'sales', year: '2027', csv: 'monthly' }, 'month,orders,gross_sales'], [{ view: 'sales', year: '2027', csv: 'types' }, 'product_type,units'], [{ view: 'sales', year: '2027', csv: 'lines' }, 'order,date,product'], [{ view: 'sales', year: '2027', csv: 'orders' }, 'order,date,status'], [{ view: 'queue', csv: '1' }, 'group_id,product,vendor,choice'], [{ view: 'tax', year: '2027', csv: '1' }, 'month,jurisdiction'], [{ view: 'tests', csv: '1' }, 'order,date,total,why_left_out']]) {
        const r = await handle({ method: 'GET', query: q, headers: h, env, store, now: NOW });
        assert.equal(r.status, 200, JSON.stringify(q)); assert.ok(r.csv.startsWith(head), JSON.stringify(q) + ' -> ' + r.csv.slice(0, 40)); assert.ok(r.filename.endsWith('.csv'));
    }
    const tests = await handle({ method: 'GET', query: { view: 'tests' }, headers: h, env, store, now: NOW });
    assert.equal(tests.json.orders.length, 1);
    const tax = await handle({ method: 'GET', query: { view: 'tax', year: '2027' }, headers: h, env, store, now: NOW });
    assert.equal(tax.json.ledger.total.collected, 800); assert.equal(tax.json.ledger.total.paid, 500); assert.equal(tax.json.ledger.total.owedNy, 300);
    assert.equal((await handle({ method: 'POST', body: { action: 'save_setting', key: 'fallback_margin_pct', value: '25' }, headers: h, env, store })).status, 200);
    assert.equal((await handle({ method: 'POST', body: { action: 'save_setting', key: 'anything_else', value: '1' }, headers: h, env, store })).status, 400);
});
test('CSV cells are quoted when they hold commas, quotes or line breaks', () => {
    assert.equal(U.toCsv(['a', 'b'], [['x,y', 'say "hi"'], ['line\nbreak', 'ok']]), 'a,b\r\n"x,y","say ""hi"""\r\n"line\nbreak",ok\r\n');
});
test('busy store: throttled answers are waited out, other errors pass through', async () => {
    let n = 0; const g = withRetry(async () => { n += 1; if (n < 3) throw new Error('Shopify: [{"message":"Throttled"}]'); return { ok: 1 }; }, { sleep: async () => {} });
    assert.deepEqual(await g('q'), { ok: 1 });
    await assert.rejects(withRetry(async () => { throw new Error('Shopify: Access denied'); }, { sleep: async () => {} })('q'), /Access denied/);
});

// ---------- privacy ----------
test('privacy: the Shopify query asks for no customer field, and no table or stored row has one', () => {
    const q = S.ORDERS_QUERY.toLowerCase();
    for (const bad of ['customer', 'email', 'phone', 'billingaddress', 'address1', 'address2', 'firstname', 'lastname', 'zip', 'city', 'note', 'name:']) assert.ok(!q.includes(bad.replace('name:', 'zzzz')) || bad === 'name:', 'query mentions ' + bad);
    assert.ok(/shippingAddress \{ provinceCode countryCodeV2 \}/.test(S.ORDERS_QUERY));
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_001_core.sql'), 'utf8').replace(/\r\n/g, '\n').toLowerCase();
    for (const bad of ['customer', 'email', 'phone', 'first_name', 'last_name', 'address1', 'street', 'zip', 'postal']) assert.ok(!sql.includes(bad), 'sql mentions ' + bad);
    const m = S.mapOrder(orderNode({ id: 5, state: 'NY', lines: [{ price: 1 }] }));
    const keys = JSON.stringify(Object.keys(S.orderRow(m.order)).concat(Object.keys(m.lines[0]))).toLowerCase();
    for (const bad of ['customer', 'email', 'phone', 'address', 'first', 'last']) assert.ok(!keys.includes(bad), 'row has ' + bad);
});
test('privacy: the books code never logs and never reads key files', () => {
    const dir = path.join(__dirname, '..', 'lib', 'books');
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : []));
    for (const f of walk(dir)) { const src = fs.readFileSync(f, 'utf8'); assert.ok(!/console\.(log|error|warn|info)/.test(src), f + ' logs'); }
    const api = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'books.js'), 'utf8');
    assert.ok(!/console\./.test(api));
});
test('SQL file is idempotent and seeds the settings Jerry asked for', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_001_core.sql'), 'utf8').replace(/\r\n/g, '\n');
    for (const t of ['books_orders', 'books_order_lines', 'books_refunds', 'books_payouts', 'books_sales_tax', 'books_sales_tax_payments', 'books_cost_rules', 'books_categories', 'books_settings', 'books_audit']) assert.ok(new RegExp('create table if not exists public\\.' + t + ' ').test(sql), t);
    assert.ok(!/drop\s+table/i.test(sql)); assert.ok(!/106000|opening_inventory/.test(sql));
    assert.equal((sql.match(/enable row level security/g) || []).length, 10);
});

// ---------- answer key (Agent C's 2026 files) ----------
const KEY_DIR = 'C:/Users/jerry/Documents/loamlabs llc/loamlabs-system-builder/agent-prompts/data/tax_2026/shopify';
test('answer key: the monthly file adds up to the totals Jerry gave, and the tool maths reproduces them from order-shaped rows', { skip: !fs.existsSync(KEY_DIR) }, () => {
    const K = require('../lib/books/check-2026');
    const key = K.loadKey(KEY_DIR);
    // one order per month carrying that month's gross / discounts / shipping / tax, and one refund per month carrying its returns
    const orders = [], refunds = [];
    Object.entries(key.months).forEach(([mk, r], i) => {
        for (let n = 0; n < r.orders; n++) orders.push({ shopify_order_id: i * 1000 + n, order_date: mk + '-15', gross_sales: n === 0 ? U.centsToStr(r.gross) : '0.00', discounts: n === 0 ? U.centsToStr(r.discounts) : '0.00', shipping_charged: n === 0 ? U.centsToStr(r.shipping) : '0.00', tax_collected: n === 0 ? U.centsToStr(r.tax) : '0.00', test_order: false, cancelled: false });
        refunds.push({ shopify_order_id: i * 1000, refund_date: mk + '-20', items_amount: U.centsToStr(r.returns), tax_refunded: '0.00', restocked_lines: [] });
    });
    const months = R.buildMonthly({ orders, lines: [], refunds });
    const res = K.compare(key, months, null);
    assert.deepEqual(res.bad, []);
    const sumKey = (f) => Object.values(key.months).reduce((s, m) => s + m[f], 0);
    assert.equal(Object.values(months).reduce((s, m) => s + m.net, 0), sumKey('net'));
    assert.equal(Object.values(months).reduce((s, m) => s + m.orders, 0), sumKey('orders'));
});

test('if the ship-to state is protected customer data, orders are read without it and the run still works', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z' } });
    const seen = [];
    const g = async (query, vars) => {
        if (/accessScopes/.test(query)) return { currentAppInstallation: { accessScopes: ['read_orders', 'read_all_orders'].map((handle) => ({ handle })) } };
        seen.push(/shippingAddress/.test(query));
        if (/shippingAddress/.test(query)) throw new Error('Shopify: [{"message":"This app is not approved to access the shippingAddress field (protected customer data)"}]');
        return { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [orderNode({ id: 97, lines: [{ price: 10, cost: 4 }], taxLines: [{ title: 'Some State Tax', rate: 0.05, channelLiable: true, priceSet: M(1) }] })] } };
    };
    const out = await runSync({ store, gql: g, now: NOW });
    assert.equal(out.ok, true); assert.deepEqual(seen, [true, false]); assert.match(out.warnings.join(' '), /Ship-to state/);
    assert.equal(store.taxes[0].collected_by, 'marketplace_withheld');
});

test('quantity is as ordered (currentQuantity drops refunded units, refunds are counted on their own); order-level discounts and current shipping are used', () => {
    const n = orderNode({ id: 200, lines: [{ price: 100, qty: 2, cost: 10 }], ship: 25, total: 200 });
    n.lineItems.nodes[0].currentQuantity = 0;   // the unit was refunded later
    n.currentShippingPriceSet = M(0);           // shipping removed by an order edit
    n.totalDiscountsSet = M(30);                // a discount not spread over the lines
    const m = S.mapOrder(n);
    assert.equal(m.lines[0].quantity, 2); assert.equal(m.order.gross_cents, 20000);
    assert.equal(m.order.shipping_cents, 0); assert.equal(m.order.discounts_cents, 3000);
});
test('"Re-read all orders" resets the sync to the beginning and is audited', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-02-01T00:00:00Z', run: { mode: 'updated' } } });
    const out = await handle({ method: 'POST', body: { action: 'resync_all' }, headers: { 'x-dashboard-auth': 'dash-pass' }, env, store });
    assert.equal(out.status, 200); assert.equal(store.state.initialDone, false); assert.equal(store.state.run, null); assert.equal(store.auditRows.at(-1).action, 'resync_all');
});

// ---------- job 1b ----------
test('cancelled order where money was kept counts the kept amount as sales; a voided or fully refunded one stays out', () => {
    const base = (o) => orderNode({ id: o.id, createdAt: '2026-11-25T18:00:00Z', cancelledAt: '2026-11-26T00:00:00Z', lines: [{ price: 146, cost: 50 }], ship: 25, total: 171, ...o });
    const refund = { id: 'gid://shopify/Refund/1', createdAt: '2026-12-03T15:00:00Z', totalRefundedSet: M(141.8), refundShippingLines: { nodes: [{ subtotalAmountSet: M(25), taxAmountSet: M(0) }] }, refundLineItems: { nodes: [{ quantity: 1, restockType: 'CANCEL', subtotalSet: M(146), totalTaxSet: M(0), lineItem: { id: 'gid://shopify/LineItem/3000' } }] } };
    const kept = S.mapOrder({ ...base({ id: 300, status: 'PARTIALLY_REFUNDED', refundsList: [refund] }), netPaymentSet: M(29.2), currentTotalTaxSet: M(0), currentShippingPriceSet: M(0) });
    assert.equal(kept.order.cancelled, false); assert.match(kept.order.excluded_reason, /kept 29\.20/);
    assert.equal(kept.refunds[0].items_cents, 11680);                 // money actually paid back for items (141.80 less 25.00 shipping)
    assert.equal(kept.order.gross_cents - kept.refunds[0].items_cents, 2920);   // net sales over the life of the order = what was kept
    assert.ok(kept.lines.every((l) => l.excluded));
    const voided = S.mapOrder({ ...base({ id: 301, status: 'VOIDED' }), netPaymentSet: M(0) });
    assert.equal(voided.order.cancelled, true);
    const allBack = S.mapOrder({ ...base({ id: 302, status: 'REFUNDED' }), netPaymentSet: M(0) });
    assert.equal(allBack.order.cancelled, true);
    const months = R.buildMonthly({ orders: [S.orderRow(kept.order)], lines: kept.lines.map((l) => ({ ...l, unit_price: '146.00', line_discount: '0.00', unit_cost_at_sale: '50.0000', cost_source: 'shopify' })), refunds: kept.refunds.map(S.refundRow) });
    assert.equal(months['2026-11'].net, 14600); assert.equal(months['2026-12'].net, -11680); assert.equal(months['2026-11'].orders, 1);
    assert.equal(months['2026-11'].cogs, 0);   // no cost for a cancelled order
});
test('dating: a return with no money goes to the order month; order edits (items cancelled, no money) and paid refunds go on the refund day', () => {
    const money0 = { id: 'gid://shopify/Refund/2', createdAt: '2026-12-09T02:00:00Z', totalRefundedSet: M(0), refundShippingLines: { nodes: [] }, refundLineItems: { nodes: [{ quantity: 1, restockType: 'RETURN', subtotalSet: M(1659.99), totalTaxSet: M(0), lineItem: { id: 'gid://shopify/LineItem/4000' } }] } };
    const real = { id: 'gid://shopify/Refund/3', createdAt: '2026-12-09T02:00:00Z', totalRefundedSet: M(50), refundShippingLines: { nodes: [] }, refundLineItems: { nodes: [{ quantity: 1, restockType: 'RETURN', subtotalSet: M(50), totalTaxSet: M(0), lineItem: { id: 'gid://shopify/LineItem/4000' } }] } };
    const editNoMoney = { ...real, id: 'gid://shopify/Refund/5', totalRefundedSet: M(0), refundLineItems: { nodes: [{ quantity: 1, restockType: 'CANCEL', subtotalSet: M(50), totalTaxSet: M(0), lineItem: { id: 'gid://shopify/LineItem/4000' } }] } };
    const cancelItems = { ...real, id: 'gid://shopify/Refund/4', refundLineItems: { nodes: [{ quantity: 1, restockType: 'CANCEL', subtotalSet: M(50), totalTaxSet: M(0), lineItem: { id: 'gid://shopify/LineItem/4000' } }] } };
    const mk = (refundsList) => S.mapOrder(orderNode({ id: 400, createdAt: '2026-11-25T18:00:00Z', lines: [{ price: 100 }], refundsList }));
    assert.equal(mk([money0]).refunds[0].refund_date, '2026-11-25');
    assert.equal(mk([real]).refunds[0].refund_date, '2026-12-08');   // 2:00 am UTC Dec 9 is Dec 8 in New York
    assert.equal(mk([editNoMoney]).refunds[0].refund_date, '2026-12-08');   // #1360 in the key: the edit counts on the day of the edit
    assert.equal(mk([cancelItems]).refunds[0].refund_date, '2026-12-08');   // a cancellation refund that paid money back is dated when it was paid
});
test('an edited order uses its current tax: the jurisdiction lines are scaled down, a refund of tax is not counted twice', () => {
    const n = orderNode({ id: 500, state: 'NY', tax: 57.6, ship: 45, taxLines: [{ title: 'New York State Tax', rate: 0.04, channelLiable: false, priceSet: M(28.8) }, { title: 'Broome County Tax', rate: 0.04, channelLiable: false, priceSet: M(28.8) }], lines: [{ price: 100 }] });
    n.currentTotalTaxSet = M(54);
    const m = S.mapOrder(n);
    assert.deepEqual(m.taxes.map((t) => t.amount_cents), [2700, 2700]); assert.equal(m.order.tax_cents, 5400);
    const n2 = orderNode({ id: 501, state: 'NY', tax: 8, taxLines: [{ title: 'New York State Tax', rate: 0.08, channelLiable: false, priceSet: M(8) }], lines: [{ price: 100 }], refundsList: [{ id: 'gid://shopify/Refund/9', createdAt: '2027-02-12T00:00:00Z', totalRefundedSet: M(108), refundShippingLines: { nodes: [] }, refundLineItems: { nodes: [{ quantity: 1, restockType: 'RETURN', subtotalSet: M(100), totalTaxSet: M(8), lineItem: { id: 'x' } }] } }] });
    n2.currentTotalTaxSet = M(0);   // all tax refunded: not an edit
    assert.equal(S.mapOrder(n2).order.tax_cents, 800);
});
test('payouts: the Payments account permission is required too, and the error says which one', async () => {
    const sc = await S.checkScopes(async () => ({ currentAppInstallation: { accessScopes: ['read_orders', 'read_all_orders', 'read_shopify_payments_payouts'].map((handle) => ({ handle })) } }));
    assert.equal(sc.canReadPayouts, false); assert.deepEqual(sc.missing.map((m) => m.handle), ['read_shopify_payments_accounts']);
    const bad = await S.readPayouts(async () => { throw new Error('Shopify: [{"message":"Access denied for shopifyPaymentsAccount field. Required access: the `read_shopify_payments` or the `read_shopify_payments_accounts` access scope.","locations":[]}]'); });
    assert.equal(bad.ok, false); assert.match(bad.error, /read_shopify_payments_accounts/);
});

// ---------- job 1c: layout ----------
test('Books layout: full width, tight wrapping headers, numbers that never wrap, scroll only when a narrow window needs it', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'Books.js'), 'utf8');
    assert.ok(!/max-w-(6xl|5xl|4xl|3xl)/.test(src), 'the page must not be capped in width');
    assert.ok(/<div className="w-full">/.test(src));
    const th = src.match(/const th = '([^']+)'/)[1], td = src.match(/const td = '([^']+)'/)[1], tdWrap = src.match(/const tdWrap = '([^']+)'/)[1];
    assert.ok(!/whitespace-nowrap/.test(th), 'headers may wrap onto two lines');
    assert.ok(/text-right/.test(th) && /text-right/.test(td) && /tabular-nums/.test(td));
    assert.ok(/whitespace-nowrap/.test(td), 'no wrapping inside numbers');
    assert.ok(/text-xs/.test(td) && /px-1\.5/.test(td) && /px-1\.5/.test(th));
    assert.ok(!/whitespace-nowrap/.test(tdWrap), 'free text may wrap');
    const tables = src.match(/<table className="w-full">/g) || [];
    const wrappers = src.match(/overflow-x-auto/g) || [];
    assert.ok(tables.length >= 5 && wrappers.length >= tables.length, 'every table sits in a wrapper that scrolls only when it must');
    for (const col of ['Orders', 'Gross sales', 'Discounts', 'Returns', 'Net sales', 'Shipping charged', 'Tax collected (not revenue)', 'Revenue', 'Cost of items sold', 'Gross profit']) assert.ok(src.includes(col), col);
    assert.ok(src.includes('>Margin<') && src.includes('>Estimated costs<'));
});

// ---------- job 2: report types + sidebar order ----------
const RT = require('../lib/books/report-types');
const SEEDJS = require('../lib/books/report-types-seed');
const ln = (o) => ({ shopify_line_id: o.id || 1, shopify_order_id: 1, order_number: '#1', order_date: '2026-06-10', product_id: o.pid ?? null, product_handle: o.handle ?? null, vendor: o.vendor ?? null, product_title: o.title ?? 'Item', product_type: o.type ?? null, quantity: o.qty ?? 1, unit_price: String(o.price ?? 100), line_discount: '0.00', unit_cost_at_sale: String(o.cost ?? 40), cost_source: 'shopify', excluded: false, test_order: false });
test('report type: most specific row wins (product number, handle, vendor + title, hand-typed title), then the store type, then Unmapped', () => {
    const rules = [
        { id: 1, match_kind: 'custom_title', match_value: 'hub', report_type: 'T-custom', active: true },
        { id: 2, match_kind: 'vendor_title', match_vendor: 'Acme', match_value: 'hub', report_type: 'T-vendor', active: true },
        { id: 3, match_kind: 'handle', match_value: 'hub-a', report_type: 'T-handle', active: true },
        { id: 4, match_kind: 'product_id', match_value: '777', report_type: 'T-id', active: true },
    ];
    const full = ln({ pid: 777, handle: 'hub-a', vendor: 'Acme', title: 'Acme Hub A', type: 'Store Type' });
    assert.equal(RT.resolveReportType(full, rules).type, 'T-id');
    assert.equal(RT.resolveReportType({ ...full, product_id: 778 }, rules).type, 'T-handle');
    assert.equal(RT.resolveReportType({ ...full, product_id: 778, product_handle: 'x' }, rules).type, 'T-vendor');
    assert.equal(RT.resolveReportType({ ...full, product_id: 778, product_handle: 'x', vendor: 'Other' }, rules).type, 'Store Type');   // custom rows never match a line that has a product
    assert.equal(RT.resolveReportType(ln({ title: 'Hand typed hub line' }), rules).type, 'T-custom');   // no product: custom title matches
    assert.deepEqual(RT.resolveReportType(ln({ pid: 5, title: 'Thing' }), rules), { type: 'Unmapped', source: 'unmapped', ruleId: null });
    assert.equal(RT.resolveReportType(full, rules.map((r) => (r.id === 4 ? { ...r, active: false } : r))).type, 'T-handle');   // turned off
    assert.equal(RT.resolveReportType(ln({ title: 'HUB', type: '' }), rules).source, 'mapping');   // case-insensitive
});
test('report type rows are checked in plain words', () => {
    assert.equal(RT.cleanRule({ match_kind: 'product_id', match_value: 'abc', report_type: 'X' }).ok, false);
    assert.equal(RT.cleanRule({ match_kind: 'vendor_title', match_value: 'x', report_type: 'X' }).ok, false);
    assert.equal(RT.cleanRule({ match_kind: 'handle', match_value: 'h', report_type: '' }).ok, false);
    assert.equal(RT.cleanRule({ match_kind: 'handle', match_value: 'h', report_type: 'unmapped' }).ok, false);
    assert.equal(RT.cleanRule({ match_kind: 'nope', match_value: 'h', report_type: 'X' }).ok, false);
    assert.equal(RT.cleanRule({ match_kind: 'handle', match_value: 'h', report_type: 'Tires' }).ok, true);
});
test('starting mapping: the SQL file holds exactly the seed rows, is idempotent, and only uses names from the audit', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_002_report_types.sql'), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(sql.includes(SEEDJS.seedSql())); assert.match(sql, /create table if not exists public\.books_report_types/); assert.match(sql, /enable row level security/); assert.ok(!/drop\s+table/i.test(sql));
    assert.equal((sql.match(/insert into public\.books_report_types/g) || []).length, SEEDJS.SEED.length);
    for (const bad of ['email', 'phone', 'street', 'first_name']) assert.ok(!sql.toLowerCase().includes(bad));
    const types = new Set(SEEDJS.SEED.map((r) => r.report_type));
    for (const t of SEEDJS.NEW_TYPES) assert.ok(types.has(t), t);
    assert.ok(!types.has('Unmapped'));
});
test('starting mapping matches the 2026 no-type products and hand-typed lines', () => {
    const rules = SEEDJS.SEED.map((r, i) => ({ id: i + 1, active: true, ...r }));
    const T = (l) => RT.resolveReportType(l, rules);
    assert.equal(T(ln({ pid: 8764684206387, type: '' })).type, 'Rims (multiple sizes)');
    assert.equal(T(ln({ pid: 9737495216435, type: '' })).type, 'Spoke Nipples');
    assert.equal(T(ln({ pid: 9920893157683, type: '' })).type, 'Disc Brake Rotors');
    for (const [title, type] of [['Reserve 57|64 Tune hubs/Carbon spokes', 'Hand Built Wheelsets'], ['SRAM XX DH Eagle AXS T-Type, 7sp RD, Black', 'Drivetrain'], ['XX T-Type Chain', 'Drivetrain'], ['POD Ultimate Controller', 'Drivetrain'], ['Hope Pro5 Front Hub - 6-Bolt - 12x100mm', 'Mountain Hubs'], ['DT Swiss 350 6-Bolt Front Hub 15x100mm w/ DT Swiss 100 mm Q/R Kit', 'Mountain Hubs'], ['Spoke Nipple Washers', 'Spoke Nipples'], ['Shipping', 'Non-product lines'], ['wheel build shipping', 'Non-product lines'], ['Shipping for items that went to wrong address', 'Non-product lines'], ['return', 'Non-product lines'], ['Substituting DT Swiss 180 hubset (non-DICUT) - $100 discount', 'Non-product lines'], ['Wheelset repair', 'Non-product lines'], ['Customer providing hubs, spokes and spoke nipples.', 'Non-product lines'], ['Reserve 99 warranty rim replacement and rebuild', 'Non-product lines'], ['Berd spoke/hub insert restock fee', 'Hub Parts & Accessories'], ['SRAM Battery Charger', 'Drivetrain'], ['SRAM XS-797 XX DH T-Type 7sp Cassette 10-24t Slim XD Silver', 'Drivetrain']]) assert.equal(T(ln({ title })).type, type, title);
});
test('editing the mapping regroups at once; the product type table keeps the same totals (no type row gone)', () => {
    const orders = [{ shopify_order_id: 1, order_date: '2026-06-10', gross_sales: '0', discounts: '0', shipping_charged: '0', tax_collected: '0', test_order: false, cancelled: false }];
    const lines = [ln({ id: 1, pid: 11, title: 'Widget', price: 100, qty: 2, cost: 30 }), ln({ id: 2, title: 'Shipping', price: 0, qty: 1 }), ln({ id: 3, pid: 12, title: 'Gadget', type: 'Suspension', price: 50, qty: 1, cost: 20 })];
    const before = R.buildByType({ orders, lines, refunds: [] }, ['2026-06']);
    assert.deepEqual(Object.keys(before).sort(), ['(no type)', 'Suspension']);
    const total = (t) => Object.values(t).reduce((s, r) => ({ gross: s.gross + r.gross, net: s.net + r.net, cogs: s.cogs + r.cogs, units: s.units + r.units }), { gross: 0, net: 0, cogs: 0, units: 0 });
    let rules = [{ id: 1, match_kind: 'product_id', match_value: '11', report_type: 'Tires', active: true }];
    let after = R.buildByType({ orders, lines, refunds: [] }, ['2026-06'], RT.makeTypeOf(rules));
    assert.deepEqual(total(after), total(before));
    assert.ok(after.Tires && after.Unmapped && !after['(no type)']);
    rules = rules.concat([{ id: 2, match_kind: 'custom_title', match_value: 'shipping', report_type: 'Non-product lines', active: true }]);
    after = R.buildByType({ orders, lines, refunds: [] }, ['2026-06'], RT.makeTypeOf(rules));
    assert.deepEqual(Object.keys(after).sort(), ['Non-product lines', 'Suspension', 'Tires']); assert.deepEqual(total(after), total(before));
    rules = rules.map((r) => (r.id === 1 ? { ...r, report_type: 'Spoke Nipples' } : r));   // edit: history regroups, no re-read
    assert.ok(R.buildByType({ orders, lines, refunds: [] }, ['2026-06'], RT.makeTypeOf(rules))['Spoke Nipples']);
});
test('report types page and actions: unmapped list, previews, add / edit / turn off, audit, CSV, missing table', async () => {
    const store = fakeStore({ state: { initialDone: true, lastSyncedAt: '2027-01-01T00:00:00Z' } });
    store.rt = [];
    store.loadReportTypes = async () => ({ rules: store.rt, missing: store.rtMissing === true });
    store.saveReportType = async (id, row) => { if (id) { Object.assign(store.rt.find((r) => r.id === id), row); return store.rt.find((r) => r.id === id); } const r = { id: store.rt.length + 1, ...row }; store.rt.push(r); return r; };
    store.setReportTypeActive = async (id, a) => { store.rt.find((r) => r.id === id).active = a; };
    await runSync({ store, gql: gqlFor([[orderNode({ id: 600, createdAt: '2027-02-03T15:00:00Z', lines: [{ handle: 'thing', pid: 424242, title: 'Thing', type: '', price: 100, cost: 10 }, { noProduct: true, title: 'Shipping', price: 0 }] })]]), now: NOW });
    for (const l of Object.values(store.lines)) l.product_type = '';
    const h = { 'x-dashboard-auth': 'dash-pass' };
    const get = (q) => handle({ method: 'GET', query: q, headers: h, env, store, now: NOW });
    let v = (await get({ view: 'report_types', year: '2027' })).json;
    assert.equal(v.unmapped.length, 2); assert.equal(v.unmappedLines, 2);
    const post = (b) => handle({ method: 'POST', body: b, headers: h, env, store, now: NOW });
    assert.equal((await post({ action: 'save_report_type', match_kind: 'product_id', match_value: 'x', report_type: 'Tires' })).status, 400);
    assert.equal((await post({ action: 'save_report_type', match_kind: 'product_id', match_value: '424242', report_type: 'Tires' })).status, 200);
    assert.equal((await post({ action: 'save_report_type', match_kind: 'custom_title', match_value: 'Shipping', report_type: 'Non-product lines' })).status, 200);
    v = (await get({ view: 'report_types', year: '2027' })).json;
    assert.equal(v.unmapped.length, 0); assert.equal(v.rules.find((r) => r.match_value === '424242').matches.lines, 1); assert.deepEqual(v.rules.find((r) => r.match_value === '424242').matches.products, ['Thing']);
    const sales = (await get({ view: 'sales', year: '2027' })).json;
    assert.deepEqual(Object.keys(sales.types).sort(), ['Non-product lines', 'Tires']);
    await post({ action: 'save_report_type', id: 1, match_kind: 'product_id', match_value: '424242', report_type: 'Spoke Nipples' });
    assert.ok((await get({ view: 'sales', year: '2027' })).json.types['Spoke Nipples']);
    await post({ action: 'toggle_report_type', id: 1, active: false });
    assert.equal((await get({ view: 'sales', year: '2027' })).json.types.Unmapped.units, 1);
    assert.ok(store.auditRows.some((a) => a.action === 'add_report_type') && store.auditRows.some((a) => a.action === 'edit_report_type') && store.auditRows.some((a) => a.action === 'toggle_report_type'));
    assert.ok((await get({ view: 'report_types', year: '2027', csv: 'rules' })).csv.startsWith('kind,match,vendor,report_type'));
    assert.ok((await get({ view: 'report_types', year: '2027', csv: 'unmapped' })).csv.startsWith('product,vendor,handle'));
    store.rtMissing = true; store.rt = [];
    assert.equal((await get({ view: 'report_types', year: '2027' })).json.missingTable, true);
    assert.equal((await get({ view: 'sales', year: '2027' })).status, 200);   // reports still work without the table
    assert.equal((await handle({ method: 'POST', body: { action: 'save_report_type', match_kind: 'handle', match_value: 'h', report_type: 'X' }, headers: { authorization: 'Bearer cron-pass' }, env, store })).status, 403);
});
test('privacy: the report types table and page hold no customer fields', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'books', 'report-types.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'lib', 'books', 'report-types-seed.js'), 'utf8');
    for (const bad of ['email', 'phone', 'address', 'first_name']) assert.ok(!src.toLowerCase().includes(bad), bad);
});
test('the ops dashboard left menu is in alphabetical order, and the tab that opens first is unchanged', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'pages', 'index.js'), 'utf8');
    const nav = src.slice(src.indexOf('<nav className="space-y-1 flex-grow">'), src.indexOf('</nav>', src.indexOf('<nav className="space-y-1 flex-grow">')));
    const labels = [...nav.matchAll(/label="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(labels, ['Books', 'BTI Sync', 'Component Library', 'Currency Pricing', 'Hub Sound', 'Order Sheet', 'Own-component orders', 'Product Lab', 'Shop Health', 'Social', 'Vendor Watcher']);
    assert.deepEqual([...labels].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())), labels);
    assert.match(src, /const \[activeTab, setActiveTab\] = useState\('vendors'\);/);
    for (const tab of ['vendors', 'bti_sync', 'own_orders', 'currency_pricing', 'books', 'product_lab', 'order_sheet', 'hub_sound', 'social', 'component_library']) assert.ok(nav.includes(`'${tab}'`), tab);
    assert.ok(nav.includes("resolveTab(activeTab) === 'shop_health'"));
});
