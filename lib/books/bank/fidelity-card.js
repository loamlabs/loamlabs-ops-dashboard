// lib/books/bank/fidelity-card.js  Fidelity Rewards Visa (Elan) PDF, card 3007. Credits are marked "CR". Stored from Jerry's side (spending negative, payments and credits positive).
const { money, cleanDesc, reconcile, withHashes, iso } = require('./common');

/** the PDF text splits dates into pieces ("08 / 03", "20 26"); put them back together */
const fix = (l) => l.replace(/(\d{2}) ?\/ ?(\d{2}) ?\/ ?(\d{2}) (\d{2})\b/g, '$1/$2/$3$4').replace(/(\d{2}) ?\/ ?(\d{2})\b/g, '$1/$2').replace(/\s+/g, ' ').trim();

function parseFidelityCard(pages) {
    const all = pages.flat().map(fix);
    const text = all.join('\n');
    const acct = text.match(/Ending in : (\d{4})/);
    if (!acct) return { ok: false, error: 'This does not look like a Fidelity card statement (no "Ending in : nnnn").' };
    const od = text.match(/Open Date: (\d{2})\/(\d{2})\/(\d{4}) Closing Date: (\d{2})\/(\d{2})\/(\d{4})/);
    if (!od) return { ok: false, error: 'The statement dates were not found.' };
    const period = { start: iso(od[3], od[1], od[2]), end: iso(od[6], od[4], od[5]) };
    const owedAfter = (re) => { const m = text.match(re); return m ? (m[2] ? -money(m[1]) : money(m[1])) : null; };
    const prev = owedAfter(/Previous Balance [+-]? ?\$([\d,]+\.\d{2})( CR)?/);
    const next = owedAfter(/New Balance = \$([\d,]+\.\d{2})( CR)?/) ?? owedAfter(/New Balance \$([\d,]+\.\d{2})( CR)?/);
    if (prev === null || next === null) return { ok: false, error: 'The previous or new balance was not found.' };
    const yearOf = (mmdd) => { const m = Number(mmdd.slice(0, 2)); const ey = Number(period.end.slice(0, 4)), em = Number(period.end.slice(5, 7)); return iso(m > em ? ey - 1 : ey, m, Number(mmdd.slice(3))); };
    const lines = [];
    let on = false;
    for (const l of all) {
        if (/^JERRY S - \d{4}: /.test(l) || /^(Account )?(Payments and (Other )?Credits|Other Credits|Purchases and Other Debits|Account Fees|Fees( Charged)?|Interest Charged)$/.test(l)) { on = true; continue; }
        if (/^(TOTAL THIS PERIOD|Reward Points Summary)/.test(l)) continue;
        if (!on) continue;
        const m = l.match(/^(\d{2}\/\d{2}) (?:(\d{2}\/\d{2}) )?(\w{1,6}) (.*) \$([\d,]+\.\d{2})( CR)?$/);
        if (!m) continue;
        const cents = money(m[5]);
        lines.push({ date: yearOf(m[1]), description: cleanDesc(m[4]), cents: m[6] ? cents : -cents });
    }
    const sum = lines.reduce((s, x) => s + x.cents, 0);
    return { ok: true, kind: 'fidelity_card', accountLast4: acct[1], periodStart: period.start, periodEnd: period.end, opening: -prev, closing: -next, lines: withHashes(acct[1], lines), reconciliation: reconcile({ label: 'previous balance - payments and credits + purchases = new balance', expected: next, got: prev - sum }) };
}
module.exports = { parseFidelityCard };
