// lib/books/bank/rules.js
// Vendor rules: which vendor, Schedule C category and flag a bank line gets. Most specific rule wins: an amount range beats no range, an account beats any account, a longer match text beats a shorter one, a newer rule beats an older one.
// Flags: business | cost_of_goods | personal | owner_transfer | card_payment | payout | review.  "Moves" (not income, not expense) = owner_transfer, card_payment, payout.
const FLAGS = ['business', 'cost_of_goods', 'personal', 'owner_transfer', 'card_payment', 'payout', 'review'];
const MOVES = ['owner_transfer', 'card_payment', 'payout'];
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

function ruleMatches(rule, line) {
    if (rule.active === false) return false;
    const t = norm(rule.match_text);
    if (!t || !norm(line.description).includes(t)) return false;
    if (rule.account_last4 && String(rule.account_last4) !== String(line.account_last4)) return false;
    const abs = Math.abs(Number(line.cents) || 0);
    if (rule.amount_min !== null && rule.amount_min !== undefined && rule.amount_min !== '' && abs < Math.round(Number(rule.amount_min) * 100)) return false;
    if (rule.amount_max !== null && rule.amount_max !== undefined && rule.amount_max !== '' && abs > Math.round(Number(rule.amount_max) * 100)) return false;
    return true;
}
const hasRange = (r) => (r.amount_min !== null && r.amount_min !== undefined && r.amount_min !== '') || (r.amount_max !== null && r.amount_max !== undefined && r.amount_max !== '');
const score = (r) => (hasRange(r) ? 100000 : 0) + (r.account_last4 ? 10000 : 0) + norm(r.match_text).length;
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
module.exports = { FLAGS, MOVES, norm, ruleMatches, bestRule, categorize, vendorKey };
