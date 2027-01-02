// lib/books/choice.js
// A wheel line's variant title is its option values joined with " / " (for example "DT 350 / Aero Blade - BLACK / XDR").
// The cost of a wheelset depends on the hub and the spokes; the freehub (driver: XDR, HG, Microspline ...) changes the price very little and is ignored when lines are grouped.
// The freehub segment is found by the option NAME when it is known (Freehub, Freehub Driver, Driver, Free hub ...) and otherwise by its value. "Centerlock" is a rotor mount, not a freehub.
const NAME_RE = /free\s*-?\s*hub|^driver$|\bdriver\b|cassette\s*body/i;
const VALUE_RE = /^(xdr|xd|xd-r|xdr-r|hg|hg-r|hg\d{1,2}|hg\d{1,2}-r|ms|ms-r|micro\s*-?\s*spline|sram\s*xdr?|campy(\s*n3w)?|campagnolo(\s*n3w)?|n3w|shimano(\s*hg\d{0,2})?|shimano road|shimano 11s?|hg\s*11)$/i;

const segmentsOf = (variantTitle) => String(variantTitle || '').split(' / ').map((s) => s.trim()).filter((s) => s !== '');
/** indexes of the freehub segments. optionNames (same order as the segments) is used when it fits; otherwise the value decides. */
function freehubIndexes(segments, optionNames) {
    if (Array.isArray(optionNames) && optionNames.length === segments.length) {
        const byName = optionNames.map((n, i) => (NAME_RE.test(String(n)) ? i : -1)).filter((i) => i >= 0);
        if (byName.length) return byName;
    }
    return segments.map((s, i) => (VALUE_RE.test(s) ? i : -1)).filter((i) => i >= 0);
}
/** the group choice of a line: its options without the freehub (unless keepFreehub). "" when there are no options. */
function choiceOf(variantTitle, optionNames, { keepFreehub = false } = {}) {
    const seg = segmentsOf(variantTitle);
    const drop = keepFreehub ? [] : freehubIndexes(seg, optionNames);
    const kept = seg.filter((_, i) => !drop.includes(i));
    return { key: kept.join(' / ').toLowerCase(), label: kept.join(' / '), hadFreehub: drop.length > 0, freehub: drop.map((i) => seg[i]).join(' / ') };
}
/** both keys a saved rule may carry: without the freehub (the usual rule) and the full title (a rule made after "split by freehub") */
const choiceKeys = (variantTitle, optionNames) => ({ ignoring: choiceOf(variantTitle, optionNames).key, full: String(variantTitle || '').trim().toLowerCase() });
module.exports = { segmentsOf, freehubIndexes, choiceOf, choiceKeys, NAME_RE, VALUE_RE };
