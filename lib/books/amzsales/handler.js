// lib/books/amzsales/handler.js  the "Amazon sales" part of /api/books (Jerry's own Amazon seller sales). Returns null when the view or action is not one of these.
const crypto = require('crypto');
const { parseSellerCsv } = require('./parse');
const E = require('./engine');
const { toCsv, centsToStr, nyDate } = require('../util');

const MAX_BYTES = 3 * 1024 * 1024;
const VIEWS = ['amzs_overview', 'amzs_lines'];
const ACTIONS = ['amzs_preview', 'amzs_save', 'amzs_match_skus', 'amzs_sku_cost', 'amzs_set_margin'];
const okYear = (y, now) => (/^\d{4}$/.test(String(y || '')) ? String(y) : nyDate(now).slice(0, 4));

/** the numbers the Amazon sales page and the year-end lines need, for one year */
async function overview({ amz, year, shopifyYear }) {
    const [lines, deposits, files, lastBank] = [await amz.loadLines({ from: `${year}-01-01`, to: `${year}-12-31` }), await amz.bankDeposits(`${year}-01-01`, `${year}-12-31`), await amz.listFiles(), await amz.lastCheckingDate()];
    const flagged = deposits.filter((d) => d.flag === 'amazon_payout');
    const monthly = E.buildMonthly({ lines, bankDeposits: flagged, year });
    const recon = E.reconcile({ lines, deposits, year, lastBankDate: lastBank });
    let sch = null; if (shopifyYear) { const sy = await shopifyYear(year); sch = E.scheduleC({ shopify: sy, amazon: monthly.totals, service: sy.service || 0, shopifyFees: sy.fees || 0 }); }
    return { year, margin: { pct: await amz.amzMargin(), own: (await amz.getSetting('amz_fallback_margin_pct', null)) !== null }, files, monthly, recon, skus: E.skuQueue(lines), scheduleC: sch, spending: E.amazonSpendingRows(monthly, year), lastCheckingDate: lastBank };
}

async function amzsGet({ view, query, amz, now, shopifyYear }) {
    if (!VIEWS.includes(view)) return null;
    const csv = query.csv ? String(query.csv) : null;
    const year = okYear(query.year, now);
    if (view === 'amzs_lines') {
        const lines = (await amz.loadLines({ from: `${year}-01-01`, to: `${year}-12-31` })).filter((l) => !query.kind || l.kind === query.kind);
        if (csv) return { status: 200, csv: toCsv(['date', 'type', 'kind', 'order', 'sku', 'title', 'quantity', 'product_sales', 'shipping_credits', 'promo_rebates', 'selling_fees', 'fba_fees', 'other_fees', 'tax_collected_by_amazon', 'total', 'unit_cost', 'cost_source'], lines.map((l) => [l.txn_date, l.txn_type, l.kind, l.order_number, l.sku, l.title, l.quantity, l.product_sales, l.shipping_credits, l.promo_rebates, l.selling_fees, l.fba_fees, l.other_fees, centsToStr(['product_sales_tax', 'shipping_credits_tax', 'gift_wrap_tax', 'regulatory_fee_tax', 'promo_rebates_tax'].reduce((s, f) => s + Math.round(Number(l[f] || 0) * 100), 0)), l.total, l.unit_cost_at_sale || '', l.cost_source])), filename: `books-amazon-sales-lines-${year}.csv` };
        return { status: 200, json: { lines: lines.slice(0, 500), count: lines.length } };
    }
    const o = await overview({ amz, year, shopifyYear });
    if (csv === 'monthly') return { status: 200, csv: toCsv(['month', 'source', 'units', 'gross_sales', 'shipping_credits', 'promo_rebates', 'refunds', 'net_sales', 'selling_fees', 'fba_fees', 'service_fees', 'other_fees', 'advertising', 'tax_collected_by_amazon_not_income', 'adjustments', 'net_activity', 'cost_of_goods', 'estimated_cost_lines', 'gross_profit', 'deposits_estimate'], o.monthly.months.map((r) => [r.month, r.source, r.units, centsToStr(r.gross), centsToStr(r.shipping), centsToStr(r.rebates), centsToStr(r.refunds), centsToStr(r.netSales), centsToStr(r.sellingFees), centsToStr(r.fbaFees), centsToStr(r.serviceFees), centsToStr(r.otherFees), centsToStr(r.advertising), centsToStr(r.tax), centsToStr(r.adjustments), centsToStr(r.activity), centsToStr(r.cogs), r.estLines, centsToStr(r.profit), centsToStr(r.depositsEstimate)])), filename: `books-amazon-sales-${year}.csv` };
    if (csv === 'recon') return { status: 200, csv: toCsv(['what', 'date', 'deposit_date', 'amount', 'note'], [...o.recon.matched.map((m) => ['matched', m.payoutDate, m.depositDate, centsToStr(m.cents), '']), ...o.recon.unmatchedPayouts.map((p) => ['report payout with no deposit', p.date, '', centsToStr(p.cents), p.note]), ...o.recon.unmatchedDeposits.map((d) => ['deposit with no report payout', '', d.date, centsToStr(d.cents), d.description])]), filename: `books-amazon-reconciliation-${year}.csv` };
    if (csv === 'skus') return { status: 200, csv: toCsv(['sku', 'title', 'lines', 'units', 'sales', 'estimated_cost', 'why', 'unit_cost', 'percent_of_price'], o.skus.map((s) => [s.sku || '', s.title, s.lines, s.units, centsToStr(s.sales), centsToStr(s.estimatedCost), s.reason, '', ''])), filename: `books-amazon-skus-${year}.csv` };
    return { status: 200, json: o };
}

async function amzsPost({ action, body, amz, makeGql, now }) {
    if (!ACTIONS.includes(action)) return null;
    if (action === 'amzs_preview' || action === 'amzs_save') {
        const b64 = String(body.dataBase64 || '');
        if (!b64) return { status: 400, json: { ok: false, error: 'No file was sent.' } };
        if (b64.length > MAX_BYTES * 1.4) return { status: 413, json: { ok: false, error: 'That file is too big (over 3 MB). In Seller Central download one month at a time.' } };
        const buf = Buffer.from(b64, 'base64');
        if (buf.slice(0, 5).toString('latin1') === '%PDF-') return { status: 422, json: { ok: false, error: 'This is a PDF. Download the report as CSV (Reports > Payments > Date Range Reports > Transaction view > Download CSV).' } };
        const parsed = parseSellerCsv(buf.toString('utf8'), { fileName: String(body.fileName || '').slice(0, 200) });
        if (!parsed.ok) return { status: 422, json: { ok: false, error: parsed.error } };
        const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
        if (action === 'amzs_preview') return { status: 200, json: await E.previewFile({ store: amz, parsed, fileHash }) };
        const out = await E.saveFile({ store: amz, parsed, fileHash, saveAnyway: body.saveAnyway === true, now });
        if (out.ok && !out.alreadyImported) {
            // costs: use what is already known about the SKUs, then try Shopify (read only) for the new ones; a failure here never stops the save
            let looked = 0;
            try { if (makeGql) { const m = await E.matchSkus({ store: amz, gql: await makeGql() }); looked = m.looked; } } catch (e) { looked = 0; }
            const skuMap = (await amz.getSetting('amz_sku_map', {})) || {};
            out.costs = await E.recost({ store: amz, skuMap, rules: await amz.getRules(), fallbackMarginPct: await amz.amzMargin(), now });
            out.skusLooked = looked;
        }
        return { status: out.ok ? 200 : 409, json: out };
    }
    if (action === 'amzs_match_skus') {
        if (!makeGql) return { status: 400, json: { ok: false, error: 'Shopify is not reachable from here.' } };
        const m = await E.matchSkus({ store: amz, gql: await makeGql() });
        const skuMap = m.map;
        const r = await E.recost({ store: amz, skuMap, rules: await amz.getRules(), fallbackMarginPct: await amz.amzMargin(), now });
        return { status: 200, json: { ok: true, looked: m.looked, remaining: m.remaining, recosted: r.changed } };
    }
    if (action === 'amzs_set_margin') {
        const n = Number(String(body.value || '').replace('%', ''));
        if (!Number.isFinite(n) || n < 0 || n >= 100) return { status: 400, json: { ok: false, error: 'Type a margin from 0 to 99, for example 30.' } };
        await amz.setSetting('amz_fallback_margin_pct', n); await amz.audit({ action: 'set_amazon_margin', target: 'amz_fallback_margin_pct', detail: { value: n } });
        const skuMap = (await amz.getSetting('amz_sku_map', {})) || {};
        const r = await E.recost({ store: amz, skuMap, rules: await amz.getRules(), fallbackMarginPct: n, now });
        return { status: 200, json: { ok: true, pct: n, recosted: r.changed } };
    }
    if (action === 'amzs_sku_cost') { const out = await E.setSkuCost({ store: amz, input: body, now }); return { status: out.ok ? 200 : 400, json: out }; }
    return null;
}
module.exports = { amzsGet, amzsPost, overview, VIEWS, ACTIONS };
