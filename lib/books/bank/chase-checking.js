// lib/books/bank/chase-checking.js  Chase Business Complete Checking PDF (text, no OCR). Works on the page lines from pdf-text.js.
// Keeps only the transaction lists (deposits and additions, withdrawals, fees); skips the summary, daily balances and the legal pages.
const { money, cleanDesc, MONTHS, iso, dateIn, reconcile, withHashes } = require('./common');

const AMT = /(-?\$?[\d,]*\.\d{2})$/;
function parsePeriod(all) {
    for (const l of all) {
        const m = l.match(/([A-Z][a-z]+) (\d{1,2}), (\d{4}) through ([A-Z][a-z]+) (\d{1,2}), (\d{4})/);
        if (m) return { start: iso(m[3], MONTHS[m[1].toLowerCase()], m[2]), end: iso(m[6], MONTHS[m[4].toLowerCase()], m[5]) };
    }
    return null;
}
/** ACH text ("Orig CO Name:Shopify Orig ID:... Descr:Transfer ...") down to "Shopify Transfer"; other rows keep their own text */
function niceDesc(raw) {
    let d = raw.replace(/^\d{2}\/\d{2}\s+/, '');
    const rt = d.match(/^Real Time Transfer Recd From .*? From: (.*?)(?: Ref:| Info:| Iid:|$)/i);
    if (rt) return cleanDesc(rt[1].trim() + ' Real Time Transfer');
    const co = d.match(/Orig CO Name:\s*(.*?)\s+(?:Orig ID:|Desc Date:|CO Entry)/i);
    if (co) {
        const descr = d.match(/Descr:\s*([A-Za-z]+)/i);
        const company = /^Amazon\.[A-Za-z0-9]+$/i.test(co[1].trim()) ? 'Amazon' : co[1].trim();
        return cleanDesc(`${company}${descr ? ' ' + descr[1] : ''}`);
    }
    return cleanDesc(d.replace(/Transaction#:\s*\d+/i, '').replace(/\s+Transaction#.*$/i, ''));
}
function parseChaseChecking(pages) {
    const all = pages.flat();
    const text = all.join('\n');
    const acct = text.match(/Account Number:\s*\S*?(\d{4})(?:\s|$)/);
    if (!acct) return { ok: false, error: 'This does not look like a Chase checking statement (no account number line).' };
    const period = parsePeriod(all);
    if (!period) return { ok: false, error: 'The statement period was not found.' };
    const bal = (label) => { const l = all.find((x) => x.startsWith(label)); const m = l && l.match(/(-?\$?[\d,]+\.\d{2})$/); return m ? money(m[1]) : null; };
    const opening = bal('Beginning Balance'), closing = bal('Ending Balance');
    if (opening === null || closing === null) return { ok: false, error: 'The opening or closing balance was not found.' };
    const summaryLine = (label) => { const l = all.find((x) => x.startsWith(label + ' ') && /\d/.test(x)); if (!l) return null; const m = l.match(/^\D+?\s(\d+)\s(-?\$?[\d,]+\.\d{2})$/); return m ? { count: Number(m[1]), cents: money(m[2]) } : null; };
    const sumDep = summaryLine('Deposits and Additions'), sumWd = summaryLine('Electronic Withdrawals'), sumFee = summaryLine('Fees');

    const rows = []; let section = null, cur = null;
    for (const raw of all) {
        const line = raw.trim();
        if (/^\*start\*/.test(line)) { const name = line.slice(7).toLowerCase(); section = /daily|summary|message|disclosure/.test(name) ? null : /deposit/.test(name) ? 'in' : /withdraw|fee|check|atm|debit/.test(name) ? 'out' : null; cur = null; continue; }
        if (/^\*end\*/.test(line)) { section = null; cur = null; continue; }
        if (!section) continue;
        if (/^(DATE DESCRIPTION AMOUNT|\(continued\)|DEPOSITS AND ADDITIONS|ELECTRONIC WITHDRAWALS|FEES|Total |Page \d+ of \d+|[A-Z][a-z]+ \d{1,2}, \d{4} through|Account Number:)/.test(line)) { if (/^Total |^Page /.test(line)) cur = null; continue; }
        const m = line.match(/^(\d{2}\/\d{2})\s+(.*)$/);
        if (m) {
            const a = m[2].match(AMT);
            if (!a) { cur = { mmdd: m[1], dir: section, text: m[2], cents: null }; rows.push(cur); continue; }
            cur = { mmdd: m[1], dir: section, text: m[2].slice(0, m[2].length - a[1].length).trim(), cents: money(a[1]) }; rows.push(cur); continue;
        }
        if (cur) { const a = line.match(AMT); if (cur.cents === null && a && !/:/.test(line.slice(-12))) { cur.cents = money(a[1]); cur.text += ' ' + line.slice(0, line.length - a[1].length).trim(); } else cur.text += ' ' + line; }
    }
    const bad = rows.find((r) => r.cents === null);
    if (bad) return { ok: false, error: `A transaction on ${bad.mmdd} has no amount I could read.` };
    const lines = rows.map((r) => ({ date: dateIn(r.mmdd, period.end), description: niceDesc(r.text), cents: r.dir === 'in' ? Math.abs(r.cents) : -Math.abs(r.cents) }));
    const sum = lines.reduce((s, l) => s + l.cents, 0);
    const extra = [];
    const cnt = (d) => rows.filter((r) => r.dir === d).length;
    if (sumDep) extra.push({ label: 'deposit lines counted', expected: sumDep.count * 100, got: cnt('in') * 100, ok: sumDep.count === cnt('in') });
    if (sumWd) extra.push({ label: 'withdrawal and fee lines counted', expected: (sumWd.count + (sumFee ? sumFee.count : 0)) * 100, got: cnt('out') * 100, ok: sumWd.count + (sumFee ? sumFee.count : 0) === cnt('out') });
    const acct4 = acct[1];
    return { ok: true, kind: 'chase_checking', accountLast4: acct4, periodStart: period.start, periodEnd: period.end, opening, closing, lines: withHashes(acct4, lines), reconciliation: reconcile({ label: 'opening + lines = closing', expected: closing, got: opening + sum, extra }) };
}
module.exports = { parseChaseChecking };
