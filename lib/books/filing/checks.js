// lib/books/filing/checks.js
// The "Filing check": read-only checks A to G on filed bank lines, H on what is still in Review, I before/after totals.
// It only READS and suggests. Nothing is applied here; the page's Apply button goes through the normal line edit path.
// Line shape (CSV audit or database): { id, date, account, description, amount (dollars, negative = money out), vendor, category (name), flag, status }
const { vendorKey, norm } = require('../bank/rules');

const COGS = 'Purchases for resale / cost of goods';
const PERSONAL = 'Personal (not business)';
const OWNER = 'Owner draw / contribution (not P&L)';
const cents = (l) => Math.round(Number(l.amount) * 100);
const dirOf = (l) => (cents(l) < 0 ? 'out' : 'in');
const money = (c) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const filedAs = (l) => (l.flag === 'review' ? 'in Review' : `${l.flag}${l.category ? ' / ' + l.category : ''}${l.status === 'confirmed' ? ' (by hand)' : ''}`);
const SPEND = ['business', 'cost_of_goods'];
const GENERIC = /\b(ZELLE|VENMO|PAYPAL|CASH APP|CHECK)\b/;

/** Public, generic known answers only. Vendor-specific answers (personal items, named suppliers) are private: they live in books_settings key filing_known and are passed in as `known`.
 *  Shape: { re (RegExp, or a string pattern when loaded from settings), dir ('out'|'in'|null), amount (exact dollars, optional), flag, category, label, confidence, note, accounts } */
const KNOWN = [
    { re: /\b(RESTAURANT|TST\*|PIZZA|CAFE|DINER|GRILL|TACO|PUB )/, flag: 'personal', label: 'restaurant', confidence: 'sure' },
    { re: /AMAZON PAYMENTS|AMAZON\.COM REAL TIME/, dir: 'in', flag: 'amazon_payout', label: 'Amazon seller payout' },
    { re: /SHOPIFY/, dir: 'in', flag: 'payout', label: 'Shopify payout', accounts: ['4924'] },
    { re: /NYS DTF|NYS SALES TAX/, dir: 'out', flag: 'sales_tax_payment', label: 'sales tax payment' },
    { re: /PAYMENT TO CHASE CARD|PAYMENT THANK YOU|PAYMENT: THANK YOU|PAYMENT MADE BY ACCOUNT/, flag: 'card_payment', label: 'card payment' },
];
/** settings rows (JSON) -> the same shape */
const fromSettings = (rows) => (Array.isArray(rows) ? rows : []).filter((r) => r && r.pattern).map((r) => { let re = null; try { re = new RegExp(String(r.pattern), 'i'); } catch (e) { return null; } return { re, dir: r.dir || null, amount: r.amount, flag: r.flag, category: r.category, label: r.label || r.pattern, confidence: r.confidence, note: r.note, accounts: r.accounts, check: r.check || null, vendor: r.vendor || null, lineNote: r.line_note || null }; }).filter(Boolean);

const mkFinding = (check, l, extra) => ({ check, key: `${check}:${l.id}${extra.keySuffix || ''}`, ids: [l.id], date: l.date, account: l.account, description: String(l.description).slice(0, 70), amount: cents(l), direction: dirOf(l), filedAs: filedAs(l), suggest: null, reason: '', confidence: 'ask', ...extra });

function knownFor0(l, known = KNOWN) {
    const d = norm(l.description);
    for (const k of known) {
        if (!k.re.test(d)) continue;
        if (k.dir && k.dir !== dirOf(l)) continue;
        if (k.amount !== undefined && Math.abs(Number(l.amount) - k.amount) > 0.005 && Math.abs(Math.abs(Number(l.amount)) - Math.abs(k.amount)) > 0.005) continue;
        if (k.accounts && !k.accounts.includes(String(l.account))) continue;
        return k;
    }
    return null;
}
const catFor = (k, l) => (k.flag === 'personal' ? PERSONAL : k.flag === 'cost_of_goods' ? COGS : k.flag === 'business' ? (k.category || (l.flag === 'business' && l.category && l.category !== PERSONAL ? l.category : null)) : null);

function runChecks({ lines, dismissed = [], onlyChecks = null, known: extra = [], outsideCards = [] }) {
    const knownI = extra.filter((k) => k.check === 'I');            // check I: answers that are applied together (same database answers, matched by text)
    const known = extra.filter((k) => k.check !== 'I').concat(KNOWN);   // private answers first
    const knownFor = (l) => knownFor0(l, known);
    const hidden = new Set(dismissed);
    const L = lines.filter((l) => Number.isFinite(Number(l.amount)));
    const filed = L.filter((l) => l.flag !== 'review');
    const F = { A: [], B: [], C: [], D: [], E: [], F: [], G: [], H: [], I: [] };
    const push = (c, f) => { if (!hidden.has(f.key)) F[c].push(f); };

    // A. direction mismatches
    for (const l of filed) {
        const dir = dirOf(l);
        if (dir === 'in' && SPEND.includes(l.flag) && String(l.account) === '4924') {   // on a card, money in filed as an expense is a refund of a purchase (the design); in checking it is suspicious
            const k = knownFor(l);
            push('A', mkFinding('A', l, { suggest: k ? { flag: k.flag, category: catFor(k, l) } : { flag: 'review', category: null }, confidence: k ? 'sure' : 'ask', reason: `money IN filed as ${l.flag === 'business' ? 'a business expense' : 'cost of goods'}. If it is a refund of a purchase keep it (it reduces the category); otherwise it is not an expense${k ? ` (${k.label})` : ''}.` }));
        } else if (dir === 'out' && ['payout', 'amazon_payout', 'sales_tax_refund'].includes(l.flag)) {
            push('A', mkFinding('A', l, { suggest: { flag: 'review', category: null }, confidence: 'ask', reason: `money OUT filed as ${l.flag}; payouts and refunds only come in.` }));
        } else if (dir === 'out' && l.flag === 'owner_transfer' && /CONTRIBUTION|FROM CHK/.test(norm(l.description))) {
            push('A', mkFinding('A', l, { confidence: 'ask', reason: 'money OUT filed as an owner transfer but the text looks like money coming from you.' }));
        } else if (dir === 'in' && l.flag === 'sales_tax_payment') {
            push('A', mkFinding('A', l, { suggest: { flag: 'sales_tax_refund', category: null }, confidence: 'sure', reason: 'money IN filed as a sales tax payment; a refund from the department is the sales tax refund flag.' }));
        }
    }
    // B. same vendor filed in different ways (same direction, money out, not moves)
    const byV = {};
    for (const l of filed) { if (!SPEND.concat(['personal']).includes(l.flag)) continue; const k = vendorKey(l.description) + '|' + dirOf(l); (byV[k] = byV[k] || []).push(l); }
    for (const [k, arr] of Object.entries(byV)) {
        if (/^BERD/.test(k)) continue;   // the $50 TRUDI fee and the spoke purchases are filed by different rules on purpose (see E)
        const combos = {}; arr.forEach((l) => { const c = `${l.flag}|${l.category || ''}`; (combos[c] = combos[c] || []).push(l); });
        const keys = Object.keys(combos); if (keys.length < 2) continue;
        const majority = keys.sort((a, b) => combos[b].length - combos[a].length)[0];
        const [mf, mc] = majority.split('|');
        for (const c of keys.slice(1)) for (const l of combos[c]) push('B', mkFinding('B', l, { suggest: mf === 'review' ? null : { flag: mf, category: mc || null }, confidence: 'ask', reason: `${arr.length} lines from "${k.split('|')[0]}": ${combos[majority].length} filed as ${mf}${mc ? ' / ' + mc : ''}, this one differently.` }));
    }
    // C. business / cost of goods without a fitting category
    const OKCATS = { business: (c) => c && c !== PERSONAL && c !== COGS && c !== OWNER, cost_of_goods: (c) => c === COGS, personal: (c) => !c || c === PERSONAL };
    for (const l of filed) {
        if (!OKCATS[l.flag]) continue;
        if (OKCATS[l.flag](l.category)) continue;
        const k = knownFor(l);
        if (l.flag === 'business' && l.category === COGS) {
            // the category says cost of goods but the flag says business expense: Spending counts the two in different tables
            const askV = GENERIC.test(norm(l.description)) && !k;   // generic payment text: could be anything
            push('C', mkFinding('C', l, { suggest: { flag: 'cost_of_goods', category: COGS }, confidence: askV || dirOf(l) === 'in' ? 'ask' : 'sure', reason: `the flag says business expense but the category is "${COGS}". One of the two is wrong${askV ? ' (ask: the text is generic, so it could be something else)' : '; the category suggests cost of goods'}.` }));
            continue;
        }
        push('C', mkFinding('C', l, { suggest: k && k.flag === l.flag ? { flag: l.flag, category: catFor(k, l) } : null, confidence: 'ask', reason: l.category ? `filed as ${l.flag} but the category "${l.category}" does not fit` : `filed as ${l.flag} with no category` }));
    }
    // D. owner transfers and card payment pairs
    for (const l of filed.filter((x) => x.flag === 'owner_transfer')) {
        const d = norm(l.description), out = dirOf(l) === 'out';
        const transferish = /TRANSFER|ONLINE|XFER|ZELLE|ACH|CHK|SAV/.test(d);
        if (!transferish) push('D', mkFinding('D', l, { confidence: 'ask', reason: 'filed as an owner transfer but the text does not look like a transfer; it may be a purchase.' }));
        else if (out && /FROM (CHK|SAV)|CONTRIBUTION/.test(d)) push('D', mkFinding('D', l, { confidence: 'ask', reason: 'money out but the text says "from".' }));
        else if (!out && /TO (CHK|SAV)/.test(d)) push('D', mkFinding('D', l, { confidence: 'ask', reason: 'money in but the text says "to".' }));
    }
    const cps = filed.filter((l) => l.flag === 'card_payment');
    const used = new Set();
    const day = (s) => new Date(s + 'T00:00:00Z').getTime() / 864e5;
    for (const o of cps.filter((l) => dirOf(l) === 'out')) {
        const m = cps.find((i) => !used.has(i) && i !== o && dirOf(i) === 'in' && cents(i) === -cents(o) && String(i.account) !== String(o.account) && Math.abs(day(i.date) - day(o.date)) <= 7);
        if (m) { used.add(m); used.add(o); }
    }
    for (const l of cps) if (!used.has(l) && !(dirOf(l) === 'in' && outsideCards.map(String).includes(String(l.account)))) push('D', mkFinding('D', l, { confidence: 'ask', reason: `card payment with no matching ${dirOf(l) === 'out' ? 'IN on a card' : 'OUT of checking'} (same amount within 7 days). ${dirOf(l) === 'in' ? 'If it is a card credit or rewards, it is not a payment.' : 'The card statement for that month may be missing.'}` }));
    // E. known answers filed differently
    for (const l of filed) {
        const k = knownFor(l);
        if (!k || k.flag === l.flag) { if (!(k && k.flag === 'business' && l.flag === 'business' && k.category && l.category !== k.category)) continue; }
        if (k.flag === 'personal' && l.flag === 'personal') continue;
        push('E', mkFinding('E', l, { suggest: { flag: k.flag, category: catFor(k, l) }, confidence: k.confidence || (k.flag === 'business' && !catFor(k, l) ? 'ask' : 'sure'), reason: `your answer: ${k.label} is ${k.flag.replace(/_/g, ' ')}${k.note ? '. ' + k.note : ''}.` }));
    }
    // F. possible duplicates
    const dup = {};
    for (const l of L) (dup[`${l.date}|${l.account}|${l.amount}|${norm(l.description)}`] = dup[`${l.date}|${l.account}|${l.amount}|${norm(l.description)}`] || []).push(l);
    for (const arr of Object.values(dup)) if (arr.length > 1) arr.slice(1).forEach((l) => push('F', mkFinding('F', l, { confidence: 'ask', reason: `${arr.length} lines with the same date, account, amount and text. Two real charges look like this too (for example two identical fees).` })));
    // G. big lines filed loosely; generic text always filed one way
    for (const l of filed) {
        if (Math.abs(cents(l)) <= 50000) continue;
        if ((l.flag === 'business' && (!l.category || l.category === 'Other expenses')) || (l.flag === 'business' && l.status === 'confirmed' && !l.category)) push('G', mkFinding('G', l, { confidence: 'ask', reason: `over $500 filed as ${l.category || 'business without a category'}; worth a second look.` }));
    }
    const gen = {};
    for (const l of filed) { const m = norm(l.description).match(GENERIC); if (m && l.status === 'auto') (gen[m[1] + '|' + l.flag] = gen[m[1] + '|' + l.flag] || []).push(l); }
    for (const [k, arr] of Object.entries(gen)) arr.forEach((l) => push('G', mkFinding('G', l, { keySuffix: '', confidence: 'ask', reason: `"${k.split('|')[0]}" is generic text, and a rule filed ${arr.length} line${arr.length > 1 ? 's' : ''} like it as ${k.split('|')[1]}. It can be different people or purposes each time.` })));
    // I. Jerry's last answers: every line (filed or in Review) that a check-I answer covers and that is not yet filed that way
    if (knownI.length) for (const l of L) {
        const k = knownFor0(l, knownI); if (!k) continue;
        const okFlag = l.flag === k.flag;
        const okCat = !(k.flag === 'business') || !k.category || l.category === k.category;
        if (okFlag && okCat) continue;
        push('I', mkFinding('I', l, { suggest: { flag: k.flag, category: catFor(k, l), vendor: k.vendor || null, note: k.lineNote || null }, confidence: k.confidence || 'sure', reason: `your answer: ${k.label}. It is filed as ${filedAs(l)}.` }));
    }
    // H. still in Review
    const groups = {};
    for (const l of L.filter((x) => x.flag === 'review')) { const k = vendorKey(l.description) + '|' + dirOf(l); (groups[k] = groups[k] || []).push(l); }
    for (const [k, arr] of Object.entries(groups)) {
        const l0 = arr[0], d = norm(l0.description), dir = dirOf(l0);
        const kn = knownFor(l0);
        let s = null, conf = 'ask', why = 'could be business or personal';
        if (kn) { s = { flag: kn.flag, category: catFor(kn, l0) }; conf = kn.confidence || 'sure'; why = `your answer: ${kn.label}`; if (kn.flag === 'business' && !s.category) { conf = 'ask'; why += ' (pick the category)'; } }
        else if (/CREDIT BALANCE REFUND|STATEMENT CREDIT/.test(d)) { s = { flag: 'card_payment', category: null }; conf = 'sure'; why = 'a card credit or reward, not income or an expense'; }
        else if (/^SHOPIFY/.test(d) && dir === 'out') { s = { flag: 'business', category: 'Software and web hosting' }; conf = 'sure'; why = 'Shopify subscription / app / fee charges are a business cost (category is a best guess)'; }
        else if (/CHARITY|DONATION|GIVING/.test(d)) { s = { flag: 'personal', category: PERSONAL }; conf = 'sure'; why = 'a charitable gift is personal on this return'; }
        else if (/PAYPAL TRANSFER/.test(d) && dir === 'in') { s = { flag: 'payout', category: null }; conf = 'ask'; why = 'probably a Shopify PayPal payout, but PayPal can also be a personal transfer'; }
        else if (/^(UPS|FEDEX)|USPS|PIRATE SHIP/.test(d)) { s = { flag: 'business', category: 'Shipping and postage' }; why = 'shipping; business unless it was a personal parcel'; }
        else if (/CASH REDEMPTION/.test(d)) { s = { flag: 'personal', category: PERSONAL }; why = 'a card rewards cash-out; not business income'; }
        push('H', { check: 'H', key: `H:${k}`, ids: arr.map((x) => x.id), date: arr[0].date, account: [...new Set(arr.map((x) => x.account))].join(' '), description: `${k.split('|')[0]} (${arr.length} line${arr.length > 1 ? 's' : ''})`, amount: arr.reduce((s2, x) => s2 + cents(x), 0), direction: dir, filedAs: 'in Review', suggest: s, confidence: conf, reason: why });
    }
    const inE = new Set(F.E.flatMap((f) => f.ids));
    F.C = F.C.filter((f) => !f.ids.some((i) => inE.has(i)));   // a line already named in E is shown there once
    const out = { findings: F, counts: Object.fromEntries(Object.entries(F).map(([k, v]) => [k, { n: v.length, cents: v.reduce((s, f) => s + Math.abs(f.amount), 0) }])) };
    out.totals = beforeAfter(L, F);
    return onlyChecks ? { ...out, findings: Object.fromEntries(onlyChecks.map((c) => [c, F[c]])) } : out;
}

/** I. totals by flag (money out counts positive, money in negative, so a refund reduces it), before and if every "sure" suggestion were applied */
function beforeAfter(L, F) {
    const sure = new Map();
    for (const c of Object.keys(F)) for (const f of F[c]) if (f.confidence === 'sure' && f.suggest && f.suggest.flag) for (const id of f.ids) sure.set(id, f.suggest.flag);
    const FL = ['business', 'cost_of_goods', 'personal', 'owner_transfer', 'payout', 'amazon_payout', 'service_income', 'card_payment', 'sales_tax_payment', 'sales_tax_refund', 'review'];
    const mk = () => Object.fromEntries(FL.map((f) => [f, 0]));
    const before = mk(), after = mk();
    for (const l of L) { const v = -cents(l); before[l.flag] = (before[l.flag] || 0) + v; const nf = sure.get(l.id) || l.flag; after[nf] = (after[nf] || 0) + v; }
    return { before, after, diff: Object.fromEntries(FL.map((f) => [f, after[f] - before[f]])), changed: sure.size };
}
const knownFor = (l) => knownFor0(l, KNOWN);
module.exports = { runChecks, beforeAfter, knownFor, fromSettings, KNOWN, money, dirOf, cents, COGS, PERSONAL, OWNER };
