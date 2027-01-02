const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseAmazon, parseBerdEmail, amt, agrees } = require('../lib/books/amazon/parse');
const { suggestItem, cleanTitle } = require('../lib/books/amazon/suggest');
const { parseInvoice } = require('../lib/books/amazon');
const AZ = require('../lib/books/amazon/engine');
const { createMemoryAmazonStore } = require('../lib/books/amazon/memory-store');
const { createMemoryBankStore } = require('../lib/books/bank/memory-store');
const BR = require('../lib/books/bank/reports');
const { handle } = require('../lib/books/handler');

const NOW = new Date('2027-01-05T12:00:00Z');
// made-up invoice text in the same layout as the real PDFs (a fake recipient name and address are included on purpose: they must never come out)
const inv = (o) => [[
    `Order placed ${o.date || 'December 8, 2026'} Order # ${o.num || '111-1111111-1111111'}`, 'Ship to Payment method Order Summary',
    `Pat Example ${o.card === null ? '' : 'Visa Signature •••• ' + (o.card || '7617')} Item(s) Subtotal: ${o.sub}`, '12 Example Road Shipping & Handling: ' + (o.ship || '$0.0'), ...(o.free ? ['Free Shipping: ' + o.free] : []), ...(o.promo ? ['Promotion applied:: ' + o.promo] : []),
    'ANYTOWN, NY 10701-1707 View related transactions', `Total before tax: ${o.before}`, `Estimated tax to be ${o.tax}`, 'collected:', `Grand Total: ${o.grand}`, ...(o.refund ? [`Refund Total ${o.refund}`, 'Refunded', 'Your return is in transit.'] : []),
    ...o.items.flatMap((i) => [...i.title.split('\n'), 'Sold by: Acme Store', 'Supplied by: Other', 'Return window closed on September 17, 2026', ...(i.qtyBefore ? [String(i.qtyBefore)] : []), i.price, ...(i.qtyAfter ? [String(i.qtyAfter)] : [])]),
    'Customer Service About Amazon Conditions of Use', '© 1996-2026, Amazon.com, Inc. or its a ffi liates']];

test('amounts: a clipped number is recognised and compared by its printed digits', () => {
    assert.deepEqual(amt('$92.1'), { cents: 9210, clipped: true }); assert.deepEqual(amt('$92.18'), { cents: 9218, clipped: false }); assert.deepEqual(amt('-$1.5'), { cents: -150, clipped: true });
    assert.equal(agrees(9218, amt('$92.1')), true); assert.equal(agrees(9228, amt('$92.1')), false); assert.equal(agrees(9218, amt('$92.18')), true); assert.equal(agrees(9219, amt('$92.18')), false);
});
test('invoice with clipped summary amounts: total computed from the items, tax from the printed digits, GREEN', () => {
    const r = parseAmazon(inv({ sub: '$92.1', before: '$92.1', tax: '$8.1', grand: '$100.3', items: [{ title: 'DT Swiss Rim Tool', price: '$92.18' }] }));
    assert.equal(r.ok, true); assert.equal(r.orderNumber, '111-1111111-1111111'); assert.equal(r.orderDate, '2026-12-08'); assert.equal(r.cardLast4, '7617');
    assert.equal(r.itemsCents, 9218); assert.equal(r.taxCents, 818); assert.equal(r.taxSource, 'estimated'); assert.equal(r.totalCents, 10036); assert.equal(r.totalSource, 'computed'); assert.equal(r.recon.ok, true); assert.equal(r.recon.computed, true);
});
test('tax is not forced to 8.875 percent: a parcel taxed at another rate keeps the printed digits', () => {
    const r = parseAmazon(inv({ sub: '$20.9', before: '$20.9', tax: '$1.4', grand: '$22.4', items: [{ title: 'Utility knife', price: '$20.98' }] }));
    assert.equal(r.ok, true); assert.ok(r.taxCents >= 140 && r.taxCents <= 149, 'tax stays inside what was printed'); assert.equal(r.totalCents, 2098 + r.taxCents); assert.equal(r.recon.ok, true);
});
test('quantity printed before or after the price; the price is each; promotions with a double colon; free shipping cancels shipping', () => {
    const r = parseAmazon(inv({ sub: '$392.4', ship: '$1.7', free: '-$1.7', promo: '-$0.5', before: '$391.9', tax: '$6.5', grand: '$398.4', items: [{ title: 'Visa Gift Card', price: '$105.95', qtyBefore: 3 }, { title: 'Powder', price: '$49.99', qtyAfter: 2 }, { title: 'Odd thing', price: '$13.76' }, { title: 'Other', price: '$5.00' }] }));
    assert.deepEqual(r.items.map((i) => [i.quantity, i.unitCents, i.cents]), [[3, 10595, 31785], [2, 4999, 9998], [1, 1376, 1376], [1, 500, 500]]);
    assert.equal(r.itemsCents, 43659); assert.equal(r.discountCents, -50); assert.equal(r.shippingCents, 0);
});
test('RED when the items do not add up to the invoice, with the reason in words', () => {
    const r = parseAmazon(inv({ sub: '$230.6', before: '$230.6', tax: '$20.4', grand: '$251.0', items: [{ title: 'Freehub body', price: '$115.30' }] }));   // the quantity line is missing: 1 x 115.30 does not make 230.60
    assert.equal(r.ok, true); assert.equal(r.recon.ok, false); assert.match(r.recon.note, /items add up to the item subtotal/);
});
test('refunded and partly refunded orders are recognised', () => {
    assert.equal(parseAmazon(inv({ sub: '$92.1', before: '$92.1', tax: '$8.1', grand: '$100.3', refund: '$100.3', items: [{ title: 'Thing', price: '$92.18' }] })).status, 'refunded');
    assert.equal(parseAmazon(inv({ sub: '$99.0', before: '$99.0', tax: '$8.7', grand: '$107.7', refund: '$99.0', items: [{ title: 'Thing', price: '$99.00' }] })).status, 'partly_refunded');
});
test('titles spread over lines are joined, ligature gaps closed, status words dropped; suggestions are hints only', () => {
    const r = parseAmazon(inv({ sub: '$10.00', before: '$10.00', tax: '$0.89', grand: '$10.89', items: [{ title: 'Coffee Maker Toy\nwith Magic Co ff ee Reveal', price: '$10.00' }] }));
    assert.equal(r.items[0].title, 'Coffee Maker Toy with Magic Coffee Reveal');
    assert.equal(cleanTitle('Return complete BOSCH GAL18V-160 Charger'), 'BOSCH GAL18V-160 Charger'); assert.equal(cleanTitle('FSA or HSA eligible: $11.8 (inc. tax and shipping) PanOxyl Spray'), 'PanOxyl Spray');
    assert.equal(suggestItem('BOSCH GWS12V-30N 12V Max Brushless 3 In. Angle Grinder').cls, 'equipment'); assert.equal(suggestItem('Park Tool CRS-15.2 Crown Race Setting System Tool').cls, 'equipment');
    assert.equal(suggestItem("Urmycos Girls Fluffy Furry Snow Boots").cls, 'personal'); assert.equal(suggestItem('Barnes and Noble Physical Gift Card').cls, 'personal'); assert.equal(suggestItem('HTVRONT Auto Heat Press 2').cls, 'equipment');
    assert.equal(suggestItem('Mystery widget').cls, 'review');
});
test('privacy: nothing from the ship-to block comes out of the parser', () => {
    const r = parseAmazon(inv({ sub: '$92.1', before: '$92.1', tax: '$8.1', grand: '$100.3', items: [{ title: 'Tool', price: '$92.18' }] }));
    const json = JSON.stringify(r); for (const bad of ['Pat Example', '12 Example Road', 'ANYTOWN', '10701']) assert.ok(!json.includes(bad), bad);
    assert.deepEqual(Object.keys(r).sort(), ['cardLast4', 'checks', 'discountCents', 'items', 'itemsCents', 'kind', 'ok', 'orderDate', 'orderNumber', 'recon', 'refundCents', 'shippingCents', 'status', 'taxCents', 'taxSource', 'totalCents', 'totalSource']);
    assert.equal(parseAmazon([['nothing useful here']]).ok, false);
});
test('Berd order e-mail: order number, date, items with quantity and price, totals', () => {
    const pages = [['Outlook', 'Order #1164 confirmed', 'Date Mon 5/18/2026 8:31 PM', 'Order summary', 'Tensiometer mini × 1 $265.00', 'Indicator Block Pivot Assembly × 1 $149.00'], ['12mm Flat Mount × 1 $11.70', 'Quick Release Bit Set × 1', '$20.00', 'Magnetic Drive Bit Coupler', 'Universal Hub Mount × 1 $195.00', 'Subtotal $640.70', 'Shipping $0.00', 'Taxes $0.00', '\nTotal $640.70']];
    const r = parseBerdEmail([pages[0], ['12mm Flat Mount × 1 $11.70', 'Quick Release Bit Set × 1', '$20.00', 'Magnetic Drive Bit Coupler', 'Universal Hub Mount × 1 $195.00', 'Subtotal $640.70', 'Shipping $0.00', 'Taxes $0.00', 'Total $640.70']]);
    assert.equal(r.ok, true); assert.equal(r.orderNumber, '1164'); assert.equal(r.orderDate, '2026-05-18'); assert.equal(r.items.length, 5); assert.equal(r.itemsCents, 64070); assert.equal(r.recon.ok, true); assert.equal(r.items[3].title, 'Quick Release Bit Set (Magnetic Drive Bit Coupler)');
});
test('parseInvoice refuses what is not a readable invoice, in plain words', async () => {
    assert.match((await parseInvoice(Buffer.from('not a pdf'))).error, /not a PDF/); assert.match((await parseInvoice(Buffer.from('%PDF-1.4 broken'))).error, /could not be read|no text/);
});

// ---------- saving, classifying, equipment ----------
const parsed = (o) => ({ ...parseAmazon(inv(o)), fileHash: 'h' + (o.num || 'x'), fileName: (o.num || 'x') + '.pdf', items: parseAmazon(inv(o)).items.map((i) => ({ ...i, suggested: suggestItem(i.title).cls, suggestedWhy: '' })) });
const ORDER = { num: '111-2222222-2222222', date: 'March 21, 2026', sub: '$200.00', before: '$200.00', tax: '$17.7', grand: '$217.7', items: [{ title: 'BOSCH Angle Grinder', price: '$150.00' }, { title: 'Kids socks', price: '$30.00' }, { title: 'Shop rags', price: '$20.00' }] };
test('save: nothing before Save; the order is kept once; every item starts as review; a RED order needs "save anyway" at the API', async () => {
    const store = createMemoryAmazonStore();
    const p = parsed(ORDER);
    const pv = await AZ.previewOrder({ store, parsed: p });
    assert.equal(pv.alreadySaved, false); assert.equal(store.orders.length, 0); assert.equal(pv.suggestedPaidBy, 'family_card');
    assert.equal(AZ.paidByFromCard('3007'), 'card_3007'); assert.equal(AZ.paidByFromCard('3576'), 'card_3576'); assert.equal(AZ.paidByFromCard(null), 'other');
    const r = await AZ.saveOrder({ store, parsed: p, accountLabel: 'family', paidBy: 'family_card', now: NOW });
    assert.equal(r.ok, true); assert.equal(store.items.length, 3); assert.ok(store.items.every((i) => i.classification === 'review')); assert.equal(store.equipment.length, 0);
    assert.equal(store.orders[0].total, '217.75'); assert.equal(store.orders[0].tax_source, 'estimated'); assert.equal(store.orders[0].card_last4, '7617');
    const again = await AZ.saveOrder({ store, parsed: { ...p, fileHash: 'other' }, accountLabel: 'family', paidBy: 'family_card' });
    assert.equal(again.skipped, true); assert.equal(store.orders.length, 1);                                         // the order number is the key
    assert.equal((await AZ.saveOrder({ store, parsed: { ...p, orderNumber: 'x-2' }, accountLabel: 'nobody', paidBy: 'family_card' })).ok, false);
    assert.equal((await AZ.saveOrder({ store, parsed: { ...p, orderNumber: 'x-3' }, accountLabel: 'jerry', paidBy: 'cash' })).ok, false);
    assert.ok((await AZ.previewOrder({ store, parsed: p })).alreadySaved);
});
test('classify: a business expense needs a category; equipment makes a register row with its share of tax; changing away removes it; personal is kept but never reported', async () => {
    const store = createMemoryAmazonStore();
    await AZ.saveOrder({ store, parsed: parsed(ORDER), accountLabel: 'family', paidBy: 'family_card', now: NOW });
    const [grinder, socks, rags] = store.items;
    assert.match((await AZ.classifyItems({ store, input: { itemIds: [rags.id], classification: 'business_expense' } })).error, /Schedule C category/);
    assert.equal((await AZ.classifyItems({ store, input: { itemIds: [rags.id], classification: 'business_expense', category_id: store.categoryId('Supplies') } })).ok, true);
    const eq = await AZ.classifyItems({ store, input: { itemIds: [grinder.id], classification: 'equipment' } });
    assert.equal(eq.equipmentMade, 1); assert.equal(store.equipment.length, 1);
    const e = store.equipment[0];
    assert.deepEqual([e.cost_before_tax, e.tax, e.total, e.business_use_pct, e.treatment, e.paid_by, e.purchase_date], ['150.00', '13.31', '163.31', 100, 'accountant_decides', 'family_card', '2026-03-21']);   // 17.75 (8.875 percent, inside the printed 17.7x) x 150/200 = 13.31
    await AZ.classifyItems({ store, input: { itemIds: [socks.id], classification: 'personal' } });
    assert.equal(store.items.find((i) => i.id === socks.id).category_id, store.categoryId('Personal (not business)'));
    // reports: only the business expense shows up
    const cats = await store.getCategories(); const names = Object.fromEntries(cats.map((c) => [c.id, c.name]));
    const sp = AZ.buildAmazonSpending(store.orders, store.items.map((i) => ({ ...i, category_name: names[i.category_id] })), '2026');
    assert.equal(sp.expensesTotal.total, 2000); assert.equal(sp.cogsTotal.total, 0); assert.equal(sp.expenses[0].category, 'Supplies'); assert.equal(sp.expenses[0].cells['2026-03'], 2000);
    await AZ.classifyItems({ store, input: { itemIds: [grinder.id], classification: 'review' } });
    assert.equal(store.equipment.length, 0); assert.equal(store.items.find((i) => i.id === grinder.id).equipment_id, null);
    assert.ok(store.auditRows.filter((a) => a.action === 'classify_item').length >= 4);
    // cost of goods goes to the cost of goods table
    await AZ.classifyItems({ store, input: { itemIds: [grinder.id], classification: 'cost_of_goods' } });
    assert.equal(AZ.buildAmazonSpending(store.orders, store.items.map((i) => ({ ...i, category_name: names[i.category_id] })), '2026').cogsTotal.total, 15000);
});
test('a refunded order is left out of the spending, the equipment register and paid-outside', async () => {
    const store = createMemoryAmazonStore();
    await AZ.saveOrder({ store, parsed: { ...parsed(ORDER), status: 'refunded' }, accountLabel: 'family', paidBy: 'family_card', defaultClass: 'equipment', now: NOW });
    assert.equal(store.equipment.length, 3);
    assert.equal(AZ.buildEquipment(store.equipment, store.orders, '2026').list.length, 0);
    assert.equal(AZ.buildPaidOutside(store.orders, store.items, '2026').total, 0);
    assert.equal(AZ.buildAmazonSpending(store.orders, store.items.map((i) => ({ ...i, classification: 'business_expense', category_name: 'Supplies' })), '2026').expensesTotal.total, 0);
});
test('equipment seed: every item of an upload starts as equipment; the register adds up to items plus tax (shipping and discounts shared); edits are checked and audited', async () => {
    const store = createMemoryAmazonStore();
    const o = { num: '111-3333333-3333333', sub: '$300.00', ship: '$10.00', promo: '-$20.0', before: '$290.0', tax: '$25.7', grand: '$315.7', items: [{ title: 'Heat press', price: '$200.00' }, { title: 'Vinyl', price: '$100.00' }] };
    await AZ.saveOrder({ store, parsed: parsed(o), accountLabel: 'family', paidBy: 'family_card', defaultClass: 'equipment', now: NOW });
    const eq = AZ.buildEquipment(store.equipment, store.orders, '2026');
    assert.equal(eq.totals.count, 2);
    assert.equal(eq.totals.cost, 29000);   // 300.00 of items + 10.00 shipping - 20.00 promotion, shared by price
    assert.equal(eq.totals.total, eq.totals.cost + eq.totals.tax); assert.ok(Math.abs(eq.totals.tax - 2574) <= 2);
    const id = store.equipment[0].id;
    assert.equal((await AZ.editEquipment({ store, input: { id, business_use_pct: 150 } })).ok, false);
    assert.equal((await AZ.editEquipment({ store, input: { id, treatment: 'magic' } })).ok, false);
    assert.equal((await AZ.editEquipment({ store, input: { id, business_use_pct: 80, treatment: 'depreciate', placed_in_service: '2026-04-01', notes: 'shop' } })).ok, true);
    const c = (x) => Math.round(Number(x) * 100);
    assert.equal(AZ.buildEquipment(store.equipment, store.orders, '2026').totals.businessCost, Math.round(c(store.equipment[0].cost_before_tax) * 0.8) + c(store.equipment[1].cost_before_tax));
    assert.ok(store.auditRows.some((a) => a.action === 'edit_equipment'));
});

// ---------- paid by, linking a statement line, no double counting ----------
test('paid outside the business: a family-card order shows by month (business items only); a business card order does not', async () => {
    const store = createMemoryAmazonStore();
    await AZ.saveOrder({ store, parsed: parsed(ORDER), accountLabel: 'family', paidBy: 'family_card', now: NOW });
    await AZ.saveOrder({ store, parsed: parsed({ ...ORDER, num: '111-4444444-4444444', date: 'April 2, 2026' }), accountLabel: 'jerry', paidBy: 'card_3007', now: NOW });
    await AZ.classifyItems({ store, input: { itemIds: store.items.map((i) => i.id), classification: 'equipment' } });
    await AZ.classifyItems({ store, input: { itemIds: [store.items[1].id, store.items[4].id], classification: 'personal' } });
    const r = AZ.buildPaidOutside(store.orders, store.items, '2026');
    assert.equal(r.orders, 1); assert.equal(r.months.length, 1); assert.equal(r.months[0].month, '2026-03'); assert.equal(r.months[0].equipment, 17000);
    assert.equal(r.total, Math.round((21775 * 17000) / 20000));   // the business items' share of the order total, tax included
    assert.equal((await AZ.editOrder({ store, input: { id: store.orders[1].id, paid_by: 'family_card' } })).ok, true);
    assert.equal(AZ.buildPaidOutside(store.orders, store.items, '2026').orders, 2);
    assert.equal(store.equipment.filter((e) => e.order_id === store.orders[1].id).every((e) => e.paid_by === 'family_card'), true);   // copied to its equipment rows
    assert.equal((await AZ.editOrder({ store, input: { id: store.orders[1].id, paid_by: 'cash' } })).ok, false);
});
test('Berd order on card 3576: link it to the statement line; the line is then counted from the order, not twice', async () => {
    const bank = createMemoryBankStore();
    bank.lines.push({ id: 151, account_last4: '3576', posted_date: '2026-05-19', description: 'SP BERD LLC BERDTECHNOLOG MN', amount: '-700.70', flag: 'cost_of_goods', status: 'auto', category_id: 3 });
    const store = createMemoryAmazonStore({ bankLines: bank.lines });
    const berd = { kind: 'berd', orderNumber: '1164', orderDate: '2026-05-18', cardLast4: null, items: [{ title: 'Tensiometer mini', quantity: 1, cents: 26500 }, { title: 'Universal Hub Mount', quantity: 1, cents: 44070 }], itemsCents: 70570, shippingCents: 0, discountCents: 0, taxCents: 0, taxSource: 'invoice', totalCents: 70570, totalSource: 'invoice', status: 'ok', refundCents: 0, recon: { ok: true }, fileName: 'Berd.pdf', fileHash: 'berd' };
    berd.items[1].cents = 44070; berd.itemsCents = 70570;
    const r = await AZ.saveOrder({ store, parsed: { ...berd, totalCents: 70570 }, accountLabel: 'jerry', paidBy: 'card_3576', defaultClass: 'equipment', now: NOW });
    assert.equal(r.equipment, 2);
    const order = store.orders[0];
    const m = await AZ.suggestBankMatches({ store, orderId: order.id }); assert.equal(m.length, 0);   // 705.70 vs 700.70: a different amount finds nothing
    const order2 = { ...order }; await store.updateOrder(order.id, { total: '700.70' });
    const m2 = await AZ.suggestBankMatches({ store, orderId: order.id }); assert.deepEqual(m2.map((x) => x.id), [151]);
    assert.equal((await AZ.linkBank({ store, input: { orderId: order.id, bankLineId: 151 } })).ok, true);
    assert.ok(store.equipment.every((e) => e.bank_line_id === 151)); assert.ok(order2);
    assert.equal((await AZ.linkBank({ store, input: { orderId: 999, bankLineId: 1 } })).ok, false);
    const linked = await store.linkedBankLineIds(); assert.ok(linked.has(151));
    // the bank-based spending leaves the linked line out, so the $700.70 is not in cost of goods AND in equipment
    const cats = await bank.getCategories();
    assert.equal(BR.buildSpending(bank.lines, cats, '2026').cogsTotal.total, 70070);
    assert.equal(BR.buildSpending(bank.lines.filter((l) => !linked.has(l.id)), cats, '2026').cogsTotal.total, 0);
    const other = createMemoryAmazonStore({ bankLines: bank.lines }); await AZ.saveOrder({ store: other, parsed: { ...berd, orderNumber: '1165', fileHash: 'b2' }, accountLabel: 'jerry', paidBy: 'card_3576' });
    await other.updateOrder(1, { bank_line_id: 151 });
    await AZ.saveOrder({ store: other, parsed: { ...berd, orderNumber: '1166', fileHash: 'b3' }, accountLabel: 'jerry', paidBy: 'card_3576' });
    assert.match((await AZ.linkBank({ store: other, input: { orderId: 2, bankLineId: 151 } })).error, /already linked to order 1165/);
    assert.equal((await AZ.linkBank({ store, input: { orderId: order.id, bankLineId: null } })).ok, true); assert.equal((await store.linkedBankLineIds()).size, 0);
});
test('manual entry: checks the total, keeps a receipt file name only, refuses bad input in plain words', async () => {
    const store = createMemoryAmazonStore();
    const base = { orderNumber: 'HAND-1', orderDate: '2026-06-01', items: [{ title: 'Soldering iron', quantity: 2, price: '25.00' }], tax: '4.44', shipping: '0', paidBy: 'other', accountLabel: 'jerry', receiptName: 'receipt.jpg' };
    assert.match((await AZ.saveManual({ store, input: { ...base, orderNumber: '' } })).error, /order number/);
    assert.match((await AZ.saveManual({ store, input: { ...base, items: [] } })).error, /at least one item/);
    assert.match((await AZ.saveManual({ store, input: { ...base, total: '60.00' } })).error, /does not add up/);
    const ok = await AZ.saveManual({ store, input: { ...base, total: '54.44' } });
    assert.equal(ok.ok, true); assert.equal(store.orders[0].source, 'manual'); assert.equal(store.orders[0].file_name, 'receipt.jpg'); assert.equal(store.orders[0].total, '54.44'); assert.equal(store.items[0].line_total, '50.00');
    assert.equal((await AZ.saveManual({ store, input: { ...base, total: '54.44' } })).skipped, true);
    const forced = await AZ.saveManual({ store, input: { ...base, orderNumber: 'HAND-2', total: '99.00', saveAnyway: true } }); assert.equal(forced.ok, true); assert.equal(store.orders[1].recon_ok, false);
});

// ---------- the API ----------
test('API: preview, save, classify, equipment, paid outside, matches, spending with the invoice items, login and cron', async () => {
    const bank = createMemoryBankStore();
    const amazon = createMemoryAmazonStore({ bankLines: bank.lines });
    const store = { bank, amazon };
    const env = { DASHBOARD_PASSWORD: 'dash-pass', CRON_SECRET: 'cron-pass' }, H = { 'x-dashboard-auth': 'dash-pass' };
    const post = (b, hd = H) => handle({ method: 'POST', body: b, headers: hd, env, store, now: NOW });
    const get = (q) => handle({ method: 'GET', query: q, headers: H, env, store, now: NOW });
    assert.equal((await post({ action: 'amz_manual', orderNumber: 'H1', orderDate: '2026-06-01', items: [{ title: 'Rags', quantity: 1, price: '20.00' }], tax: '0', total: '20.00', paidBy: 'family_card', accountLabel: 'family' }, { authorization: 'Bearer cron-pass' })).status, 403);
    assert.equal((await post({ action: 'amz_manual', orderNumber: 'H1', orderDate: '2026-06-01', items: [{ title: 'Rags', quantity: 1, price: '20.00' }, { title: 'Grinder', quantity: 1, price: '100.00' }], tax: '0', total: '120.00', paidBy: 'family_card', accountLabel: 'family' })).status, 200);
    const list = (await get({ view: 'amazon_orders' })).json; assert.equal(list.orders.length, 1); assert.equal(list.counts.review, 2); assert.equal(list.totals.totalCents, 12000);
    const ids = list.orders[0].items.map((i) => i.id);
    assert.equal((await post({ action: 'amz_classify', itemIds: [ids[0]], classification: 'business_expense', category_id: amazon.categoryId('Supplies') })).status, 200);
    assert.equal((await post({ action: 'amz_classify', itemIds: [ids[1]], classification: 'equipment' })).json.equipmentMade, 1);
    assert.equal((await post({ action: 'amz_classify', itemIds: [ids[1]], classification: 'nope' })).status, 400);
    const eq = (await get({ view: 'equipment', year: '2026' })).json; assert.equal(eq.totals.count, 1); assert.equal(eq.totals.cost, 10000);
    assert.ok((await get({ view: 'equipment', year: '2026', csv: '1' })).csv.startsWith('purchase_date,name,source'));
    assert.equal((await post({ action: 'equipment_edit', id: eq.equipment[0].id, business_use_pct: 50, treatment: 'expense' })).status, 200);
    const po = (await get({ view: 'paid_outside', year: '2026' })).json; assert.equal(po.orders, 1); assert.equal(po.total, 12000); assert.ok((await get({ view: 'paid_outside', year: '2026', csv: '1' })).csv.startsWith('order,date,paid_by'));
    const sp = (await get({ view: 'spending', year: '2026' })).json; assert.equal(sp.amazon.expensesTotal.total, 2000); assert.equal(sp.linkedExcluded, 0);
    assert.equal((await post({ action: 'amz_preview', dataBase64: '' })).status, 400);
    assert.equal((await post({ action: 'amz_preview', fileName: 'x.pdf', dataBase64: Buffer.from('hello').toString('base64') })).status, 422);
    assert.equal((await handle({ method: 'GET', query: { view: 'equipment' }, headers: {}, env, store })).status, 401);
});
test('a bank line that is linked to an order is left out of the Spending page (counted once)', async () => {
    const bank = createMemoryBankStore();
    bank.lines.push({ id: 1, account_last4: '3007', posted_date: '2026-06-02', description: 'AMAZON MKTPLACE PMTS', amount: '-120.00', flag: 'business', status: 'confirmed', category_id: 10, vendor: 'Amazon' });
    const amazon = createMemoryAmazonStore({ bankLines: bank.lines });
    const store = { bank, amazon };
    const env = { DASHBOARD_PASSWORD: 'p' }, H = { 'x-dashboard-auth': 'p' };
    await AZ.saveManual({ store: amazon, input: { orderNumber: 'H1', orderDate: '2026-06-01', items: [{ title: 'Rags', quantity: 1, price: '120.00' }], tax: '0', total: '120.00', paidBy: 'card_3007', accountLabel: 'jerry' } });
    await AZ.classifyItems({ store: amazon, input: { itemIds: [1], classification: 'business_expense', category_id: amazon.categoryId('Supplies') } });
    const before = (await handle({ method: 'GET', query: { view: 'spending', year: '2026' }, headers: H, env, store, now: NOW })).json;
    const sum = (j) => j.spending.expensesTotal.total + j.spending.cogsTotal.total + (j.amazon ? j.amazon.expensesTotal.total + j.amazon.cogsTotal.total : 0);
    assert.equal(sum(before), 24000);   // double counted until it is linked
    await AZ.linkBank({ store: amazon, input: { orderId: 1, bankLineId: 1 } });
    const after = (await handle({ method: 'GET', query: { view: 'spending', year: '2026' }, headers: H, env, store, now: NOW })).json;
    assert.equal(sum(after), 12000); assert.equal(after.linkedExcluded, 1);
});
test('the Amazon tables may not exist yet: Spending still works, and the page says which SQL to run', async () => {
    const bank = createMemoryBankStore();
    const broken = { getCategories: async () => [], listOrders: async () => { const e = new Error('The Amazon and equipment tables do not exist yet. Run sql/books_006_amazon_equipment.sql once in Supabase (SQL Editor).'); e.code = 'NO_TABLES'; throw e; }, loadAllItems: async () => [], linkedBankLineIds: async () => { const e = new Error('x'); e.code = 'NO_TABLES'; throw e; } };
    const store = { bank, amazon: broken };
    const env = { DASHBOARD_PASSWORD: 'p' }, H = { 'x-dashboard-auth': 'p' };
    assert.equal((await handle({ method: 'GET', query: { view: 'spending', year: '2026' }, headers: H, env, store, now: NOW })).status, 200);
    const page = await handle({ method: 'GET', query: { view: 'amazon_orders' }, headers: H, env, store, now: NOW });
    assert.equal(page.status, 409); assert.match(page.json.error, /books_006_amazon_equipment\.sql/);
});

// ---------- SQL, privacy, page ----------
test('SQL file: the three tables, order number and file hash unique, no person or address columns, safe to run twice', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'books_006_amazon_equipment.sql'), 'utf8').replace(/\r\n/g, '\n');
    for (const t of ['books_amazon_orders', 'books_amazon_items', 'books_equipment']) { assert.match(sql, new RegExp('create table if not exists public\\.' + t + ' ')); assert.match(sql, new RegExp('alter table public\\.' + t + ' +enable row level security')); }
    assert.match(sql, /order_number\s+text not null unique/); assert.match(sql, /file_hash\s+text unique/); assert.ok(!/drop\s+table/i.test(sql));
    const cols = sql.replace(/--.*$/gm, '');
    for (const bad of ['name text', 'recipient', 'address', 'street', 'phone', 'email', 'ship_to', 'bytea', 'pdf_data']) assert.ok(!cols.toLowerCase().includes(bad), bad);
    for (const v of ['card_3007', 'card_3576', 'checking', 'family_card', 'other']) assert.ok(sql.includes(`'${v}'`), v);
    for (const v of ['review', 'business_expense', 'cost_of_goods', 'equipment', 'personal', 'accountant_decides', 'depreciate']) assert.ok(sql.includes(`'${v}'`), v);
});
test('privacy in the code: no logging, no writing files, the PDF is only read in memory', () => {
    const dir = path.join(__dirname, '..', 'lib', 'books', 'amazon');
    for (const f of fs.readdirSync(dir)) { const src = fs.readFileSync(path.join(dir, f), 'utf8'); assert.ok(!/console\.(log|error|warn|info)/.test(src), f + ' logs'); assert.ok(!/writeFile|createWriteStream/.test(src), f + ' writes a file'); }
});
test('page code: Amazon upload with account and paid-by choices, RED handling, classification, link to statement line, Equipment and Paid outside pages, invoice tables on Spending', () => {
    const ui = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'BooksAmazon.js'), 'utf8');
    for (const s of ['Whose Amazon account', 'Paid by (for the whole upload)', 'Every item starts as', 'Save all', 'Enter an order by hand', 'Find its statement line', 'Suggested:', 'Business expense', 'Business use %', 'Accountant decides', 'Paid by', 'owner contribution or gets reimbursed']) assert.ok(ui.includes(s), s);
    const bank = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'BooksBank.js'), 'utf8');
    assert.ok(bank.includes('From Amazon invoices'));
    const books = fs.readFileSync(path.join(__dirname, '..', 'components', 'tabs', 'Books.js'), 'utf8');
    for (const s of ["'Amazon'", "'Equipment'", "'Paid outside'"]) assert.ok(books.includes(s), s);
});

// ---------- the real invoices (only when BOOKS_AMAZON_DIR points at the Tax Documents 2026 folder) ----------
const DIR = process.env.BOOKS_AMAZON_DIR || '';
test('the real 2026 invoices all read and add up (skipped unless BOOKS_AMAZON_DIR is set)', { skip: !DIR || !fs.existsSync(DIR) }, async () => {
    let n = 0;
    for (const sub of ['Amazon Invoices', 'Equipment Purchases']) {
        const d = path.join(DIR, sub);
        for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.pdf'))) { const r = await parseInvoice(fs.readFileSync(path.join(d, f)), { fileName: f }); assert.equal(r.ok, true, f + ' ' + r.error); assert.equal(r.recon.ok, true, f + ' ' + r.recon.note); assert.ok(r.items.length > 0, f); n += 1; }
    }
    assert.ok(n >= 60);
});
