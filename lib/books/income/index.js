// lib/books/income/index.js
// 1) Shopify Payments processing fees as an expense (category "Commissions and fees"), by PAYOUT month.
// 2) Service income (bank lines flagged service_income): money in that is income but is not a Shopify or Amazon sale.
// 3) The income summary by month: Shopify net sales, Amazon gross sales, service income, total gross receipts.
// Integer cents everywhere. Months are New York months. Read only.
const { monthOf, toCsv, centsToStr } = require('../util');

const COMMISSIONS = 'Commissions and fees (Shopify and card processing)';
const cents = (v) => (v === null || v === undefined || v === '' ? 0 : Math.round(Number(v) * 100));
const has = (v) => v !== null && v !== undefined && v !== '';
const monthsOf = (year) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
const FEE_FIELDS = ['charges_fee', 'refunds_fee', 'adjustments_fee', 'advance_fee', 'reserved_fee', 'retried_fee'];
const GROSS_FIELDS = ['charges_gross', 'refunds_gross', 'adjustments_gross', 'advance_gross', 'reserved_gross', 'retried_gross'];

/** one payout -> { net, fee, gross|null, detail } . The fee is the sum of the fee of each kind when the detail is stored, else the fee total the sync always stored. */
function payoutParts(p) {
    const detail = has(p.charges_gross) || has(p.charges_fee);
    const net = cents(p.amount);
    if (!detail) return { net, fee: cents(p.fees), gross: null, detail: false, other: null };
    const fee = FEE_FIELDS.reduce((s, f) => s + cents(p[f]), 0);
    const gross = GROSS_FIELDS.reduce((s, f) => s + cents(p[f]), 0);
    return { net, fee, gross, detail: true, other: { refunds: cents(p.refunds_gross), adjustments: cents(p.adjustments_gross), advance: cents(p.advance_gross), reserved: cents(p.reserved_gross), retried: cents(p.retried_gross), adjustmentsFee: cents(p.adjustments_fee) } };
}

/**
 * @param p { payouts (books_payouts rows), bankPayouts (bank lines flagged payout, money in), year }
 * The fee expense follows the PAYOUT date (not the order date). Deposits in checking stay moves; the fee is its own expense.
 */
function buildFees({ payouts, bankPayouts = [], year }) {
    const keys = monthsOf(year);
    const by = Object.fromEntries(keys.map((k) => [k, { month: k, payouts: 0, net: 0, fee: 0, gross: 0, detailPayouts: 0, refundsGross: 0, adjustmentsGross: 0, advanceGross: 0, reservedGross: 0, retriedGross: 0, deposits: 0, depositLines: 0 }]));
    const offList = [];
    for (const p of payouts) {
        const k = monthOf(p.payout_date); if (!by[k]) continue;
        const x = payoutParts(p), r = by[k];
        r.payouts += 1; r.net += x.net; r.fee += x.fee;
        if (x.detail) {
            r.detailPayouts += 1; r.gross += x.gross; r.refundsGross += x.other.refunds; r.adjustmentsGross += x.other.adjustments; r.advanceGross += x.other.advance; r.reservedGross += x.other.reserved; r.retriedGross += x.other.retried;
            if (x.other.adjustments || x.other.advance || x.other.reserved || x.other.retried) offList.push({ date: p.payout_date, refunds: x.other.refunds, adjustments: x.other.adjustments, adjustmentsFee: x.other.adjustmentsFee, advance: x.other.advance, reserved: x.other.reserved, retried: x.other.retried });
        }
    }
    for (const l of bankPayouts) { const k = monthOf(l.posted_date); if (!by[k] || !(Number(l.amount) > 0)) continue; by[k].deposits += cents(l.amount); by[k].depositLines += 1; }
    const rows = keys.map((k) => {
        const r = by[k];
        const grossOk = r.detailPayouts === r.payouts && r.payouts > 0;
        const diffGrossNet = grossOk ? r.gross - r.fee - r.net : null;            // payout gross minus fees must equal the net payout
        const diffNetDeposit = r.payouts || r.depositLines ? r.net - r.deposits : null;   // net payout must equal what reached checking
        let status = 'empty';
        if (r.payouts || r.depositLines) {
            const bad = [];
            if (diffGrossNet !== null && Math.abs(diffGrossNet) > 1) bad.push('gross minus fees is not the net payout');
            if (Math.abs(diffNetDeposit) > 1) bad.push('net payout is not the deposits in checking (a payout issued near the month end can land in the next month)');
            status = bad.length ? bad.join('; ') : 'adds up';
        }
        return { ...r, diffGrossNet, diffNetDeposit, status, hasDetail: grossOk };
    });
    const tot = rows.reduce((s, r) => { for (const f of ['payouts', 'net', 'fee', 'gross', 'deposits', 'refundsGross', 'adjustmentsGross', 'advanceGross', 'reservedGross', 'retriedGross']) s[f] = (s[f] || 0) + r[f]; return s; }, {});
    tot.detailMonths = rows.filter((r) => r.hasDetail).length;
    tot.diffNetDeposit = tot.net - tot.deposits;
    return { months: rows, totals: tot, otherDeductions: offList };
}
const feeExpenseRow = (fees) => { const cells = {}; let total = 0; for (const r of fees.months) if (r.fee) { cells[r.month] = r.fee; total += r.fee; } return { category: COMMISSIONS, cells, total }; };

/** bank lines flagged service_income -> per month and a list. Money out on such a line (a refund of a service) reduces it. */
function buildServiceIncome({ lines, year }) {
    const keys = monthsOf(year);
    const months = Object.fromEntries(keys.map((k) => [k, 0]));
    const list = [];
    for (const l of lines) {
        if (l.flag !== 'service_income') continue;
        const k = monthOf(l.posted_date); if (!(k in months)) continue;
        const c = cents(l.amount); months[k] += c;
        list.push({ id: l.id, date: l.posted_date, account: l.account_last4, payer: l.vendor || '', description: String(l.description || '').slice(0, 60), cents: c });
    }
    return { months, total: Object.values(months).reduce((a, b) => a + b, 0), lines: list.sort((a, b) => a.date.localeCompare(b.date)) };
}

/** income summary by month. shopifyMonths: reports.buildMonthly result (net = gross - discounts - returns). amazonMonths: amzsales buildMonthly().months (only months with reports count). */
function buildIncomeSummary({ year, shopifyMonths = {}, amazonMonths = [], service, fees }) {
    const keys = monthsOf(year);
    const az = Object.fromEntries(amazonMonths.filter((m) => m.source === 'reports').map((m) => [m.month, m]));
    const rows = keys.map((k) => {
        const s = shopifyMonths[k] || {}, a = az[k] || {};
        const shopifyNet = s.net || 0, amazonGross = a.gross || 0, svc = service ? service.months[k] || 0 : 0;
        return { month: k, shopifyNet, amazonGross, service: svc, total: shopifyNet + amazonGross + svc, shopifyReturns: s.returns || 0, amazonRefunds: a.refunds || 0, shopifyFees: fees ? (fees.months.find((m) => m.month === k) || {}).fee || 0 : 0, amazonFees: (a.feesTotal || 0) + (a.advertising || 0) };
    });
    const total = rows.reduce((t, r) => { for (const f of ['shopifyNet', 'amazonGross', 'service', 'total', 'shopifyReturns', 'amazonRefunds', 'shopifyFees', 'amazonFees']) t[f] = (t[f] || 0) + r[f]; return t; }, {});
    return { rows, total };
}
const incomeCsv = (s) => toCsv(['month', 'shopify_net_sales', 'amazon_gross_sales', 'service_income', 'total_gross_receipts', 'shopify_returns', 'amazon_refunds', 'shopify_fees', 'amazon_fees_and_ads'], [...s.rows, { month: 'year', ...s.total }].map((r) => [r.month, centsToStr(r.shopifyNet), centsToStr(r.amazonGross), centsToStr(r.service), centsToStr(r.total), centsToStr(r.shopifyReturns), centsToStr(r.amazonRefunds), centsToStr(r.shopifyFees), centsToStr(r.amazonFees)]));
const feesCsv = (f) => toCsv(['month', 'payouts', 'gross_of_payouts', 'fees', 'net_payout', 'deposits_in_checking', 'gross_minus_fees_minus_net', 'net_minus_deposits', 'status'], f.months.filter((r) => r.status !== 'empty').map((r) => [r.month, r.payouts, r.hasDetail ? centsToStr(r.gross) : '', centsToStr(r.fee), centsToStr(r.net), centsToStr(r.deposits), r.diffGrossNet === null ? '' : centsToStr(r.diffGrossNet), centsToStr(r.diffNetDeposit), r.status]));
const serviceCsv = (s) => toCsv(['date', 'account_last4', 'payer', 'description', 'amount'], s.lines.map((l) => [l.date, l.account, l.payer, l.description, centsToStr(l.cents)]));

/** everything the Sales page and year-end lines need for one year */
async function incomeOverview({ store, year, shopifyMonths, amazonMonths = [] }) {
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const payouts = await store.loadPayouts(from, to);
    const bank = store.bank ? await store.bank.loadLines({ from, to }) : [];
    const fees = buildFees({ payouts, bankPayouts: bank.filter((l) => l.flag === 'payout'), year });
    const service = buildServiceIncome({ lines: bank, year });
    const summary = buildIncomeSummary({ year, shopifyMonths, amazonMonths, service, fees });
    return { year, fees, service, summary };
}
module.exports = { buildFees, payoutParts, feeExpenseRow, buildServiceIncome, buildIncomeSummary, incomeOverview, incomeCsv, feesCsv, serviceCsv, COMMISSIONS };
