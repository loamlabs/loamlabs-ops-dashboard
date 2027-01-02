// lib/books/yearend/handler.js  the year-end views of /api/books: Year P&L, For my attorney, Year-end pack, Completeness list. Read only except the typed-in memo inputs.
const Y = require('./index');
const { compute } = require('../filing/handler');
const { toCsv, centsToStr, nyDate } = require('../util');

const VIEWS = ['ye_pnl', 'ye_attorney', 'ye_pack', 'ye_complete'];
const ACTIONS = ['ye_set_home_costs', 'ye_set_invoice_known'];
const okYear = (y, now) => (/^\d{4}$/.test(String(y || '')) ? String(y) : '2026');
const okDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : null);

async function loadRaw({ store, year }) {
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const data = await store.loadRange(from, to);
    const [payouts, bank, cats, settings] = [await store.loadPayouts(from, to), await store.bank.loadLines({ from, to }), await store.bank.getCategories(), await store.getSettings()];
    const amzLines = store.amz ? await store.amz.loadLines({ from, to }) : [];
    let amzOrders = [], amzItems = [], equipment = [];
    if (store.amazon) { try { amzOrders = await store.amazon.listOrders(); amzItems = await store.amazon.loadAllItems(); equipment = await store.amazon.listEquipment(); } catch (e) { amzOrders = []; amzItems = []; equipment = []; } }
    return { orders: data.orders, lines: data.lines, refunds: data.refunds, payouts, bank, cats, amzLines, amzOrders, amzItems, equipment, openingInventory: settings.openingInventory, homeSharePct: settings.homeSharePct };
}
async function lastBankDate(store) { try { const l = await store.bank.loadLines({}); return l.filter((x) => x.account_last4 === '4924').reduce((m, x) => (x.posted_date > m ? x.posted_date : m), ''); } catch (e) { return ''; } }

/** the attorney numbers for any period inside a year */
async function attorney({ store, from, to }) {
    const year = from.slice(0, 4);
    const raw = await loadRaw({ store, year });
    const pnl = Y.buildPnl({ raw, year, from, to });
    const t = pnl.sub.year;
    const bankEnd = await lastBankDate(store);
    const n = Y.notices({ pnl, raw, lastBankDate: bankEnd });
    const catName = Object.fromEntries(raw.cats.map((x) => [x.id, x.name]));
    const lines = raw.bank.filter((l) => l.posted_date >= from && l.posted_date <= to && (l.flag === 'business' || l.flag === 'cost_of_goods')).map((l) => ({ id: l.id, date: l.posted_date, account: l.account_last4, vendor: l.vendor || '', description: String(l.description).slice(0, 50), amount: Math.round(Number(l.amount) * 100), category: catName[l.category_id] || '(no category)', group: l.flag === 'cost_of_goods' ? 'Cost of goods purchases' : 'Business expenses' })).sort((a, b) => a.date.localeCompare(b.date));
    const typed = await store.getSetting('home_share_typed', null);
    const home = Y.homeMemo({ pct: raw.homeSharePct, costs: await store.getSetting(`home_costs_${year}`, null), typed });
    return { from, to, receipts: { shopifySales: t.shopifySales, shopifyShipping: t.shopifyShipping, amazonGross: t.amazonGross, amazonShipping: t.amazonShipping, serviceIncome: t.serviceIncome, total: t.receipts, returns: t.returns, net: t.netReceipts }, cost: { shopify: t.cogsShopify, amazon: t.cogsAmazon, total: t.cogs, estimated: t.cogsEstimated }, fees: { shopify: t.shopifyFees, amazon: t.amazonFees, ads: t.amazonAds }, expenses: pnl.expenseCategories.map((r) => ({ category: r.category, total: Object.entries(r.cells).reduce((a, [k, v]) => a + v, 0) })), expensesOther: t.expensesOther, profit: t.profit, cash: pnl.cash.total, notices: n, lines, home };
}
const attorneyCsv = (a) => toCsv(['section', 'date', 'account_last4', 'vendor', 'description', 'category', 'amount', 'line_id'], [
    ['period', a.from, '', '', a.to, '', '', ''],
    ...[['Shopify sales after discounts', a.receipts.shopifySales], ['Shopify shipping charged', a.receipts.shopifyShipping], ['Amazon gross sales', a.receipts.amazonGross], ['Amazon shipping credits less rebates', a.receipts.amazonShipping], ['Service income', a.receipts.serviceIncome], ['GROSS RECEIPTS', a.receipts.total], ['Returns and refunds', -a.receipts.returns], ['Cost of items sold (Shopify)', -a.cost.shopify], ['Cost of items sold (Amazon, estimated)', -a.cost.amazon], ['  of which estimated', a.cost.estimated], ['Shopify Payments fees', -a.fees.shopify], ['Amazon fees', -a.fees.amazon], ['Amazon advertising', -a.fees.ads], ['Other business expenses', -a.expensesOther], ['NET PROFIT (COGS method)', a.profit]].map(([k, v]) => ['summary', '', '', '', k, '', centsToStr(v), '']),
    ...['in', 'out', 'net', 'payouts', 'amazonPayouts', 'service', 'ownerIn', 'ownerOut'].map((k) => ['cash view', '', '', '', k, '', centsToStr(a.cash[k] || 0), '']),
    ...a.lines.map((l) => [l.group, l.date, l.account, l.vendor, l.description, l.category, centsToStr(l.amount), l.id]),
    ...a.notices.estimated.map((x) => ['estimated', '', '', '', x, '', '', '']), ...a.notices.notLoaded.map((x) => ['not loaded yet', '', '', '', x, '', '', ''])]);

async function completeness({ store, filing, year, now }) {
    const bank = await store.bank.loadLines({ from: `${year}-01-01`, to: `${year}-12-31` });
    const items = [];
    const add = (key, label, ok, detail) => items.push({ key, label, ok, detail });
    const review = bank.filter((l) => l.flag === 'review');
    add('review', 'Review is empty', review.length === 0, review.length ? `${review.length} line(s) still in Review` : 'Empty');
    let fc = null; try { fc = (await compute({ bank: store.bank, store: filing })).result; } catch (e) { fc = null; }
    if (fc) { const n = Object.entries(fc.counts).filter(([, v]) => v.n); add('filing', 'Filing check clear or dismissed', n.length === 0, n.length ? n.map(([k, v]) => `${k}: ${v.n}`).join(', ') + ' still listed' : 'Clear'); } else add('filing', 'Filing check clear or dismissed', false, 'could not be read');
    const files = await store.bank.listFiles();
    const accounts = ['3007', '3576', '4924'], miss = [];
    // months that need no statement (an account not yet in use) and extra months that are wanted (e.g. last December's card statement) come from the database
    const notNeeded = new Set(((await store.getSetting('statements_not_needed', [])) || []).map(String));
    const wanted = ((await store.getSetting('statements_wanted', [])) || []).map(String);
    const covered = (a, m) => files.some((f) => f.account_last4 === a && f.period_start && f.period_end && f.period_start <= m + '-31' && f.period_end >= m + '-01');
    for (const a of accounts) for (const m of Y.monthsOf(year)) { if (notNeeded.has(`${a} ${m}`)) continue; if (!covered(a, m)) miss.push(`${a} ${m}`); }
    for (const w of wanted) { const [a, m] = w.split(' '); if (a && m && !covered(a, m) && !miss.includes(w)) miss.push(w); }
    const bad = files.filter((f) => f.recon_ok === false);
    add('statements', 'Every statement loaded and reconciled', miss.length === 0 && bad.length === 0, miss.length ? `missing: ${miss.join(', ')}` : bad.length ? `${bad.length} file(s) did not reconcile` : 'All loaded');
    add('dec', 'December checking statement loaded', !miss.includes(`4924 ${year}-12`), miss.includes(`4924 ${year}-12`) ? 'Not loaded: December payouts and Amazon payouts have no deposit to match yet' : 'Loaded');
    const st = await store.getSyncState();
    const age = st.lastOkAt ? (now.getTime() - new Date(st.lastOkAt).getTime()) / 36e5 : null;
    add('sync', 'Shopify sync current', age !== null && age < 48, age === null ? 'never synced' : `last good sync ${Math.round(age)} hours ago`);
    let amzDone = false, amzDetail = 'Amazon sales tables not available';
    if (store.amz) { const l = await store.amz.loadLines({ from: `${year}-01-01`, to: `${year}-12-31` }); const months = new Set(l.filter((x) => x.kind !== 'transfer').map((x) => x.txn_date.slice(0, 7))); amzDone = months.size >= 12; amzDetail = `${months.size} of 12 months have Seller Central reports`; }
    add('amzsales', 'Amazon sales loaded', amzDone, amzDetail);
    let known = Number(await store.getSetting('amazon_invoice_files_known', 66)) || 66, loaded = 0, review2 = 0, eq = 0;
    if (store.amazon) { try { const o = await store.amazon.listOrders(); loaded = o.length; const it = await store.amazon.loadAllItems(); review2 = it.filter((i) => i.classification === 'review').length; eq = (await store.amazon.listEquipment()).length; } catch (e) { loaded = 0; } }
    add('invoices', 'Amazon purchase invoices loaded', loaded >= known, `${loaded} loaded of ${known} known files`);
    add('equipment', 'Equipment classified', loaded > 0 && review2 === 0, loaded ? `${eq} equipment item(s); ${review2} invoice item(s) still "review"` : 'Not started (no invoices loaded)');
    const home = await store.getSetting(`home_costs_${year}`, null);
    add('home', 'Home costs entered', !!(home && Object.keys(home).length), home && Object.keys(home).length ? 'Entered' : 'Not entered (memo only)');
    return { year, items, done: items.filter((i) => i.ok).length, total: items.length };
}

async function yearendGet({ view, query, store, filing, now }) {
    if (!VIEWS.includes(view) || !store.bank) return null;
    const csv = query.csv ? String(query.csv) : null;
    if (view === 'ye_complete') return { status: 200, json: await completeness({ store, filing, year: okYear(query.year), now }) };
    if (view === 'ye_attorney') {
        const from = okDate(query.from) || '2026-11-01', to = okDate(query.to) || '2026-12-31';
        if (from > to || from.slice(0, 4) !== to.slice(0, 4)) return { status: 400, json: { error: 'Pick a period inside one calendar year.' } };
        const a = await attorney({ store, from, to });
        if (csv) return { status: 200, csv: attorneyCsv(a), filename: `books-for-my-attorney-${from}-to-${to}.csv` };
        return { status: 200, json: a };
    }
    const year = okYear(query.year);
    const raw = await loadRaw({ store, year });
    const pnl = Y.buildPnl({ raw, year });
    const n = Y.notices({ pnl, raw, lastBankDate: await lastBankDate(store) });
    const home = Y.homeMemo({ pct: raw.homeSharePct, costs: await store.getSetting(`home_costs_${year}`, null), typed: await store.getSetting('home_share_typed', null) });
    if (view === 'ye_pnl') {
        if (csv === 'cash') return { status: 200, csv: toCsv(['month', 'money_in', 'business_money_out', 'net', 'shopify_payouts', 'amazon_payouts', 'service_income', 'other_in', 'cost_of_goods_out', 'expenses_out', 'sales_tax_out', 'owner_in', 'owner_out'], pnl.cash.rows.map((r) => [r.month, centsToStr(r.in), centsToStr(r.out), centsToStr(r.net), centsToStr(r.payouts), centsToStr(r.amazonPayouts), centsToStr(r.service), centsToStr(r.otherIn), centsToStr(r.cogsOut), centsToStr(r.businessOut), centsToStr(r.taxOut), centsToStr(r.ownerIn), centsToStr(r.ownerOut)])), filename: `books-cash-view-${year}.csv` };
        if (csv === 'inventory') return { status: 200, csv: toCsv(['month', 'opening', 'purchases', 'cost_of_items_sold', 'ending', 'flags'], pnl.inventory.rows.map((r) => [r.month, centsToStr(r.opening), centsToStr(r.purchases), centsToStr(r.sold), centsToStr(r.ending), r.flags.join('; ')])), filename: `books-inventory-roll-${year}.csv` };
        if (csv) return { status: 200, csv: Y.pnlCsv(pnl), filename: `books-monthly-pnl-${year}.csv` };
        return { status: 200, json: { year, pnl, notices: n, home } };
    }
    // ye_pack
    const pack = Y.scheduleCPack({ pnl, cats: raw.cats });
    const catName = Object.fromEntries(raw.cats.map((x) => [x.id, x.name]));
    const personal = raw.bank.filter((l) => l.flag === 'personal').map((l) => ({ date: l.posted_date, account: l.account_last4, vendor: l.vendor || '', description: String(l.description).slice(0, 40), amount: Math.round(Number(l.amount) * 100) }));
    const equipment = raw.equipment.map((e) => ({ name: e.name, date: e.purchase_date, cost: Math.round(Number(e.cost_before_tax || 0) * 100), tax: Math.round(Number(e.tax || 0) * 100), total: Math.round(Number(e.total || 0) * 100), paid_by: e.paid_by || '' }));
    const stm = await store.bank.listFiles();
    const receipts = [...raw.amzOrders.map((o) => ['Amazon/manual order', o.order_date, o.order_number, o.file_name || '', o.total]), ...stm.map((f) => ['Statement', f.period_end || '', f.account_last4, f.file_name, ''])];
    if (csv === 'schedulec') return { status: 200, csv: toCsv(['schedule_c_line', 'name', 'amount', 'note'], pack.lines.map((l) => [l.line, l.name, centsToStr(l.amount), l.note]).concat([['Net profit', 'Net profit (pack method)', centsToStr(pack.netProfit), ''], ['', 'Home share memo (not subtracted)', centsToStr(home.share), '']])), filename: `books-schedule-c-${year}.csv` };
    if (csv === 'equipment') return { status: 200, csv: toCsv(['name', 'purchase_date', 'cost_before_tax', 'tax', 'total', 'paid_by'], equipment.map((e) => [e.name, e.date, centsToStr(e.cost), centsToStr(e.tax), centsToStr(e.total), e.paid_by])), filename: `books-equipment-register-${year}.csv` };
    if (csv === 'receipts') return { status: 200, csv: toCsv(['kind', 'date', 'number_or_account', 'file_name', 'total'], receipts), filename: `books-receipt-index-${year}.csv` };
    if (csv === 'personal') return { status: 200, csv: toCsv(['date', 'account_last4', 'vendor', 'description', 'amount'], personal.map((l) => [l.date, l.account, l.vendor, l.description, centsToStr(l.amount)])), filename: `books-personal-lines-${year}.csv` };
    return { status: 200, json: { year, pack, notices: n, home, equipment, receiptsCount: { orders: raw.amzOrders.length, statements: stm.length }, personalCount: personal.length, personalTotal: personal.reduce((a, l) => a + l.amount, 0) } };
}

async function yearendPost({ action, body, store, now }) {
    if (!ACTIONS.includes(action) || !store.bank) return null;
    if (action === 'ye_set_home_costs') {
        const year = okYear(body.year);
        const clean = {}; for (const [k, v] of Object.entries(body.costs || {})) { const label = String(k).trim().slice(0, 40); const n = Number(String(v).replace(/[$,]/g, '')); if (label && Number.isFinite(n) && n >= 0) clean[label] = Math.round(n * 100) / 100; }
        await store.setSetting(`home_costs_${year}`, clean); await store.audit({ action: 'set_home_costs', target: year, detail: { items: Object.keys(clean).length } });
        return { status: 200, json: { ok: true, saved: Object.keys(clean).length } };
    }
    const n = Number(body.value); if (!Number.isFinite(n) || n < 0 || n > 10000) return { status: 400, json: { ok: false, error: 'Type a number.' } };
    await store.setSetting('amazon_invoice_files_known', n); return { status: 200, json: { ok: true } };
}
module.exports = { yearendGet, yearendPost, attorney, completeness, loadRaw, VIEWS, ACTIONS };
