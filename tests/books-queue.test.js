const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { choiceOf, freehubIndexes } = require('../lib/books/choice');
const { buildGroupedQueue, groupLineIds } = require('../lib/books/queue-groups');
const QA = require('../lib/books/queue-actions');
const { chooseCost } = require('../lib/books/costs');
const { buildLineRow } = require('../lib/books/sync');
const R = require('../lib/books/reports');
const { handle } = require('../lib/books/handler');

let id = 1000;
const line = (o) => ({ shopify_line_id: o.id ?? id++, shopify_order_id: 1, order_number: '#1', order_date: o.date || '2026-06-10', product_id: o.pid ?? 111, product_handle: o.handle === undefined ? 'gravel-wheelset' : o.handle, vendor: o.vendor ?? 'Reserve', product_title: o.title ?? 'Gravel Wheelset', product_type: '', variant_title: o.variant ?? null, quantity: o.qty ?? 1, unit_price: String(o.price ?? 2000), line_discount: '0.00', unit_cost_at_sale: o.cost ?? '1400.0000', cost_source: o.source ?? 'estimated_margin', cost_frozen_at: o.frozen ?? null, needs_check: !!o.check, excluded: false, test_order: false, sku: null, spoke_count: null });
const V = (hub, spokes, fh, extra = {}) => line({ variant: `${hub} / ${spokes} / ${fh}`, ...extra });

// ---------- freehub detection ----------
test('freehub is found by option name when known, else by value; Centerlock is not a freehub; Campagnolo counts', () => {
    assert.equal(choiceOf('DT 350 / Aero Blade - BLACK / XDR').key, 'dt 350 / aero blade - black');
    assert.equal(choiceOf('DT 350 / Aero Blade - BLACK / HG11').key, choiceOf('DT 350 / Aero Blade - BLACK / XDR').key);
    assert.equal(choiceOf('DT 180 DICUT / HG11 / Black').key, 'dt 180 dicut / black');            // freehub in the middle
    assert.equal(choiceOf('DT 240 / XDR / Centerlock').key, 'dt 240 / centerlock');
    assert.equal(choiceOf('DT Swiss 240 SP / Campy N3W / Black').key, 'dt swiss 240 sp / black');
    assert.equal(choiceOf('DT 350 / BERD - BLACK / MS').hadFreehub, true);
    assert.equal(choiceOf('27.5" / 28h / Black').key, '27.5" / 28h / black');                       // no freehub: unchanged
    assert.equal(choiceOf('').key, ''); assert.equal(choiceOf(null).key, '');
    for (const names of [['Hub', 'Spokes', 'Freehub'], ['Hub', 'Spokes', 'Freehub Driver'], ['Hub', 'Spokes', 'Driver'], ['Hub', 'Spokes', 'Free hub']]) assert.deepEqual(freehubIndexes(['A', 'B', 'Q'], names), [2], names.join());
    assert.deepEqual(freehubIndexes(['DT 350', 'XDR', 'Centerlock'], ['Hub', 'Freehub', 'Rotor mount']), [1]);
    assert.equal(choiceOf('Alpha / Beta / Gamma', ['Hub', 'Spokes', 'Freehub Driver']).key, 'alpha / beta');   // the option NAME decides even for an odd value
    assert.equal(choiceOf('DT 350 / XDR', ['Hub', 'Spokes', 'Freehub']).key, 'dt 350');                        // names do not fit: the value decides
    assert.equal(choiceOf('DT 350 / XDR / Black', null, { keepFreehub: true }).key, 'dt 350 / xdr / black');
});

// ---------- grouping ----------
test('one card per product + hub/spoke choice: XDR, HG11 and MS lines of the same choice are one group', () => {
    const ql = [V('DT 350', 'Aero Blade - BLACK', 'XDR'), V('DT 350', 'Aero Blade - BLACK', 'HG11'), V('DT 350', 'Aero Blade - BLACK', 'MS'), V('DT 240', 'Aero Blade - BLACK', 'XDR'), V('DT 240', 'BERD - BLACK', 'XDR')];
    const r = buildGroupedQueue({ queueLines: ql });
    assert.equal(r.groups.length, 3);
    const g = r.groups.find((x) => x.choiceKey === 'dt 350 / aero blade - black');
    assert.equal(g.lines, 3); assert.equal(g.units, 3); assert.equal(g.sales, 600000); assert.equal(g.variants.length, 3); assert.equal(g.hadFreehub, true); assert.equal(g.label, 'DT 350 / Aero Blade - BLACK');
    assert.equal(g.estUnit, 140000);
});
test('lines without options and hand-typed lines stay grouped by product or title; services are listed apart', () => {
    const ql = [line({ variant: null, price: 100, pid: 5, handle: 'thing', title: 'Thing' }), line({ variant: null, price: 100, pid: 5, handle: 'thing', title: 'Thing' }),
        line({ pid: null, handle: null, vendor: '', title: 'Hand typed wheelset', price: 3399, variant: null }), line({ pid: null, handle: null, vendor: '', title: 'Hand typed wheelset', price: 3399, variant: null }),
        line({ pid: 9, handle: 'assembly-service', vendor: 'LoamLabs', title: 'Assembly Service', variant: '120.00', price: 120 })];
    const r = buildGroupedQueue({ queueLines: ql });
    assert.equal(r.groups.length, 2); assert.equal(r.groups.find((g) => g.title === 'Thing').lines, 2); assert.equal(r.groups.find((g) => g.title === 'Hand typed wheelset').handle, null);
    assert.deepEqual(r.services.map((s) => s.title), ['Assembly Service']);
});
test('a wide price range (over 35 percent of the lowest) gets a warning; "split by freehub" makes one group per freehub', () => {
    const ql = [V('DT 350', 'Aero', 'XDR', { price: 1500 }), V('DT 350', 'Aero', 'HG11', { price: 1500 }), V('DT 350', 'Aero', 'MS', { price: 2500 })];
    const r = buildGroupedQueue({ queueLines: ql });
    assert.equal(r.groups[0].wide, true); assert.equal(r.groups[0].priceLow, 150000); assert.equal(r.groups[0].priceHigh, 250000);
    const narrow = buildGroupedQueue({ queueLines: [V('DT 350', 'Aero', 'XDR', { price: 1500 }), V('DT 350', 'Aero', 'HG11', { price: 1600 })] });
    assert.equal(narrow.groups[0].wide, false);
    const sp = buildGroupedQueue({ queueLines: ql, split: new Set([r.groups[0].productKey]) });
    assert.equal(sp.groups.length, 3); assert.ok(sp.groups.every((g) => g.split && g.wide === false));
    assert.equal(sp.totals.sales, r.totals.sales);
});
test('totals of sales are the same as the old product cards', () => {
    const ql = [V('DT 350', 'Aero', 'XDR'), V('DT 240', 'Aero', 'HG11'), line({ pid: 5, handle: 'thing', title: 'Thing', variant: null, price: 50 })];
    assert.equal(buildGroupedQueue({ queueLines: ql }).totals.sales, R.buildQueue(ql).totalSales);
});
test('filters (vendor, report type, under $50) and the progress line', () => {
    const ql = [V('DT 350', 'Aero', 'XDR'), line({ pid: 5, handle: 'thing', title: 'Thing', vendor: 'Acme', variant: null, price: 30 })];
    const typeOf = (l) => (l.vendor === 'Acme' ? 'Hub Parts' : 'Wheelsets');
    assert.equal(buildGroupedQueue({ queueLines: ql, typeOf, vendor: 'Acme' }).groups.length, 1);
    assert.equal(buildGroupedQueue({ queueLines: ql, typeOf, type: 'Wheelsets' }).groups[0].vendor, 'Reserve');
    const small = buildGroupedQueue({ queueLines: ql, typeOf, minSales: 5000 });
    assert.equal(small.groups.length, 1); assert.equal(small.hiddenGroups, 1); assert.equal(small.hiddenSales, 3000);
    const done = line({ pid: 7, handle: 'other', title: 'Other', variant: null, source: 'manual', frozen: '2027-01-01', cost: '10.0000' });
    const all = [...ql, done, line({ pid: 8, handle: 'plain', title: 'Plain', variant: null, source: 'shopify', frozen: '2027-01-01' })];
    const p = buildGroupedQueue({ queueLines: ql, costLines: all, typeOf }).progress;
    assert.equal(p.total, 3); assert.equal(p.done, 1); assert.equal(p.stillSales, 203000);   // shopify-costed lines are not "groups that needed you"
});

// ---------- saving a cost: rule for product + choice, freehub ignored ----------
function fakeStore(lines) {
    const s = { lines, rules: [], audits: [], settings: {}, sqlMissing: false, nextRule: 1 };
    return Object.assign(s, {
        async loadQueueLines() { return s.lines.filter((l) => !l.excluded && (['missing', 'estimated_margin'].includes(l.cost_source) || l.needs_check)); },
        async loadCostLines() { return s.lines.filter((l) => !l.excluded); },
        async findLines({ lineIds }) { return s.lines.filter((l) => !l.excluded && (lineIds || []).includes(l.shopify_line_id)); },
        async updateLine(i, f) { Object.assign(s.lines.find((l) => l.shopify_line_id === i), f); },
        async insertRule(r) { if (s.sqlMissing && r.match_choice) throw new Error('Could not find the match_choice column of books_cost_rules'); const row = { id: s.nextRule++, ...r }; s.rules.push(row); return { id: row.id }; },
        async audit(a) { s.audits.push(a); },
        async getSetting(k, d) { return k in s.settings ? s.settings[k] : d; }, async setSetting(k, v) { s.settings[k] = v; },
        async loadReportTypes() { return { rules: [], missing: false }; }, async getSettings() { return { fallbackMarginPct: 30 }; },
    });
}
const q = async (store, query = {}) => QA.loadQueue({ store, makeGql: null, query, typeOf: () => '' });
test('saving a cost on a group card fills only that group, saves a product + choice rule (no freehub), audits, and never touches frozen costs', async () => {
    const frozen = V('DT 350', 'Aero', 'XDR', { source: 'manual', frozen: '2027-01-01', cost: '1234.0000' });
    const store = fakeStore([V('DT 350', 'Aero', 'XDR'), V('DT 350', 'Aero', 'HG11'), V('DT 240', 'Aero', 'XDR'), frozen]);
    const qq = await q(store);
    const g = qq.groups.find((x) => x.choiceKey === 'dt 350 / aero');
    assert.equal(g.lines, 2);
    const out = await QA.applyGroup({ store, q: qq, input: { groupId: g.id, method: 'per_unit', value: '1500', saveRule: true, scope: 'queue' }, now: new Date('2027-02-01T12:00:00Z') });
    assert.equal(out.ok, true); assert.equal(out.updated, 2);
    assert.deepEqual(store.lines.slice(0, 2).map((l) => [l.unit_cost_at_sale, l.cost_source]), [['1500.0000', 'rule'], ['1500.0000', 'rule']]);
    assert.equal(store.lines[2].cost_source, 'estimated_margin');   // the other hub: untouched
    assert.equal(store.lines[3].unit_cost_at_sale, '1234.0000');    // frozen: untouched
    assert.equal(store.rules.length, 1); assert.equal(store.rules[0].match_handle, 'gravel-wheelset'); assert.equal(store.rules[0].match_choice, 'dt 350 / aero');
    assert.equal(store.audits.length, 1); assert.equal(store.audits[0].detail.choice, 'dt 350 / aero');
});
test('a rule for a choice covers every freehub later, not other hubs; the full-title rule (split) covers one freehub only', () => {
    const rule = { id: 1, match_handle: 'gravel-wheelset', match_choice: 'dt 350 / aero', rule_type: 'fixed_per_unit', value: '1500.0000', active: true };
    const base = { product_handle: 'gravel-wheelset', vendor: 'Reserve', product_type: '', unit_price_cents: 200000, quantity: 1, order_date: '2027-03-01', tracked: true, shopify_cost_mills: 0 };
    const row = (variant, rules, options) => buildLineRow({ ...base, shopify_line_id: 1, shopify_order_id: 1, order_number: '#1', product_id: 111, variant_title: variant, line_discount_cents: 0, unit_price_cents: 200000 }, undefined, { rules, fallbackMarginPct: 30, now: new Date('2027-03-02T00:00:00Z'), productOptions: options || {} });
    assert.equal(row('DT 350 / Aero / XDR', [rule]).cost_source, 'rule');
    assert.equal(row('DT 350 / Aero / MS', [rule]).unit_cost_at_sale, '1500.0000');
    assert.equal(row('DT 240 / Aero / XDR', [rule]).cost_source, 'estimated_margin');
    assert.equal(row('DT 350 / Aero / XDR', [rule], { 111: ['Hub', 'Spokes', 'Freehub'] }).cost_source, 'rule');
    const splitRule = { ...rule, id: 2, match_choice: 'dt 350 / aero / xdr', value: '1600.0000' };
    assert.equal(row('DT 350 / Aero / XDR', [rule, splitRule]).unit_cost_at_sale, '1600.0000');   // the split rule is more exact only by being newer; it matches just XDR
    assert.equal(row('DT 350 / Aero / MS', [splitRule]).cost_source, 'estimated_margin');
    assert.equal(chooseCost({ ...base, choice_key: 'x' }, { rules: [{ id: 3, match_choice: 'x', rule_type: 'fixed_per_unit', value: '5', active: true }] }).cost_source, 'estimated_margin');   // a choice without a handle never matches
});
test('a service product gets a $0.00 rule in one click (no guessed 70 percent), only for that product', async () => {
    const store = fakeStore([line({ pid: 9, handle: 'assembly-service', vendor: 'LoamLabs', title: 'Assembly Service', variant: '120.00', price: 120, qty: 2, cost: '84.0000' }), V('DT 350', 'Aero', 'XDR')]);
    const qq = await q(store);
    assert.equal(qq.services.length, 1);
    assert.equal(qq.services[0].estUnit, 8400);   // the guess the page would otherwise use: 70 percent
    const out = await QA.applyGroup({ store, q: qq, input: { groupId: qq.services[0].id, service: true, method: 'per_unit', value: '0', saveRule: true, scope: 'queue' }, now: new Date('2027-02-01T12:00:00Z') });
    assert.equal(out.ok, true); assert.equal(store.lines[0].unit_cost_at_sale, '0.0000'); assert.equal(store.lines[0].cost_source, 'rule');
    assert.equal(store.rules[0].match_handle, 'assembly-service'); assert.ok(!store.rules[0].match_choice); assert.match(store.lines[0].note, /no product cost/);
    assert.equal(store.lines[1].cost_source, 'estimated_margin');
});
test('"every line of this choice from a month on" replaces earlier costs of that choice only', async () => {
    const store = fakeStore([V('DT 350', 'Aero', 'XDR', { date: '2026-02-10', source: 'rule', frozen: '2026-03-01', cost: '1000.0000' }), V('DT 350', 'Aero', 'HG11', { date: '2026-05-10' }), V('DT 240', 'Aero', 'XDR', { date: '2026-05-10', source: 'rule', frozen: '2026-06-01', cost: '900.0000' })]);
    const qq = await q(store); const g = qq.groups[0];
    const out = await QA.applyGroup({ store, q: qq, input: { groupId: g.id, method: 'per_unit', value: '1450', scope: 'all_from_month', fromMonth: '2026-05', saveRule: false } });
    assert.equal(out.updated, 1); assert.equal(store.lines[0].unit_cost_at_sale, '1000.0000'); assert.equal(store.lines[1].unit_cost_at_sale, '1450.0000'); assert.equal(store.lines[2].unit_cost_at_sale, '900.0000');
});
test('if the rule column is not there yet the page says which SQL to run and changes nothing', async () => {
    const store = fakeStore([V('DT 350', 'Aero', 'XDR')]); store.sqlMissing = true;
    const qq = await q(store);
    const out = await QA.applyGroup({ store, q: qq, input: { groupId: qq.groups[0].id, method: 'per_unit', value: '1500', saveRule: true, scope: 'queue' } });
    assert.equal(out.ok, false); assert.equal(out.needsSql, true); assert.match(out.error, /books_004_cost_choice\.sql/); assert.equal(store.lines[0].cost_source, 'estimated_margin');
    const noRule = await QA.applyGroup({ store, q: qq, input: { groupId: qq.groups[0].id, method: 'per_unit', value: '1500', saveRule: false, scope: 'queue' } });
    assert.equal(noRule.ok, true);
});

// ---------- CSV out and in ----------
test('queue CSV out: one row per group with empty unit_cost and percent_of_price; no customer fields', async () => {
    const store = fakeStore([V('DT 350', 'Aero', 'XDR'), V('DT 350', 'Aero', 'HG11', { price: 2100 }), line({ pid: 5, handle: 'thing', title: 'Thing', variant: null, price: 50 })]);
    const csv = QA.queueCsv(await q(store));
    const rows = csv.trim().split('\r\n');
    assert.equal(rows[0], 'group_id,product,vendor,choice,lines,units,sales,lowest_price,highest_price,guessed_unit_cost,unit_cost,percent_of_price');
    assert.equal(rows.length, 3); assert.ok(rows.every((r, i) => i === 0 || /,,$/.test(r)));
    assert.match(rows[1], /DT 350 \/ Aero \/ any freehub/); assert.ok(/,2000\.00,2100\.00,1400\.00,,$/.test(rows[1]) || /,2000\.00,2100\.00,1410\.00,,$/.test(rows[1]));
    assert.ok(!/email|phone|customer/i.test(csv));
});
test('CSV in: preview first (change / skipped / errors / sales), nothing saved until Confirm; each applied row makes a rule and an audit row', async () => {
    const store = fakeStore([V('DT 350', 'Aero', 'XDR'), V('DT 240', 'Aero', 'XDR'), V('DT 180', 'Aero', 'XDR'), line({ pid: 5, handle: 'thing', title: 'Thing', variant: null, price: 50 })]);
    const qq = await q(store);
    const csv = QA.queueCsv(qq).trim().split('\r\n');
    const id = (i) => csv[i].split(',')[0];
    const filled = [csv[0], csv[1].replace(/,,$/, ',1500,'), csv[2].replace(/,,$/, ',,55'), csv[3].replace(/,,$/, ',10,20'), csv[4].replace(/,,$/, ',abc,'), '"not-a-group",x,x,x,1,1,1,1,1,1,9,'].join('\r\n');
    const pv = QA.previewCsv(qq, filled);
    assert.equal(pv.change.length, 2); assert.equal(pv.skipped, 0); assert.equal(pv.errors.length, 3);
    assert.deepEqual(pv.change.map((c) => c.method), ['per_unit', 'percent']);
    assert.equal(pv.totalSales, pv.change.reduce((s, c) => s + c.sales, 0));
    assert.equal(store.rules.length, 0); assert.equal(store.lines.filter((l) => l.cost_source === 'rule').length, 0);   // preview saved nothing
    const out = await QA.applyCsv({ store, q: qq, csvText: filled, now: new Date('2027-02-01T12:00:00Z') });
    assert.equal(out.ok, true); assert.equal(out.applied, 2); assert.equal(store.rules.length, 2);
    assert.equal(store.lines[0].unit_cost_at_sale, '1500.0000'); assert.equal(store.lines[1].unit_cost_at_sale, (2000 * 0.55).toFixed(4));
    assert.ok(store.audits.filter((a) => a.action === 'set_cost').length === 2 && store.audits.some((a) => a.action === 'queue_csv_apply'));
    assert.equal(QA.previewCsv(qq, 'a,b\n1,2').ok, false); assert.equal(QA.previewCsv(qq, '').ok, false);
    assert.ok(id(1));
});
test('handler: queue view, filters, CSV, group save and CSV upload over the API; the cron may not save', async () => {
    const lines = [V('DT 350', 'Aero', 'XDR'), V('DT 350', 'Aero', 'MS'), line({ pid: 9, handle: 'assembly-service', vendor: 'LoamLabs', title: 'Assembly Service', variant: '120.00', price: 120 })];
    const store = fakeStore(lines);
    const env = { DASHBOARD_PASSWORD: 'dash-pass', CRON_SECRET: 'cron-pass' }, H = { 'x-dashboard-auth': 'dash-pass' };
    const get = (query) => handle({ method: 'GET', query, headers: H, env, store, now: new Date('2027-02-01T12:00:00Z') });
    const post = (body, headers = H) => handle({ method: 'POST', body, headers, env, store, now: new Date('2027-02-01T12:00:00Z') });
    const v = (await get({ view: 'queue' })).json;
    assert.equal(v.groups.length, 1); assert.equal(v.services.length, 1); assert.equal(v.progress.total, 2); assert.ok(v.vendors.includes('Reserve'));
    assert.equal((await get({ view: 'queue', vendor: 'LoamLabs' })).json.groups.length, 0);
    assert.ok((await get({ view: 'queue', csv: '1' })).csv.startsWith('group_id,'));
    assert.equal((await post({ action: 'set_group_cost', groupId: v.groups[0].id, method: 'per_unit', value: '1500', saveRule: true, scope: 'queue' }, { authorization: 'Bearer cron-pass' })).status, 403);
    assert.equal((await post({ action: 'set_group_cost', groupId: 'nope', method: 'per_unit', value: '1', scope: 'queue' })).status, 400);
    assert.equal((await post({ action: 'set_group_cost', groupId: v.groups[0].id, method: 'per_unit', value: '1500', saveRule: true, scope: 'queue' })).status, 200);
    assert.equal((await post({ action: 'set_group_cost', groupId: v.services[0].id, service: true, method: 'per_unit', value: '0', saveRule: true })).status, 200);
    assert.equal((await get({ view: 'queue' })).json.groups.length, 0);
    const bad = await post({ action: 'queue_csv', csv: 'x,y\n1,2', confirm: false }); assert.equal(bad.status, 400);
});

// ---------- option names cache ----------
test('option names: read from Shopify once for products not yet known, cached, and the page still works if Shopify cannot be asked', async () => {
    const store = fakeStore([]);
    let calls = 0;
    const makeGql = async () => async () => { calls += 1; return { nodes: [{ id: 'gid://shopify/Product/111', options: [{ name: 'Hub' }, { name: 'Spokes' }, { name: 'Freehub' }] }] }; };
    const a = await QA.loadOptionNames({ store, makeGql, productIds: [111, 111, null] });
    assert.deepEqual(a[111], ['Hub', 'Spokes', 'Freehub']); assert.equal(calls, 1);
    await QA.loadOptionNames({ store, makeGql, productIds: [111] }); assert.equal(calls, 1);
    const broken = await QA.loadOptionNames({ store: fakeStore([]), makeGql: async () => { throw new Error('no token'); }, productIds: [5] });
    assert.deepEqual(broken, {});
});
test('the SQL file adds the rule column once and nothing else; the page code keeps typing focus and shows the progress line', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_004_cost_choice.sql'), 'utf8').replace(/\r\n/g, '\n');
    assert.match(sql, /alter table public\.books_cost_rules add column if not exists match_choice text;/); assert.ok(!/drop\s/i.test(sql));
    const ui = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'Books.js'), 'utf8');
    assert.ok(!/const Card = \(/.test(ui), 'cards are called as functions so an input never remounts');
    for (const s of ['groups done', 'Download queue as CSV', 'Upload filled CSV', 'hide groups under $50', 'Split by freehub', 'No product cost ($0.00)', 'Prices in this group vary a lot; check before saving', 'Confirm and save', 'Variants inside', 'All report types', 'All vendors']) assert.ok(ui.includes(s), s);
});
