// lib/books/handler.js
// Everything /api/books does, with the store, Shopify reader and clock injected so it can be tested.
//   GET  ?view=status | sales | queue | tax | tests | orders   (&year=2027  &month=2027-03  &csv=...)
//   GET  ?view=cron-sync                                        (the daily Vercel cron; cron secret only)
//   POST { action: 'sync' | 'set_cost' | 'add_tax_payment' | 'delete_tax_payment' | 'save_setting' }
// Login: the dashboard password (x-dashboard-auth) like every other tab; the cron uses CRON_SECRET (x-loam-secret or "Authorization: Bearer").
// Shopify is READ ONLY here. No customer fields are read, stored or logged.
const crypto = require('crypto');
const R = require('./reports');
const { runSync } = require('./sync');
const { applyCost } = require('./costs-apply');
const { nyDate, monthOf, inQuietWindow, toCents, centsToStr } = require('./util');
const RT = require('./report-types');
const QA = require('./queue-actions');
const { bankGet, bankPost } = require('./bank/handler');
const { filingGet, filingPost } = require('./filing/handler');
const INC = require('./income');
const { yearendGet, yearendPost } = require('./yearend/handler');
const { vendorGet } = require('./vendorcheck/handler');
const { amzsGet, amzsPost, overview: amzOverview } = require('./amzsales/handler');
const { amazonGet, amazonPost } = require('./amazon/handler');

const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a ?? '')).digest(); const y = crypto.createHash('sha256').update(String(b ?? '')).digest(); return String(a ?? '') !== '' && String(b ?? '') !== '' && crypto.timingSafeEqual(x, y); };

function who(headers, env) {
    const h = (k) => String(headers[k] || '').trim();
    const bearer = h('authorization').replace(/^Bearer\s+/i, '');
    const given = h('x-dashboard-auth') || h('x-loam-secret');
    if (env.DASHBOARD_PASSWORD && same(given, String(env.DASHBOARD_PASSWORD).trim())) return 'dashboard';
    if (env.CRON_SECRET && (same(given, String(env.CRON_SECRET).trim()) || same(bearer, String(env.CRON_SECRET).trim()))) return 'cron';
    return null;
}

const SETTING_KEYS = { fallback_margin_pct: (v) => { const n = Number(v); return n >= 0 && n < 100 ? n : null; }, home_share_pct: (v) => { const n = Number(v); return n >= 0 && n <= 100 ? n : null; } };

function yearRange(year) { return [`${year}-01-01`, `${year}-12-31`]; }
const validYear = (y) => (/^\d{4}$/.test(String(y)) ? String(y) : null);
const validMonth = (m) => (/^\d{4}-\d{2}$/.test(String(m || '')) ? String(m) : null);

const serial = (months) => Object.fromEntries(Object.entries(months));

/** @param p { method, query, body, headers, env, store, makeGql: async () => gql, now? } -> { status, json } | { status, csv, filename } */
async function handle({ method, query = {}, body = {}, headers = {}, env = {}, store, makeGql, now = new Date() }) {
    const who_ = who(headers, env);
    if (!who_) return { status: 401, json: { error: 'Unauthorized' } };
    try {
        if (method === 'GET') {
            const view = String(query.view || 'status');
            const csv = query.csv ? String(query.csv) : null;
            const year = validYear(query.year) || nyDate(now).slice(0, 4);
            const reply = (json, csvText, name) => (csv && csvText !== undefined ? { status: 200, csv: csvText, filename: name } : { status: 200, json });
            if (view === 'cron-sync') {
                if (who_ !== 'cron') return { status: 403, json: { error: 'Only the scheduled job may use this.' } };
                if (inQuietWindow(now)) return { status: 200, json: { ok: true, skipped: 'quiet window 8:50 to 9:20 am' } };
                return { status: 200, json: await runSync({ store, gql: await makeGql(), now, budgetMs: 40000 }) };
            }
            if (view === 'status') {
                const state = await store.getSyncState();
                const settings = await store.getSettings();
                return { status: 200, json: { state, settings, quiet: inQuietWindow(now), today: nyDate(now) } };
            }
            if (view === 'sales') {
                const [from, to] = yearRange(year);
                const data = await store.loadRange(from, to);
                const months = R.buildMonthly(data);
                const keys = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
                const month = validMonth(query.month);
                const typeKeys = month ? [month] : keys;
                const { rules } = await store.loadReportTypes();
                const typeOf = RT.makeTypeOf(rules);
                const types = R.buildByType(data, typeKeys, typeOf);
                const totals = R.sumMonths(months, keys);
                if (csv === 'income' || csv === 'fees' || csv === 'service') {
                    let am = []; if (store.amz) { try { am = (await amzOverview({ amz: store.amz, year })).monthly.months; } catch (e) { am = []; } }
                    const inc = await INC.incomeOverview({ store, year, shopifyMonths: months, amazonMonths: am });
                    if (csv === 'income') return { status: 200, csv: INC.incomeCsv(inc.summary), filename: `books-income-summary-${year}.csv` };
                    if (csv === 'fees') return { status: 200, csv: INC.feesCsv(inc.fees), filename: `books-shopify-fees-${year}.csv` };
                    return { status: 200, csv: INC.serviceCsv(inc.service), filename: `books-service-income-${year}.csv` };
                }
                if (csv === 'types') return { status: 200, csv: R.typeCsv(types), filename: `books-by-product-type-${month || year}.csv` };
                if (csv === 'lines' || csv === 'orders') {
                    const inMonth = (d) => (month ? monthOf(d) === month : true);
                    const lines = data.lines.filter((l) => inMonth(l.order_date) && monthOf(l.order_date).startsWith(year));
                    const orders = data.orders.filter((o) => inMonth(o.order_date) && !R.isOut(o));
                    return csv === 'lines' ? { status: 200, csv: R.linesCsv(lines.filter((l) => !R.isOut(data.orders.find((o) => String(o.shopify_order_id) === String(l.shopify_order_id)) || l)), data.orders, typeOf), filename: `books-lines-${month || year}.csv` } : { status: 200, csv: R.ordersCsv(orders), filename: `books-orders-${month || year}.csv` };
                }
                const settings = await store.getSettings();
                const out = { year, keys, months: serial(months), totals, types, month, fallbackMarginPct: settings.fallbackMarginPct };
                if (month) {
                    out.monthOrders = data.orders.filter((o) => o.order_date && monthOf(o.order_date) === month && !R.isOut(o)).map((o) => ({ order: o.order_number, date: o.order_date, gross: o.gross_sales, discounts: o.discounts, shipping: o.shipping_charged, tax: o.tax_collected, refunded: o.refunded_amount }));
                }
                if (store.amz && !csv) { try { out.amazon = await amzOverview({ amz: store.amz, year }); } catch (e) { out.amazon = { error: e.message }; } }
                if (!csv) { try { out.income = await INC.incomeOverview({ store, year, shopifyMonths: months, amazonMonths: out.amazon && out.amazon.monthly ? out.amazon.monthly.months : [] }); } catch (e) { out.income = { error: e.message }; } }   // fees and service income: their own lines under the sales   // Amazon seller sales: a second channel
                return reply(out, csv === 'monthly' ? R.monthlyCsv(months, keys) : undefined, `books-sales-and-margin-${year}.csv`);
            }
            if (view === 'queue') {
                const typeOf = RT.makeTypeOf((await store.loadReportTypes()).rules);
                const q = await QA.loadQueue({ store, makeGql, query, typeOf });
                const settings = await store.getSettings();
                if (csv) return { status: 200, csv: QA.queueCsv(q), filename: 'books-no-cost-queue.csv' };
                const { optionNames, queueLines, costLines, split, ...view } = q;
                return { status: 200, json: { ...view, fallbackMarginPct: settings.fallbackMarginPct } };
            }
            if (view === 'tax') {
                const [from, to] = yearRange(year);
                const data = await store.loadRange(from, to);
                const payments = (await store.loadPayments()).filter((p) => String(p.paid_date).startsWith(year));
                const ledger = R.buildTaxLedger({ ...data, payments });
                const quarters = {};
                for (const r of ledger.rows) { const q = R.quarterOf(r.month); const x = quarters[q] || (quarters[q] = { collected: 0, withheld: 0, paid: 0 }); x.collected += r.collected; x.withheld += r.withheld; x.paid += r.paid; }
                return reply({ year, ledger, quarters, payments }, csv ? R.taxCsv(ledger) : undefined, `books-sales-tax-${year}.csv`);
            }
            if (view === 'report_types') {
                const [from, to] = yearRange(year);
                const data = await store.loadRange(from, to);
                const { rules, missing } = await store.loadReportTypes();
                const v = R.buildReportTypeView({ lines: data.lines, rules, resolve: (l) => RT.resolveReportType(l, rules) });
                if (csv === 'rules') return { status: 200, csv: R.reportTypesCsv(v), filename: `books-report-types-${year}.csv` };
                if (csv === 'unmapped') return { status: 200, csv: R.unmappedCsv(v), filename: `books-unmapped-lines-${year}.csv` };
                return { status: 200, json: { year, missingTable: missing, ...v } };
            }
            if (view === 'tests') {
                const orders = await store.loadExcludedOrders();
                return reply({ orders: orders.map((o) => ({ order: o.order_number, date: o.order_date, total: o.total, why: o.excluded_reason, counted: !o.test_order && !o.cancelled })) }, csv ? R.testOrdersCsv(orders) : undefined, 'books-left-out-orders.csv');
            }
            if (store.bank) { const vc = await vendorGet({ view, query: { ...query, csv: csv || undefined }, store }); if (vc) return vc; }
            if (store.bank) { const ye = await yearendGet({ view, query: { ...query, csv: csv || undefined }, store, filing: store.filing, now }); if (ye) return ye; }
            if (store.filing && store.bank) { const fc = await filingGet({ view, query: { ...query, csv }, bank: store.bank, filing: store.filing }); if (fc) return fc; }
            const az0 = store.amazon ? await amazonGet({ view, query, amazon: store.amazon, now }) : null;
            if (az0) return az0;
            if (store.amz) { const az = await amzsGet({ view, query, amz: store.amz, now, shopifyYear: async (y) => { const [f, t] = yearRange(y); const d = await store.loadRange(f, t); const T = R.sumMonths(R.buildMonthly(d), Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`)); let fees = 0, service = 0; try { const inc = await INC.incomeOverview({ store, year: y, shopifyMonths: {}, amazonMonths: [] }); fees = inc.fees.totals.fee; service = inc.service.total; } catch (e) { fees = 0; service = 0; } return { gross: T.gross, discounts: T.discounts, shipping: T.shipping, returns: T.returns, fees, service }; } }); if (az) return az; }
            const bk = store.bank ? await bankGet({ view, query, bank: store.bank, amazon: store.amazon, now }) : null;
            if (bk && view === 'spending' && !csv && bk.json && bk.json.spending) {
                // Expenses that are not bank lines: Amazon's fees (seller reports) and Shopify's processing fees (taken out of each payout). Added once, into the same category row.
                const sp = bk.json.spending;
                const add = (r, tag) => { const ex = sp.expenses.find((x) => x.category === r.category); if (ex) { for (const [k, v] of Object.entries(r.cells)) ex.cells[k] = (ex.cells[k] || 0) + v; ex.total += r.total; } else sp.expenses.push({ ...r, [tag]: true }); for (const [k, v] of Object.entries(r.cells)) sp.expensesTotal.cells[k] = (sp.expensesTotal.cells[k] || 0) + v; sp.expensesTotal.total += r.total; };
                bk.json.amazonFees = []; bk.json.shopifyFees = 0;
                if (store.amz) { try { const o = await amzOverview({ amz: store.amz, year }); for (const r of o.spending.expenses) add(r, 'fromAmazon'); bk.json.amazonFees = o.spending.expenses.map((r) => ({ category: r.category, total: r.total })); } catch (e) { bk.json.amazonFees = []; } }
                try { const inc = await INC.incomeOverview({ store, year, shopifyMonths: {}, amazonMonths: [] }); const row = INC.feeExpenseRow(inc.fees); if (row.total) { add(row, 'fromShopifyFees'); bk.json.shopifyFees = row.total; } } catch (e) { bk.json.shopifyFees = 0; }
            }
            if (bk) return bk;
            return { status: 400, json: { error: 'Unknown view.' } };
        }
        if (method !== 'POST') return { status: 405, json: { error: 'Method not allowed' } };
        if (who_ !== 'dashboard') return { status: 403, json: { error: 'The scheduled job may only run the daily sync.' } };
        const action = String(body.action || '');
        if (action === 'sync') {
            if (inQuietWindow(now)) return { status: 423, json: { ok: false, error: 'The sync does not run between 8:50 and 9:20 am (the Vendor Watcher runs then). Try again after 9:20.' } };
            return { status: 200, json: await runSync({ store, gql: await makeGql(), now, budgetMs: 40000 }) };
        }
        if (action === 'resync_all') {
            // read every 2026-onward order again (fixes how old rows were worked out). Frozen costs stay as they are.
            const st = await store.getSyncState();
            await store.setSyncState({ ...st, initialDone: false, run: null });
            await store.audit({ action: 'resync_all', target: 'orders', detail: {} });
            return { status: 200, json: { ok: true } };
        }
        if (action === 'save_report_type') {
            const c = RT.cleanRule(body);
            if (!c.ok) return { status: 400, json: { ok: false, error: c.error } };
            const id = body.id ? Number(body.id) : null;
            const row = await store.saveReportType(id, c.row);
            await store.audit({ action: id ? 'edit_report_type' : 'add_report_type', target: c.row.match_kind + ':' + c.row.match_value, detail: { report_type: c.row.report_type, id: row && row.id } });
            return { status: 200, json: { ok: true, row } };
        }
        if (action === 'toggle_report_type') {
            await store.setReportTypeActive(Number(body.id), body.active === true);
            await store.audit({ action: 'toggle_report_type', target: String(body.id), detail: { active: body.active === true } });
            return { status: 200, json: { ok: true } };
        }
        if (action === 'set_group_cost' || action === 'queue_csv') {
            const typeOf = RT.makeTypeOf((await store.loadReportTypes()).rules);
            const q = await QA.loadQueue({ store, makeGql, query: { split: (body.split || []).join(',') }, typeOf });
            if (action === 'queue_csv') { const out = body.confirm === true ? await QA.applyCsv({ store, q, csvText: String(body.csv || ''), now }) : QA.previewCsv(q, String(body.csv || '')); return { status: out.ok ? 200 : 400, json: out }; }
            const out = await QA.applyGroup({ store, q, input: body, now });
            return { status: out.ok ? 200 : out.needsSql ? 409 : 400, json: out };
        }
        if (store.amz) { const az = await amzsPost({ action, body, amz: store.amz, makeGql, now }); if (az) return az; }
        if (store.bank) { const ye = await yearendPost({ action, body, store, now }); if (ye) return ye; }
        if (store.filing && store.bank) { const fc = await filingPost({ action, body, bank: store.bank, filing: store.filing, now }); if (fc) return fc; }
        if (store.amazon) { const az = await amazonPost({ action, body, amazon: store.amazon, now }); if (az) return az; }
        if (store.bank) { const bk = await bankPost({ action, body, bank: store.bank, now }); if (bk) return bk; }
        if (action === 'set_cost') {
            const out = await applyCost({ store, input: body, now });
            return { status: out.ok ? 200 : 400, json: out };
        }
        if (action === 'add_tax_payment') {
            const amount = toCents(body.amount);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.paidDate || ''))) return { status: 400, json: { ok: false, error: 'Type the date the payment was made.' } };
            if (amount <= 0) return { status: 400, json: { ok: false, error: 'Type the amount paid.' } };
            const period = String(body.period || '').trim().slice(0, 20);
            if (!period) return { status: 400, json: { ok: false, error: 'Type the period it covers, for example 2027-Q1.' } };
            const row = await store.addTaxPayment({ paid_date: body.paidDate, period, jurisdiction: 'New York', amount: centsToStr(amount), note: String(body.note || '').slice(0, 200) || null });
            await store.audit({ action: 'add_tax_payment', target: period, detail: { amount: centsToStr(amount), paidDate: body.paidDate } });
            return { status: 200, json: { ok: true, payment: row } };
        }
        if (action === 'delete_tax_payment') {
            await store.deleteTaxPayment(Number(body.id));
            await store.audit({ action: 'delete_tax_payment', target: String(body.id), detail: {} });
            return { status: 200, json: { ok: true } };
        }
        if (action === 'save_setting') {
            const key = String(body.key || '');
            const check = SETTING_KEYS[key];
            if (!check) return { status: 400, json: { ok: false, error: 'That setting cannot be changed here.' } };
            const v = check(body.value);
            if (v === null) return { status: 400, json: { ok: false, error: 'That number does not look right.' } };
            await store.setSetting(key, v);
            await store.audit({ action: 'save_setting', target: key, detail: { value: v } });
            return { status: 200, json: { ok: true } };
        }
        return { status: 400, json: { error: 'Unknown action.' } };
    } catch (e) {
        const code = e && e.code;
        return { status: code === 'NO_TABLES' || code === 'NEEDS_SQL' ? 409 : 500, json: { error: String((e && e.message) || e).slice(0, 240) } };
    }
}

module.exports = { handle, who };
