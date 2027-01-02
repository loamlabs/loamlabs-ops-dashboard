// lib/books/bank/rules.js
// Vendor rules: which vendor, Schedule C category and flag a bank line gets. Most specific rule wins: an amount range beats no range, an account beats any account, a longer match text beats a shorter one, a newer rule beats an older one.
// Flags: business | cost_of_goods | personal | owner_transfer | card_payment | payout | review.  "Moves" (not income, not expense) = owner_transfer, card_payment, payout.
const FLAGS = ['business', 'cost_of_goods', 'personal', 'owner_transfer', 'card_payment', 'payout', 'sales_tax_payment', 'sales_tax_refund', 'amazon_payout', 'service_income', 'review'];
// not expenses and not income: owner transfers, payments between own cards, Shopify payouts, and money to / from the sales tax department
const MOVES = ['owner_transfer', 'card_payment', 'payout', 'sales_tax_payment', 'sales_tax_refund', 'amazon_payout'];   // amazon_payout: a deposit of seller sales that are counted from the Amazon reports
const TAX_FLAGS = ['sales_tax_payment', 'sales_tax_refund'];
/** which way the money went: 'out' (debit, negative) or 'in' (credit, positive) */
const directionOf = (cents) => (Number(cents) < 0 ? 'out' : 'in');
/** the flags that make sense for a card of money out, and for a card of money in (the first is the default) */
const FLAGS_OUT = ['business', 'cost_of_goods', 'personal', 'owner_transfer', 'card_payment', 'sales_tax_payment'];
const FLAGS_IN = ['review', 'business', 'cost_of_goods', 'payout', 'owner_transfer', 'card_payment', 'sales_tax_refund', 'personal', 'amazon_payout', 'service_income'];
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

function ruleMatches(rule, line) {
    if (rule.active === false) return false;
    const t = norm(rule.match_text);
    if (!t || !norm(line.description).includes(t)) return false;
    if (rule.account_last4 && String(rule.account_last4) !== String(line.account_last4)) return false;
    if (rule.direction && rule.direction !== directionOf(line.cents)) return false;
    const abs = Math.abs(Number(line.cents) || 0);
    if (rule.amount_min !== null && rule.amount_min !== undefined && rule.amount_min !== '' && abs < Math.round(Number(rule.amount_min) * 100)) return false;
    if (rule.amount_max !== null && rule.amount_max !== undefined && rule.amount_max !== '' && abs > Math.round(Number(rule.amount_max) * 100)) return false;
    return true;
}
const hasRange = (r) => (r.amount_min !== null && r.amount_min !== undefined && r.amount_min !== '') || (r.amount_max !== null && r.amount_max !== undefined && r.amount_max !== '');
const score = (r) => (hasRange(r) ? 100000 : 0) + (r.account_last4 ? 10000 : 0) + (r.direction ? 5000 : 0) + norm(r.match_text).length;
function bestRule(rules, line) {
    let best = null;
    for (const r of rules || []) { if (!ruleMatches(r, line)) continue; if (!best || score(r) > score(best) || (score(r) === score(best) && Number(r.id) > Number(best.id))) best = r; }
    return best;
}
/**
 * @param line { account_last4, date, description, cents }   accounts: { [last4]: { business_until } }
 * @returns { vendor, category_id, flag, status: 'auto'|'review', note, rule_id }
 */
function categorize(line, rules, accounts = {}) {
    const r = bestRule(rules, line);
    if (!r) return { vendor: null, category_id: null, flag: 'review', status: 'review', note: null, rule_id: null };
    const flag = r.cost_of_goods ? 'cost_of_goods' : r.flag;
    const until = accounts[line.account_last4] && accounts[line.account_last4].business_until;
    if (until && String(line.date) > String(until) && (flag === 'business' || flag === 'cost_of_goods')) {
        // the old card stopped being reliably business: keep the guess as a note, but a person decides
        return { vendor: r.vendor || null, category_id: null, flag: 'review', status: 'review', note: `this card is not reliably business after ${until}; rule would have said ${flag}`, rule_id: r.id };
    }
    return { vendor: r.vendor || null, category_id: r.category_id || null, flag, status: 'auto', note: null, rule_id: r.id };
}
/**
 * The text that groups lines in the Review queue AND becomes the match text of an "always do this for this vendor" rule: the first three words of the description,
 * stopping at the first word with a digit (phone number, store number, reference) so every charge from the same vendor gets the same text.
 * It is always a piece of the real description, so the rule it makes matches the lines it came from.
 */
function vendorKey(description) {
    const words = norm(description).split(' ');
    const kept = [];
    for (const w of words) {
        if (kept.length === 3) break;
        if (/\d/.test(w) && kept.length > 0) break;
        if (/\d/.test(w)) continue;
        if (!/[A-Z]/.test(w)) { if (kept.length) break; continue; }
        kept.push(w);
    }
    const k = kept.join(' ');
    return k.length > 2 ? k : norm(description).slice(0, 20);
}
/**
 * A small grey hint under a review card when the text is obvious. It is NEVER applied by itself: a person chooses.
 * @returns { text, flag|null } or null
 */
function suggest({ description, cents, account_last4 }) {
    const d = norm(description);
    const dir = directionOf(cents);
    if (/CREDIT BALANCE REFUND/.test(d)) return { flag: 'card_payment', text: 'a card move or credit (the card company paying back a credit balance), not income' };
    if (/STATEMENT CREDIT/.test(d)) return { flag: 'card_payment', text: 'a card credit (rewards or a statement credit), not income' };
    if (/NYS DTF|SALES TAX/.test(d)) return { flag: dir === 'out' ? 'sales_tax_payment' : 'sales_tax_refund', text: dir === 'out' ? 'a payment to the sales tax department' : 'a refund from the sales tax department' };
    if (/AMAZON PAYMENTS|AMAZON\.COM REAL TIME/.test(d) && dir === 'in' && (account_last4 === undefined || account_last4 === null || String(account_last4) === '4924')) return { flag: 'amazon_payout', text: 'probably a payout from your own Amazon seller sales (choose Amazon sales payout and tick always; the sales come from the Amazon reports)' };
    if (/AMAZON/.test(d) && dir === 'in') return { flag: null, text: 'an Amazon deposit: it stays in review until you say what it is (a refund of a business purchase: pick that choice and link it to the order on the Amazon page; or something else)' };
    if (/ZELLE|VENMO/.test(d)) return { flag: null, text: 'a person-to-person payment: it needs your decision (who was it and what for)' };
    if (/PAYPAL/.test(d) && dir === 'in') return { flag: 'payout', text: 'probably a Shopify PayPal payout' };
    if (/PAYPAL/.test(d)) return { flag: null, text: 'a PayPal payment: it needs your decision' };
    return null;
}

module.exports = { TAX_FLAGS, FLAGS_OUT, FLAGS_IN, directionOf, suggest, FLAGS, MOVES, norm, ruleMatches, bestRule, categorize, vendorKey };
