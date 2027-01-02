// lib/books/amazon/index.js  bytes of an uploaded invoice -> parsed order (or a plain error). The file itself is read in memory and thrown away.
const { sha256 } = require('../bank/common');
const { pdfPages } = require('../bank/pdf-text');
const { isPdf } = require('../bank');
const { parseAmazon, parseBerdEmail } = require('./parse');
const { suggestItem, cleanTitle } = require('./suggest');

async function parseInvoice(buf, { fileName = '' } = {}) {
    const fileHash = sha256(buf);
    if (!isPdf(buf)) return { ok: false, error: 'This is not a PDF. Drop the order invoice PDF (from Amazon: Your Orders, View order details, Print).', fileHash };
    let pages;
    try { pages = await pdfPages(buf); } catch (e) { return { ok: false, error: 'The PDF could not be read as text (' + String(e.message).slice(0, 80) + ').', fileHash }; }
    const text = pages.flat().join('\n');
    if (!text.trim()) return { ok: false, error: 'The PDF has no text in it (it may be a scan). Scanned pictures are not supported.', fileHash };
    const r = /berdtechnology|TRUDI/i.test(text) && !/Amazon/i.test(text) ? parseBerdEmail(pages, fileName) : parseAmazon(pages, fileName);
    if (!r.ok) return { ...r, fileHash };
    const items = r.items.map((i) => { const title = cleanTitle(i.title); const s = suggestItem(title); return { ...i, title, suggested: s.cls, suggestedWhy: s.why }; });
    return { ...r, items, fileHash, fileName };
}
module.exports = { parseInvoice };
