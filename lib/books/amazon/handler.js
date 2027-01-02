// lib/books/amazon/handler.js  the Amazon, Equipment and Paid outside parts of /api/books. Returns null when the view or action is not one of these.
const { parseInvoice } = require('./index');
const AZ = require('./engine');
const { toCsv, centsToStr, nyDate } = require('../util');

const MAX_BYTES = 3 * 1024 * 1024;
const VIEWS = ['amazon_orders', 'amazon_matches', 'equipment', 'paid_outside'];
const ACTIONS = ['amz_preview', 'amz_save', 'amz_manual', 'amz_classify', 'amz_order_edit', 'amz_link_bank', 'equipment_edit'];
const cents = (x) => Math.round(Number(x) * 100);
const okYear = (y, now) => (/^\d{4}$/.test(String(y || '')) ? String(y) : nyDate(now).slice(0, 4));
const PAID_LABEL = { card_3007: 'Card 3007', card_3576: 'Old card 3576', checking: 'Checking 4924', family_card: "Family card (wife's)", other: 'Other' };

async function amazonGet({ view, query, amazon, now }) {
    if (!VIEWS.includes(view)) return null;
    const csv = query.csv ? String(query.csv) : null;
    const year = okYear(query.year, now);
    if (view === 'amazon_matches') return { status: 200, json: { matches: await AZ.suggestBankMatches({ store: amazon, orderId: query.orderId }) } };
    const [orders, cats] = [await amazon.listOrders(), await amazon.getCategories()];
    if (view === 'amazon_orders') {
        const yr = query.year ? year : null;
        const list = orders.filter((o) => !yr || String(o.order_date).startsWith(yr));
        const items = list.length ? await amazon.loadItems(list.map((o) => o.id)) : [];
        const outOrders = list.map((o) => ({ ...o, items: items.filter((i) => i.order_id === o.id) }));
        const counts = { review: 0, equipment: 0, business_expense: 0, cost_of_goods: 0, personal: 0 };
        for (const i of items) counts[i.classification] = (counts[i.classification] || 0) + 1;
        return { status: 200, json: { year: yr, orders: outOrders, categories: cats, counts, totals: { orders: list.length, items: items.length, totalCents: list.reduce((s, o) => s + cents(o.total), 0) } } };
    }
    if (view === 'equipment') {
        const eq = AZ.buildEquipment(await amazon.listEquipment(), orders, query.all ? null : year);
        if (csv) return { status: 200, csv: toCsv(['purchase_date', 'name', 'source', 'cost_before_tax', 'tax', 'total', 'paid_by', 'business_use_percent', 'treatment', 'placed_in_service', 'notes'], eq.list.map((e) => [e.purchase_date, e.name, e.source, e.cost_before_tax, e.tax, e.total, PAID_LABEL[e.paid_by] || e.paid_by || '', e.business_use_pct, e.treatment, e.placed_in_service || '', e.notes || ''])), filename: `books-equipment-${query.all ? 'all' : year}.csv` };
        return { status: 200, json: { year: query.all ? null : year, equipment: eq.list, totals: eq.totals, byMonth: eq.byMonth, paidLabels: PAID_LABEL } };
    }
    if (view === 'paid_outside') {
        const items = await amazon.loadAllItems();
        const r = AZ.buildPaidOutside(orders, items, year);
        if (csv) return { status: 200, csv: toCsv(['order', 'date', 'paid_by', 'business_part_of_order', 'items'], r.lines.map((l) => [l.order, l.date, PAID_LABEL[l.paid_by] || l.paid_by, centsToStr(l.businessCents), l.items])), filename: `books-paid-outside-${year}.csv` };
        return { status: 200, json: { year, ...r, paidLabels: PAID_LABEL } };
    }
    return null;
}

async function amazonPost({ action, body, amazon, now }) {
    if (!ACTIONS.includes(action)) return null;
    if (action === 'amz_preview' || action === 'amz_save') {
        const b64 = String(body.dataBase64 || '');
        if (!b64) return { status: 400, json: { ok: false, error: 'No file was sent.' } };
        if (b64.length > MAX_BYTES * 1.4) return { status: 413, json: { ok: false, error: 'That file is too big (over 3 MB).' } };
        const parsed = await parseInvoice(Buffer.from(b64, 'base64'), { fileName: String(body.fileName || '').slice(0, 200) });
        if (!parsed.ok) return { status: 422, json: { ok: false, error: parsed.error } };
        if (action === 'amz_preview') return { status: 200, json: await AZ.previewOrder({ store: amazon, parsed }) };
        if (!parsed.recon.ok && body.saveAnyway !== true) return { status: 409, json: { ok: false, red: true, error: 'The invoice does not add up (' + parsed.recon.note + '). Nothing was saved. Choose "save anyway" only if you know why.' } };
        const out = await AZ.saveOrder({ store: amazon, parsed, accountLabel: body.accountLabel, paidBy: body.paidBy, defaultClass: body.defaultClass || null, now });
        return { status: out.ok ? 200 : 400, json: out };
    }
    if (action === 'amz_manual') { const out = await AZ.saveManual({ store: amazon, input: body, now }); return { status: out.ok ? 200 : 400, json: out }; }
    if (action === 'amz_classify') { const out = await AZ.classifyItems({ store: amazon, input: body, now }); return { status: out.ok ? 200 : 400, json: out }; }
    if (action === 'amz_order_edit') { const out = await AZ.editOrder({ store: amazon, input: body, now }); return { status: out.ok ? 200 : 400, json: out }; }
    if (action === 'amz_link_bank') { const out = await AZ.linkBank({ store: amazon, input: body }); return { status: out.ok ? 200 : 400, json: out }; }
    if (action === 'equipment_edit') { const out = await AZ.editEquipment({ store: amazon, input: body }); return { status: out.ok ? 200 : 400, json: out }; }
    return null;
}
module.exports = { amazonGet, amazonPost, VIEWS, ACTIONS };
