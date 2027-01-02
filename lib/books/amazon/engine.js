// lib/books/amazon/engine.js
// Amazon (and other) invoices, the equipment register and "paid outside the business". Everything goes through an injected store so it can be tested.
//   save: an order is kept once (order number is the key); nothing is saved until Jerry presses Save; every item starts as "review" unless the upload says otherwise
//   classify: business expense (with a Schedule C category), cost of goods, equipment, personal, review. Equipment items make a row in the equipment register.
//             Personal items are kept (so the order total still adds up) but never appear in a business report.
//   double counting: a card or checking line that IS this order can be linked to it; a linked bank line is left out of the bank-based spending, the invoice is counted instead
const { centsToStr, monthOf, toCents } = require('../util');

const CLASSES = ['review', 'business_expense', 'cost_of_goods', 'equipment', 'personal'];
const PAID_BY = ['card_3007', 'card_3576', 'checking', 'family_card', 'other'];
const PAID_OUTSIDE = ['family_card', 'other'];   // paid personally for the business
const ACCOUNT_LABELS = ['jerry', 'family'];
const TREATMENTS = ['accountant_decides', 'expense', 'depreciate'];
const cents = (x) => Math.round(Number(x) * 100);

/** the paid-by label a card's last 4 digits points to (a guess shown as the default; Jerry picks) */
const paidByFromCard = (last4) => (last4 === '3007' ? 'card_3007' : last4 === '3576' ? 'card_3576' : last4 ? 'family_card' : 'other');

async function previewOrder({ store, parsed }) {
    const dupNumber = await store.orderByNumber(parsed.orderNumber);
    const dupFile = parsed.fileHash ? await store.orderByHash(parsed.fileHash) : null;
    return {
        ok: true, kind: parsed.kind, orderNumber: parsed.orderNumber, orderDate: parsed.orderDate, cardLast4: parsed.cardLast4, suggestedPaidBy: paidByFromCard(parsed.cardLast4),
        items: parsed.items.map((i) => ({ title: i.title, quantity: i.quantity, unitCents: i.unitCents ?? i.cents, cents: i.cents, suggested: i.suggested, suggestedWhy: i.suggestedWhy })),
        itemsCents: parsed.itemsCents, shippingCents: parsed.shippingCents, discountCents: parsed.discountCents, taxCents: parsed.taxCents, taxSource: parsed.taxSource, totalCents: parsed.totalCents, totalSource: parsed.totalSource,
        status: parsed.status, refundCents: parsed.refundCents, checks: parsed.checks, recon: parsed.recon, alreadySaved: !!(dupNumber || dupFile), fileName: parsed.fileName,
    };
}

/** money for one item of an order: its line, plus its share of shipping and discounts; the tax share is by price */
function itemShares(order, items) {
    const sum = items.reduce((s, i) => s + cents(i.line_total), 0) || 1;
    const adj = cents(order.shipping) + cents(order.discounts);   // discounts are stored as a negative number
    return items.map((i) => { const lt = cents(i.line_total); return { cost: lt + Math.round((adj * lt) / sum), tax: Math.round((cents(order.tax) * lt) / sum) }; });
}

async function makeEquipment({ store, order, item, share }) {
    return store.insertEquipment({
        name: String(item.title).slice(0, 160), order_id: order.id, item_id: item.id, source: order.source === 'berd' ? 'Berd order #' + order.order_number : (order.source === 'manual' ? 'Order ' : 'Amazon order ') + order.order_number,
        purchase_date: order.order_date, cost_before_tax: centsToStr(share.cost), tax: centsToStr(share.tax), total: centsToStr(share.cost + share.tax), paid_by: order.paid_by, business_use_pct: 100, treatment: 'accountant_decides',
        placed_in_service: null, notes: null, bank_line_id: order.bank_line_id || null,
    });
}

/**
 * @param p { store, parsed, accountLabel, paidBy, defaultClass?, now }
 * defaultClass: classify every item this way on save (for example 'equipment' for a batch of tool orders); otherwise every item starts as "review".
 */
async function saveOrder({ store, parsed, accountLabel, paidBy, defaultClass = null, cardLast4 = undefined, now = new Date() }) {
    if (!ACCOUNT_LABELS.includes(accountLabel)) return { ok: false, error: 'Choose whose Amazon account this is (yours or the family account).' };
    if (!PAID_BY.includes(paidBy)) return { ok: false, error: 'Choose how it was paid.' };
    if (defaultClass && !CLASSES.includes(defaultClass)) return { ok: false, error: 'That classification does not exist.' };
    if (await store.orderByNumber(parsed.orderNumber) || (parsed.fileHash && await store.orderByHash(parsed.fileHash))) return { ok: true, skipped: true, message: 'This order was saved before. Nothing was added.' };
    const order = await store.insertOrder({
        order_number: parsed.orderNumber, source: parsed.kind === 'berd' ? 'berd' : parsed.kind === 'manual' ? 'manual' : 'amazon', order_date: parsed.orderDate, account_label: accountLabel, paid_by: paidBy,
        card_last4: cardLast4 !== undefined ? cardLast4 : parsed.cardLast4 || null, items_subtotal: centsToStr(parsed.itemsCents), shipping: centsToStr(parsed.shippingCents), discounts: centsToStr(parsed.discountCents), tax: centsToStr(parsed.taxCents), tax_source: parsed.taxSource,
        total: centsToStr(parsed.totalCents), total_source: parsed.totalSource, status: parsed.status || 'ok', refund_total: centsToStr(parsed.refundCents || 0), recon_ok: !!parsed.recon.ok, recon_note: parsed.recon.ok ? null : String(parsed.recon.note).slice(0, 300),
        note: parsed.note || null, file_name: parsed.fileName ? String(parsed.fileName).slice(0, 200) : null, file_hash: parsed.fileHash || null,
    });
    const rows = parsed.items.map((i) => ({ order_id: order.id, title: String(i.title).slice(0, 300), quantity: i.quantity || 1, unit_price: centsToStr(i.unitCents ?? i.cents), line_total: centsToStr(i.cents), classification: defaultClass || 'review', category_id: null, equipment_id: null, suggested: i.suggested || null, note: null }));
    const items = await store.insertItems(rows);
    let equipment = 0;
    if (defaultClass === 'equipment') {
        const fullOrder = { ...order, id: order.id, source: order.source, order_number: parsed.orderNumber, order_date: parsed.orderDate, paid_by: paidBy, tax: centsToStr(parsed.taxCents), shipping: centsToStr(parsed.shippingCents), discounts: centsToStr(parsed.discountCents) };
        const shares = itemShares(fullOrder, items);
        for (let k = 0; k < items.length; k++) { const eid = await makeEquipment({ store, order: fullOrder, item: items[k], share: shares[k] }); await store.updateItems([items[k].id], { equipment_id: eid }); equipment += 1; }
    }
    await store.audit({ action: 'save_order', target: parsed.orderNumber, detail: { items: items.length, paidBy, accountLabel, defaultClass, total: centsToStr(parsed.totalCents) } });
    return { ok: true, orderId: order.id, items: items.length, equipment };
}

/** Manual entry: an order without a PDF. input { orderNumber, orderDate, items:[{title, quantity, price}], tax, total?, shipping?, paidBy, accountLabel, receiptName?, source? } */
async function saveManual({ store, input, now = new Date() }) {
    const orderNumber = String(input.orderNumber || '').trim().slice(0, 40);
    if (!orderNumber) return { ok: false, error: 'Type the order number.' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.orderDate || ''))) return { ok: false, error: 'Type the order date.' };
    const items = (input.items || []).map((i) => ({ title: String(i.title || '').trim(), quantity: Math.max(1, Math.floor(Number(i.quantity) || 1)), unitCents: toCents(i.price) })).filter((i) => i.title);
    if (!items.length) return { ok: false, error: 'Add at least one item with a title and a price.' };
    for (const i of items) { if (i.unitCents <= 0) return { ok: false, error: `The item "${i.title.slice(0, 40)}" needs a price.` }; i.cents = i.unitCents * i.quantity; }
    const itemsCents = items.reduce((s, i) => s + i.cents, 0);
    const taxCents = toCents(input.tax), shippingCents = toCents(input.shipping);
    const computed = itemsCents + shippingCents + taxCents;
    const totalCents = input.total !== undefined && input.total !== '' ? toCents(input.total) : computed;
    const ok = totalCents === computed;
    const parsed = { kind: 'manual', orderNumber, orderDate: input.orderDate, cardLast4: null, items, itemsCents, shippingCents, discountCents: 0, taxCents, taxSource: 'typed', totalCents, totalSource: 'typed', status: 'ok', refundCents: 0, note: String(input.note || '').slice(0, 200) || null, fileName: input.receiptName ? String(input.receiptName).slice(0, 200) : null, fileHash: null, recon: { ok, note: ok ? 'balances agree' : `items + shipping + tax = ${centsToStr(computed)} but the total typed is ${centsToStr(totalCents)}` } };
    if (!ok && input.saveAnyway !== true) return { ok: false, error: `The total does not add up: items + shipping + tax = ${centsToStr(computed)}, but you typed ${centsToStr(totalCents)}. Fix a number, or save anyway.`, red: true };
    if (input.source === 'berd') parsed.kind = 'berd';
    return saveOrder({ store, parsed, accountLabel: input.accountLabel, paidBy: input.paidBy, defaultClass: input.defaultClass || null, now });
}

/** change the classification of items. input { itemIds, classification, category_id? } */
async function classifyItems({ store, input, now = new Date() }) {
    const cls = String(input.classification || '');
    if (!CLASSES.includes(cls)) return { ok: false, error: 'Pick what the item is.' };
    const ids = (input.itemIds || []).map(Number).filter(Boolean);
    if (!ids.length) return { ok: false, error: 'No items were chosen.' };
    const items = await store.loadItemsByIds(ids);
    if (!items.length) return { ok: false, error: 'Those items were not found.' };
    const cats = await store.getCategories();
    let categoryId = input.category_id ? Number(input.category_id) : null;
    if (categoryId && !cats.find((c) => c.id === categoryId)) return { ok: false, error: 'That category does not exist.' };
    if (cls === 'business_expense' && !categoryId) return { ok: false, error: 'Pick a Schedule C category for a business expense (supplies, repairs, office ...).' };
    if (cls === 'cost_of_goods') categoryId = (cats.find((c) => /cost of goods/i.test(c.name)) || {}).id || null;
    if (cls === 'personal') categoryId = (cats.find((c) => /^Personal/i.test(c.name)) || {}).id || null;
    if (cls === 'equipment' || cls === 'review') categoryId = null;
    const byOrder = new Map();
    let made = 0, removed = 0;
    for (const it of items) {
        if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, await store.orderById(it.order_id));
        const order = byOrder.get(it.order_id);
        const fields = { classification: cls, category_id: categoryId };
        if (cls !== 'equipment' && it.equipment_id) { await store.deleteEquipment(it.equipment_id); fields.equipment_id = null; removed += 1; }
        if (cls === 'equipment' && !it.equipment_id) {
            const all = await store.loadItems([it.order_id]);
            const shares = itemShares(order, all);
            const idx = all.findIndex((x) => x.id === it.id);
            fields.equipment_id = await makeEquipment({ store, order, item: it, share: shares[idx] });
            made += 1;
        }
        await store.updateItems([it.id], fields);
        await store.audit({ action: 'classify_item', target: String(it.id), detail: { order: order.order_number, title: String(it.title).slice(0, 60), old: it.classification, new: cls, category_id: categoryId } });
    }
    return { ok: true, changed: items.length, equipmentMade: made, equipmentRemoved: removed };
}

/** change the account label, paid-by, note or status of an order (paid-by is also copied to its equipment rows) */
async function editOrder({ store, input, now = new Date() }) {
    const order = await store.orderById(Number(input.id));
    if (!order) return { ok: false, error: 'That order was not found.' };
    const f = {};
    if (input.paid_by !== undefined) { if (!PAID_BY.includes(input.paid_by)) return { ok: false, error: 'Choose how it was paid.' }; f.paid_by = input.paid_by; }
    if (input.account_label !== undefined) { if (!ACCOUNT_LABELS.includes(input.account_label)) return { ok: false, error: 'Choose the account.' }; f.account_label = input.account_label; }
    if (input.note !== undefined) f.note = String(input.note || '').slice(0, 200) || null;
    if (input.status !== undefined) { if (!['ok', 'refunded', 'partly_refunded'].includes(input.status)) return { ok: false, error: 'Unknown status.' }; f.status = input.status; }
    if (input.refund_bank_line_id !== undefined) f.refund_bank_line_id = input.refund_bank_line_id ? Number(input.refund_bank_line_id) : null;
    if (!Object.keys(f).length) return { ok: false, error: 'Nothing to change.' };
    await store.updateOrder(order.id, f);
    if (f.paid_by) await store.setEquipmentPaidBy(order.id, f.paid_by);
    await store.audit({ action: 'edit_order', target: order.order_number, detail: { old: { paid_by: order.paid_by, account_label: order.account_label, status: order.status }, new: f } });
    return { ok: true };
}

/** link an order (and its equipment rows) to the bank line that paid for it, so it is counted once. bankLineId null unlinks. */
async function linkBank({ store, input }) {
    const order = await store.orderById(Number(input.orderId));
    if (!order) return { ok: false, error: 'That order was not found.' };
    const id = input.bankLineId ? Number(input.bankLineId) : null;
    if (id) { const taken = await store.orderByBankLine(id); if (taken && taken.id !== order.id) return { ok: false, error: `That statement line is already linked to order ${taken.order_number}.` }; }
    await store.updateOrder(order.id, { bank_line_id: id });
    await store.setEquipmentBankLine(order.id, id);
    await store.audit({ action: id ? 'link_order_bank' : 'unlink_order_bank', target: order.order_number, detail: { bankLineId: id } });
    return { ok: true };
}
/** bank lines that could be this order: same amount within 6 days (money out, cards or checking) */
async function suggestBankMatches({ store, orderId }) {
    const order = await store.orderById(Number(orderId));
    if (!order) return [];
    return store.findBankMatches({ amountCents: cents(order.total), date: order.order_date, days: 6 });
}

async function editEquipment({ store, input }) {
    const eq = await store.equipmentById(Number(input.id));
    if (!eq) return { ok: false, error: 'That equipment row was not found.' };
    const f = {};
    if (input.business_use_pct !== undefined) { const n = Number(input.business_use_pct); if (!(n >= 0 && n <= 100)) return { ok: false, error: 'Business use is a percent from 0 to 100.' }; f.business_use_pct = n; }
    if (input.treatment !== undefined) { if (!TREATMENTS.includes(input.treatment)) return { ok: false, error: 'Pick a treatment.' }; f.treatment = input.treatment; }
    if (input.placed_in_service !== undefined) { if (input.placed_in_service && !/^\d{4}-\d{2}-\d{2}$/.test(String(input.placed_in_service))) return { ok: false, error: 'Type the date as year-month-day.' }; f.placed_in_service = input.placed_in_service || null; }
    if (input.notes !== undefined) f.notes = String(input.notes || '').slice(0, 300) || null;
    if (input.name !== undefined) f.name = String(input.name || '').trim().slice(0, 160) || eq.name;
    if (input.paid_by !== undefined) { if (!PAID_BY.includes(input.paid_by)) return { ok: false, error: 'Choose how it was paid.' }; f.paid_by = input.paid_by; }
    if (!Object.keys(f).length) return { ok: false, error: 'Nothing to change.' };
    await store.updateEquipment(eq.id, f);
    await store.audit({ action: 'edit_equipment', target: String(eq.id), detail: { name: eq.name.slice(0, 60), new: f } });
    return { ok: true };
}

// ---------- reports ----------
const liveOrder = (o) => o.status === 'ok' || o.status === 'partly_refunded';
/** equipment register with year totals; equipment from refunded orders is left out */
function buildEquipment(rows, orders, year) {
    const okIds = new Set(orders.filter(liveOrder).map((o) => o.id));
    const list = rows.filter((e) => (!e.order_id || okIds.has(e.order_id)) && (!year || String(e.purchase_date).startsWith(String(year)))).sort((a, b) => String(a.purchase_date).localeCompare(String(b.purchase_date)));
    const t = list.reduce((s, e) => ({ cost: s.cost + cents(e.cost_before_tax), tax: s.tax + cents(e.tax), total: s.total + cents(e.total), businessCost: s.businessCost + Math.round((cents(e.cost_before_tax) * Number(e.business_use_pct)) / 100) }), { cost: 0, tax: 0, total: 0, businessCost: 0 });
    const byMonth = {}; for (const e of list) { const m = monthOf(e.purchase_date); byMonth[m] = (byMonth[m] || 0) + cents(e.cost_before_tax); }
    return { list, totals: { ...t, count: list.length }, byMonth };
}
/** orders paid on a family card or another non-business account, by month: "paid personally for the business" */
function buildPaidOutside(orders, items, year) {
    const okOrders = orders.filter((o) => liveOrder(o) && PAID_OUTSIDE.includes(o.paid_by) && (!year || String(o.order_date).startsWith(String(year))));
    const ids = new Set(okOrders.map((o) => o.id));
    const by = {}; const lines = [];
    for (const o of okOrders) {
        const its = items.filter((i) => i.order_id === o.id && ['business_expense', 'cost_of_goods', 'equipment'].includes(i.classification));
        if (!its.length) continue;
        const sum = its.reduce((s, i) => s + cents(i.line_total), 0);
        const all = items.filter((i) => i.order_id === o.id).reduce((s, i) => s + cents(i.line_total), 0) || 1;
        const share = Math.round((cents(o.total) * sum) / all);   // the business part of the order total (items plus their share of tax and shipping)
        const m = monthOf(o.order_date);
        const x = by[m] || (by[m] = { orders: 0, cents: 0, equipment: 0, expense: 0, cogs: 0 });
        x.orders += 1; x.cents += share;
        for (const i of its) { const c = cents(i.line_total); if (i.classification === 'equipment') x.equipment += c; else if (i.classification === 'cost_of_goods') x.cogs += c; else x.expense += c; }
        lines.push({ order: o.order_number, date: o.order_date, paid_by: o.paid_by, businessCents: share, items: its.length });
    }
    const months = Object.keys(by).sort().map((k) => ({ month: k, ...by[k] }));
    return { months, lines, total: months.reduce((s, m) => s + m.cents, 0), orders: ids.size };
}
/** business items from invoices for the Spending page, counted once, in the month of the order date. Personal, equipment and review items are never here. */
function buildAmazonSpending(orders, items, year) {
    const okIds = new Map(orders.filter(liveOrder).map((o) => [o.id, o]));
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const t = { expenses: {}, cogs: {} };
    for (const i of items) {
        if (!['business_expense', 'cost_of_goods'].includes(i.classification)) continue;
        const o = okIds.get(i.order_id); if (!o) continue;
        const m = monthOf(o.order_date); if (!months.includes(m)) continue;
        const bucket = i.classification === 'cost_of_goods' ? t.cogs : t.expenses;
        const name = i.category_name || '(no category)';
        const r = bucket[name] || (bucket[name] = { cells: {}, total: 0 });
        const c = cents(i.line_total);
        r.cells[m] = (r.cells[m] || 0) + c; r.total += c;
    }
    const list = (b) => Object.entries(b).sort((a, c) => c[1].total - a[1].total).map(([category, r]) => ({ category, ...r }));
    const foot = (rows) => rows.reduce((s, r) => { s.total += r.total; for (const [m, c] of Object.entries(r.cells)) s.cells[m] = (s.cells[m] || 0) + c; return s; }, { cells: {}, total: 0 });
    const ex = list(t.expenses), cg = list(t.cogs);
    return { months, expenses: ex, expensesTotal: foot(ex), cogs: cg, cogsTotal: foot(cg) };
}
module.exports = { CLASSES, PAID_BY, PAID_OUTSIDE, TREATMENTS, paidByFromCard, previewOrder, saveOrder, saveManual, classifyItems, editOrder, linkBank, suggestBankMatches, editEquipment, buildEquipment, buildPaidOutside, buildAmazonSpending, itemShares };
