// lib/books/bank/handler.js  the Statements, Review, Bank lines, Spending and Moves parts of /api/books. Returns null when the view or action is not one of these.
const { parseStatement } = require('./index');
const E = require('./engine');
const BR = require('./reports');
const { MOVES, FLAGS, FLAGS_OUT, FLAGS_IN, directionOf } = require('./rules');
const { nyDate } = require('../util');
const AZ = require('../amazon/engine');

const MAX_BYTES = 3 * 1024 * 1024;
const VIEWS = ['statements', 'review', 'bank_lines', 'spending', 'moves', 'rules', 'filed', 'line_history'];
const ACTIONS = ['stm_preview', 'stm_save', 'review_resolve', 'bank_line_set', 'rule_toggle', 'line_edit', 'reapply_rules', 'tax_payment_period'];
const okYear = (y, now) => (/^\d{4}$/.test(String(y || '')) ? String(y) : nyDate(now).slice(0, 4));

async function bankGet({ view, query, bank, amazon, now }) {
    if (!VIEWS.includes(view)) return null;
    const csv = query.csv ? String(query.csv) : null;
    const year = okYear(query.year, now);
    if (view === 'statements') return { status: 200, json: { accounts: await bank.listAccounts(), files: await bank.listFiles() } };
    if (view === 'rules') { const [rules, cats] = await Promise.all([bank.listRules(), bank.getCategories()]); return { status: 200, json: { rules, categories: cats } }; }
    const cats = await bank.getCategories();
    if (view === 'review') {
        const r = E.buildReview(await bank.loadLines({ status: 'review' }));
        if (csv) return { status: 200, csv: BR.reviewCsv(r), filename: 'books-review-queue.csv' };
        return { status: 200, json: { review: { ...r, groups: r.groups.map((g) => ({ ...g, ids: g.ids.slice(0, 50) })) }, categories: cats, flags: FLAGS.filter((f) => f !== 'review'), flagsOut: FLAGS_OUT, flagsIn: FLAGS_IN } };
    }
    if (view === 'line_history') return { status: 200, json: { history: await bank.lineHistory(Number(query.id)) } };
    if (view === 'filed') {
        const all = await bank.loadLines({});
        const f = { q: query.q, account: query.account, month: query.month, category: query.category, flag: query.flag, dir: query.dir, by: query.by };
        const r = E.filterFiled(all, f);
        if (csv) return { status: 200, csv: BR.linesCsv(r.list, cats), filename: 'books-filed-lines.csv' };
        const page = Math.max(0, Number(query.page) || 0), size = 200;
        return { status: 200, json: { totals: r.totals, page, pageSize: size, lines: r.list.slice(page * size, page * size + size).map((l) => ({ id: l.id, date: l.posted_date, account: l.account_last4, description: l.description, amount: l.amount, vendor: l.vendor, category_id: l.category_id, flag: l.flag, status: l.status, note: l.note, taxPaymentId: l.tax_payment_id || null })), categories: cats, flags: FLAGS } };
    }
    const lines = await bank.loadLines({ from: `${year}-01-01`, to: `${year}-12-31` });
    if (view === 'bank_lines') {
        const f = { account: query.account, month: query.month, category: query.category, flag: query.flag, status: query.status, q: query.q, dir: query.dir };
        const list = BR.filterLines(lines, f);
        const tot = BR.directionTotals(list);
        if (csv) return { status: 200, csv: BR.linesCsv(list, cats), filename: `books-bank-lines-${year}.csv` };
        return { status: 200, json: { year, count: list.length, totals: tot, lines: list.slice(0, 1000).map((l) => ({ id: l.id, date: l.posted_date, account: l.account_last4, description: l.description, amount: l.amount, vendor: l.vendor, category_id: l.category_id, flag: l.flag, status: l.status, note: l.note })), truncated: list.length > 1000, categories: cats, flags: FLAGS } };
    }
    if (view === 'spending') {
        // a card or checking line that is an Amazon order (or equipment) is counted from the invoice, not from the statement: never twice
        let linked = new Set(), az = null;
        if (amazon) {
            try {
                linked = await amazon.linkedBankLineIds();
                const [orders, items] = [await amazon.listOrders(), await amazon.loadAllItems()];
                const names = Object.fromEntries(cats.map((c) => [c.id, c.name]));
                az = AZ.buildAmazonSpending(orders, items.map((i) => ({ ...i, category_name: names[i.category_id] || null })), year);
            } catch (e) { linked = new Set(); az = null; }   // the Amazon tables may not exist yet
        }
        const s = BR.buildSpending(lines.filter((l) => !linked.has(l.id)), cats, year);
        if (csv) return { status: 200, csv: BR.spendingCsv(s), filename: `books-spending-by-category-${year}.csv` };
        let payouts = []; try { payouts = await bank.loadPayouts(`${year}-01-01`, `${year}-12-31`); } catch (e) { payouts = []; }
        return { status: 200, json: { spending: s, amazon: az, linkedExcluded: lines.filter((l) => linked.has(l.id)).length, payouts: BR.buildPayoutCompare(lines, payouts, year) } };
    }
    if (view === 'moves') {
        const m = BR.buildMoves(lines);
        if (csv) return { status: 200, csv: BR.movesCsv(m), filename: `books-moves-${year}.csv` };
        return { status: 200, json: { year, totals: m.totals, directionTotals: BR.directionTotals(m.lines), lines: m.lines.map((l) => ({ date: l.posted_date, account: l.account_last4, description: l.description, amount: l.amount, flag: l.flag })) } };
    }
    return null;
}

async function bankPost({ action, body, bank, now }) {
    if (!ACTIONS.includes(action)) return null;
    if (action === 'stm_preview' || action === 'stm_save') {
        const b64 = String(body.dataBase64 || '');
        if (!b64) return { status: 400, json: { ok: false, error: 'No file was sent.' } };
        if (b64.length > MAX_BYTES * 1.4) return { status: 413, json: { ok: false, error: 'That file is too big (over 3 MB). A statement should be much smaller.' } };
        const buf = Buffer.from(b64, 'base64');
        const parsed = await parseStatement(buf, { fileName: String(body.fileName || '').slice(0, 200), account: String(body.account || '') });
        if (!parsed.ok) return { status: 422, json: { ok: false, error: parsed.error } };
        if (action === 'stm_preview') return { status: 200, json: await E.previewStatement({ store: bank, parsed }) };
        const out = await E.saveStatement({ store: bank, parsed, saveAnyway: body.saveAnyway === true, now });
        if (out.ok && !out.alreadyImported) await bank.audit({ action: 'import_statement', target: parsed.fileName, detail: { account: parsed.accountLast4, period: [parsed.periodStart, parsed.periodEnd], new: out.newLines, skipped: out.skippedLines, green: parsed.reconciliation.ok } });
        return { status: out.ok ? 200 : 409, json: out };
    }
    if (action === 'review_resolve') { const out = await E.resolveReview({ store: bank, input: body, now }); return { status: out.ok ? 200 : 400, json: out }; }
    if (action === 'bank_line_set') { const out = await E.setLine({ store: bank, input: body, now }); return { status: out.ok ? 200 : 400, json: out }; }
    if (action === 'line_edit') { const out = await E.editLines({ store: bank, input: body, now }); return { status: out.ok ? 200 : out.needsConfirm ? 409 : 400, json: out }; }
    if (action === 'reapply_rules') { const changed = await E.reapplyRules({ store: bank, now }); await bank.audit({ action: 'reapply_rules', target: 'unfiled lines', detail: { changed } }); return { status: 200, json: { ok: true, changed } }; }
    if (action === 'tax_payment_period') {
        const period = String(body.period || '').trim().slice(0, 20);
        if (!period) return { status: 400, json: { ok: false, error: 'Type the period, for example 2027-Q1.' } };
        await bank.setTaxPaymentPeriod(Number(body.id), period);
        await bank.audit({ action: 'set_tax_payment_period', target: String(body.id), detail: { period } });
        return { status: 200, json: { ok: true } };
    }
    if (action === 'rule_toggle') {
        await bank.setRuleActive(Number(body.id), body.active === true);
        await bank.audit({ action: 'toggle_vendor_rule', target: String(body.id), detail: { active: body.active === true } });
        const changed = await E.reapplyRules({ store: bank, now });
        return { status: 200, json: { ok: true, changed } };
    }
    return null;
}
module.exports = { bankGet, bankPost, VIEWS, ACTIONS, MOVES };
