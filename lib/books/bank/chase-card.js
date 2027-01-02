// lib/books/bank/chase-card.js  Chase Ink / Visa card PDF (card 3576). Purchases come as positive numbers and payments as negative; stored from Jerry's side (spending negative).
const { money, cleanDesc, reconcile, withHashes, dateIn, iso } = require('./common');

function parseChaseCard(pages) {
    const all = pages.flat();
    const text = all.join('\n');
    const acct = text.match(/Account Number:\s*XXXX XXXX XXXX (\d{4})/);
    if (!acct) return { ok: false, error: 'This does not look like a Chase card statement (no "Account Number: XXXX XXXX XXXX nnnn" line).' };
    const oc = text.match(/Opening\/Closing Date\s+(\d{2})\/(\d{2})\/(\d{2}) - (\d{2})\/(\d{2})\/(\d{2})/);
    if (!oc) return { ok: false, error: 'The statement dates were not found.' };
    const period = { start: iso(2000 + Number(oc[3]), oc[1], oc[2]), end: iso(2000 + Number(oc[6]), oc[4], oc[5]) };
    const bal = (label) => { const l = all.find((x) => x.startsWith(label) && /\$[\d,]+\.\d{2}$/.test(x)); const m = l && l.match(/(-?\+?\$[\d,]+\.\d{2})$/); return m ? money(m[1].replace('+', '')) : null; };
    const prev = bal('Previous Balance'), next = bal('New Balance');
    if (prev === null || next === null) return { ok: false, error: 'The previous or new balance was not found.' };
    const lines = [];
    let on = false;
    for (const l of all) {
        if (/^ACCOUNT ACCOUNT ACTIVITY ACTIVITY|^ACCOUNT ACTIVITY/.test(l)) { on = true; continue; }
        if (!on) continue;
        if (/^(TRANSACTIONS THIS CYCLE|2026 Totals|20\d\d Totals|INTEREST CHARGES|INTEREST INTEREST)/.test(l)) { on = false; continue; }
        const m = l.match(/^(\d{2}\/\d{2})\s+(.*?)\s+(-?[\d,]*\.\d{2})$/);
        if (m) lines.push({ date: dateIn(m[1], period.end), description: cleanDesc(m[2]), cents: -money(m[3]) });
    }
    const sum = lines.reduce((s, x) => s + x.cents, 0);
    // balance owed: previous - signed lines (payments are positive, purchases negative) = new balance
    return { ok: true, kind: 'chase_card', accountLast4: acct[1], periodStart: period.start, periodEnd: period.end, opening: -prev, closing: -next, lines: withHashes(acct[1], lines), reconciliation: reconcile({ label: 'previous balance - payments + purchases = new balance', expected: next, got: prev - sum }) };
}
module.exports = { parseChaseCard };
