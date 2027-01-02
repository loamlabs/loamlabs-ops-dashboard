// lib/books/amazon/parse.js
// Reads an Amazon "Order Details" invoice (printed to PDF from the order page) or the Berd order e-mail print. Works on page lines from bank/pdf-text.js (text, no OCR).
// PRIVACY: the only things read are the order number, order date, item titles and prices, shipping, discounts, tax, totals, the last 4 digits of the card and a refund total.
// The "Ship to" name and address, phone and e-mail are never looked at and never returned; the PDF itself is never stored.
// Invoices printed at a big zoom cut the last digit off the summary amounts ("$92.1" for $92.18). Item prices are whole. A clipped total is worked out from the items and
// labelled "computed"; a clipped tax is worked out at the New York rate (8.875 percent) and labelled "estimated", and must still agree with the digits that were printed.
const { toCents, centsToStr } = require('../util');

const NY_RATE = 0.08875;
const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const fixLigatures = (s) => s.replace(/\s(ff|fi|fl|ffi|ffl)\s/g, '$1').replace(/\s+/g, ' ').trim();

/** "$92.1" -> { cents: 9210, clipped: true }; "$92.18" -> { cents: 9218, clipped: false }; "-$1.5" -> negative */
function amt(raw) {
    if (raw === null || raw === undefined) return null;
    const neg = /^-/.test(raw.trim());
    const m = String(raw).match(/\$?\s*([\d,]+)(?:\.(\d*))?/);
    if (!m) return null;
    const frac = m[2] || '';
    const whole = Number(m[1].replace(/,/g, ''));
    const clipped = frac.length < 2;
    const cents = whole * 100 + Number((frac + '00').slice(0, 2));
    return { cents: neg ? -cents : cents, clipped };
}
/** does a computed amount agree with a printed (maybe clipped) one? */
const agrees = (computed, printed) => {
    if (!printed) return true;
    if (!printed.clipped) return computed === printed.cents;
    return Math.floor(Math.abs(computed) / 10) === Math.floor(Math.abs(printed.cents) / 10) && Math.sign(computed) === Math.sign(printed.cents || 1);
};
const find = (text, re) => { const m = text.match(re); return m ? amt(m[1]) : null; };

const NOISE = /^(Refund Total|Refunded|Your return|Your refund|When will I get|Return (window|and product)|Delivered|Arriving|Your package|Track package|Write a product review|View (your|related)|Buy it again|Order (placed|Summary)|Ship to|Payment method|Invoice|Not yet shipped|Shipped|Get product support|Leave seller feedback|Problem with order|Sold by:|Supplied by:)/i;
const TAIL = /^(Customer Service|About Amazon|Conditions of Use|Product Recalls|©)/;

function parseAmazon(pages, fileName = '') {
    const lines = pages.flat().map((l) => l.trim()).filter(Boolean);
    const text = lines.join('\n');
    const on = text.match(/Order\s*#\s*(\d{3}-\d{7}-\d{7})/) || String(fileName).match(/(\d{3}-\d{7}-\d{7})/);
    if (!on) return { ok: false, error: 'This does not look like an Amazon order invoice (no order number).' };
    const d = text.match(/Order placed\s*([A-Z][a-z]+) (\d{1,2}), (\d{4})/);
    if (!d || !MONTHS[d[1]]) return { ok: false, error: 'The order date was not found.' };
    const card = text.match(/[•·*]{2,}\s*(\d{4})\b/);
    const sub = find(text, /Item\(s\) Subtotal:\s*(\$[\d,.]+)/);
    const ship = find(text, /Shipping & Handling:\s*(\$[\d,.]+)/);
    const free = find(text, /Free Shipping:\s*(-\$[\d,.]+)/);
    const promo = find(text, /Promotion [Aa]pplied:+\s*(-\$[\d,.]+)/);
    const coupon = find(text, /Your Coupon Savings:\s*(-\$[\d,.]+)/);
    const before = find(text, /Total before tax:\s*(\$[\d,.]+)/);
    const taxTok = find(text, /Estimated tax to be\s*(\$[\d,.]+)/);
    const grandTok = find(text, /Grand Total:\s*(\$[\d,.]+)/);
    const refundTok = find(text, /Refund Total\s*(\$[\d,.]+)/);
    // items: from the line after "Grand Total" on: a title (one or more lines), "Sold by:", then a price line
    const start = lines.findIndex((l) => /Grand Total:/.test(l));
    const items = [];
    let buf = [], lastPriceAt = -1;
    for (let i = start + 1; i < lines.length; i++) {
        const l = lines[i];
        if (TAIL.test(l)) { buf = []; continue; }
        if (lastPriceAt === i - 1 && /^\d{1,3}$/.test(l) && items.length) { items[items.length - 1].quantity = Number(l); lastPriceAt = -1; continue; }   // the quantity can also be printed right AFTER the price
        const price = l.match(/^(-?\$[\d,]+\.\d{2})$/);
        if (price && buf.__sold) { items.push({ title: fixLigatures(buf.join(' ')), quantity: buf.__qty || 1, unit: amt(price[1]).cents }); buf = []; lastPriceAt = i; continue; }
        if (/^Sold by:/.test(l)) { buf.__sold = true; continue; }
        if (buf.__sold) { if (/^\d{1,3}$/.test(l)) buf.__qty = Number(l); continue; }   // a lone number before the price is the quantity; the price is each
        if (NOISE.test(l) || /^\(?continued\)?$/i.test(l) || /^Order # /.test(l)) continue;
        if (/^(Order Summary|=== PAGE)/.test(l)) continue;
        buf.push(l);
    }
    if (!items.length) return { ok: false, error: 'No items were found on this invoice.' };
    for (const x of items) x.cents = x.unit * x.quantity;
    const itemsSum = items.reduce((s, x) => s + x.cents, 0);
    const shipC = (ship ? ship.cents : 0) + (free ? free.cents : 0);
    const disc = (promo ? promo.cents : 0) + (coupon ? coupon.cents : 0);   // negative numbers
    const base = itemsSum + shipC + disc;
    const checks = [];
    checks.push({ label: 'items add up to the item subtotal', ok: agrees(itemsSum, sub) });
    if (before) checks.push({ label: 'items + shipping - discounts = total before tax', ok: agrees(base, before) });
    // Tax depends on where the parcel went (a parcel sent to another state is taxed by that state), so it is not guessed from one rate. What is known: the items and shipping
    // exactly, the printed tax and total to within 9 cents when they are clipped. Exact tax, else exact total - base, else the clipped digits (8.875 percent if it fits, else the middle).
    let tax, taxSource;
    const rangeOf = (t) => (t.clipped ? [t.cents, t.cents + 9] : [t.cents, t.cents]);
    if (taxTok && !taxTok.clipped) { tax = taxTok.cents; taxSource = 'invoice'; }
    else if (grandTok && !grandTok.clipped) { tax = grandTok.cents - base; taxSource = 'computed'; }
    else {
        let lo = 0, hi = 9999999;
        if (taxTok) { const r = rangeOf(taxTok); lo = Math.max(lo, r[0]); hi = Math.min(hi, r[1]); }
        if (grandTok) { const r = rangeOf(grandTok); lo = Math.max(lo, r[0] - base); hi = Math.min(hi, r[1] - base); }
        if (!taxTok && !grandTok) { tax = 0; taxSource = 'none shown'; }
        else if (lo > hi) { tax = taxTok ? taxTok.cents : 0; taxSource = 'invoice'; checks.push({ label: 'printed tax and printed total agree', ok: false }); }
        else { const est = Math.round(base * NY_RATE); tax = est >= lo && est <= hi ? est : Math.round((lo + hi) / 2); taxSource = 'estimated'; }
    }
    const grand = base + tax;
    checks.push({ label: 'total = items + shipping - discounts + tax', ok: agrees(grand, grandTok) });
    const anyClipped = [sub, before, taxTok, grandTok].some((x) => x && x.clipped);
    const ok = checks.every((c) => c.ok);
    const refunded = refundTok && (refundTok.clipped ? Math.floor(grand / 10) === Math.floor(refundTok.cents / 10) : refundTok.cents === grand) ? 'refunded' : refundTok ? 'partly_refunded' : 'ok';
    return {
        ok: true, kind: 'amazon', orderNumber: on[1], orderDate: iso(d[3], MONTHS[d[1]], d[2]), cardLast4: card ? card[1] : null,
        items: items.map((x) => ({ title: x.title, quantity: x.quantity, unitCents: x.unit, cents: x.cents })), itemsCents: itemsSum, shippingCents: shipC, discountCents: disc, taxCents: tax, taxSource, totalCents: grand, totalSource: anyClipped ? 'computed' : 'invoice',
        status: refunded, refundCents: refundTok ? (refundTok.clipped ? grand : refundTok.cents) : 0, checks, recon: { ok, computed: anyClipped, note: ok ? (anyClipped ? 'checks agree (the printed total was clipped, so it is computed)' : 'balances agree') : checks.filter((c) => !c.ok).map((c) => c.label).join('; ') },
    };
}

/** the Berd order confirmation e-mail printed to PDF (order #, date, "Title x qty | $price", Subtotal, Shipping, Taxes, Total) */
function parseBerdEmail(pages, fileName = '') {
    const lines = pages.flat().map((l) => l.trim()).filter(Boolean);
    const text = lines.join('\n');
    const on = text.match(/Order\s*#\s*(\d{3,6})\s+confirmed/i) || text.match(/ORDER\s*\n?#(\d{3,6})/);
    const dm = text.match(/Date\s+\w{3}\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (!on || !dm) return { ok: false, error: 'This does not look like the Berd order e-mail (order number or date not found).' };
    const items = [];
    const si = lines.findIndex((l) => /^Order summary/i.test(l));
    const end = lines.findIndex((l, i) => i > si && /^Subtotal/.test(l));
    for (let i = si + 1; i < end; i++) {
        const m = lines[i].match(/^(.*?)\s*×\s*(\d+)(?:\s+(\$[\d,]+\.\d{2}))?$/);
        if (!m) continue;
        let price = m[3], title = m[1], j = i;
        if (!price) { const nx = lines[i + 1] || ''; if (/^\$[\d,]+\.\d{2}$/.test(nx)) { price = nx; j = i + 1; const nm = lines[i + 2]; if (nm && !/×/.test(nm) && !/^\$/.test(nm) && i + 2 < end) { title += ' (' + nm + ')'; j = i + 2; } } }
        if (!price) continue;
        items.push({ title: fixLigatures(title), quantity: Number(m[2]), cents: amt(price).cents });
        i = j;
    }
    const sub = find(text, /Subtotal\s*(\$[\d,.]+)/), ship = find(text, /Shipping\s*(\$[\d,.]+)/), tax = find(text, /Taxes\s*(\$[\d,.]+)/), tot = find(text, /\nTotal\s*(\$[\d,.]+)/);
    if (!items.length || !sub || !tot) return { ok: false, error: 'No items or totals were found in the Berd e-mail.' };
    const itemsSum = items.reduce((s, x) => s + x.cents, 0);
    const shipC = ship ? ship.cents : 0, taxC = tax ? tax.cents : 0;
    const checks = [{ label: 'items add up to the subtotal', ok: itemsSum === sub.cents }, { label: 'subtotal + shipping + tax = total', ok: sub.cents + shipC + taxC === tot.cents }];
    const ok = checks.every((c) => c.ok);
    return { ok: true, kind: 'berd', orderNumber: on[1], orderDate: iso(dm[3], Number(dm[1]), Number(dm[2])), cardLast4: null, items, itemsCents: itemsSum, shippingCents: shipC, discountCents: 0, taxCents: taxC, taxSource: 'invoice', totalCents: tot.cents, totalSource: 'invoice', status: 'ok', refundCents: 0, checks, recon: { ok, computed: false, note: ok ? 'balances agree' : checks.filter((c) => !c.ok).map((c) => c.label).join('; ') } };
}
module.exports = { parseAmazon, parseBerdEmail, amt, agrees, NY_RATE, fixLigatures, centsToStr, toCents };
