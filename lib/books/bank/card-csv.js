// lib/books/bank/card-csv.js  Fidelity card 3007 CSV: Date, Transaction, Name, Memo, Amount (debits negative, credits positive).
// The Memo column holds long reference numbers and a name, so it is never stored; only date, name and amount are kept.
const { money, cleanDesc, withHashes } = require('./common');

function splitCsv(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((c) => c !== '')) rows.push(row); row = []; }
        else cur += ch;
    }
    row.push(cur); if (row.some((c) => c !== '')) rows.push(row);
    return rows;
}
function parseCardCsv(text, account) {
    const rows = splitCsv(String(text).replace(/^\uFEFF/, ''));
    if (!rows.length) return { ok: false, error: 'The file is empty.' };
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (n) => head.indexOf(n);
    if (col('date') < 0 || col('name') < 0 || col('amount') < 0) return { ok: false, error: 'This does not look like the card CSV. It needs the columns Date, Transaction, Name, Memo, Amount.' };
    const lines = [];
    for (const r of rows.slice(1)) {
        const date = (r[col('date')] || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: `A date in the file is not YYYY-MM-DD: "${date.slice(0, 20)}".` };
        lines.push({ date, description: cleanDesc(r[col('name')]), cents: money(r[col('amount')]) });
    }
    if (!lines.length) return { ok: false, error: 'The file has no transactions.' };
    const dates = lines.map((l) => l.date).sort();
    return { ok: true, kind: 'card_csv', accountLast4: account, periodStart: dates[0], periodEnd: dates[dates.length - 1], lines: withHashes(account, lines), opening: null, closing: null, reconciliation: { ok: true, none: true, checks: [], note: 'The CSV has no statement balances to check against; the PDF statement does.' } };
}
module.exports = { parseCardCsv, splitCsv };
