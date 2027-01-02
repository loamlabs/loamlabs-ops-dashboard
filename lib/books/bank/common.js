// lib/books/bank/common.js  shared bits of the statement parsers. Money is integer cents; signed from Jerry's side: money in is positive, money out is negative.
const { toCents } = require('../util');
const crypto = require('crypto');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const money = (s) => toCents(String(s).replace(/[$\s]/g, ''));
/** keep a description short and free of long numbers: collapse spaces, mask any run of 9 or more digits to its last 4 */
const cleanDesc = (s) => String(s || '').replace(/\s+/g, ' ').replace(/\d{9,}/g, (m) => '#'.repeat(5) + m.slice(-4)).trim().slice(0, 160);
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** "MM/DD" with a statement that ends on endDate ("YYYY-MM-DD") -> ISO date. A month later than the end month belongs to the year before (a December line on a January statement). */
function dateIn(mmdd, endIso) {
    const [m, d] = mmdd.split('/').map(Number);
    const ey = Number(endIso.slice(0, 4)), em = Number(endIso.slice(5, 7));
    return iso(m > em ? ey - 1 : ey, m, d);
}
/** reconcile: expected closing (cents) against what the lines add up to */
function reconcile({ label, expected, got, extra = [] }) {
    const checks = [{ label, expected, got, ok: expected === got }, ...extra];
    const ok = checks.every((c) => c.ok);
    return { ok, checks, note: ok ? 'balances agree' : checks.filter((c) => !c.ok).map((c) => `${c.label}: statement says ${(c.expected / 100).toFixed(2)}, lines give ${(c.got / 100).toFixed(2)}`).join('; ') };
}
/** hash of one line for de-duplication. occ = which repeat of an identical line this is within its source, so two genuine identical charges are both kept. */
function lineHash(account, date, cents, desc, occ) {
    return sha256(Buffer.from(`${account}|${date}|${cents}|${String(desc).toUpperCase().replace(/\s+/g, ' ').trim()}|${occ}`)).slice(0, 40);
}
/** add dedupe hashes to parsed lines */
function withHashes(account, lines) {
    const seen = {};
    return lines.map((l) => { const k = `${l.date}|${l.cents}|${String(l.description).toUpperCase().replace(/\s+/g, ' ').trim()}`; seen[k] = (seen[k] || 0) + 1; return { ...l, hash: lineHash(account, l.date, l.cents, l.description, seen[k]) }; });
}
module.exports = { sha256, money, cleanDesc, MONTHS, iso, dateIn, reconcile, withHashes, lineHash };
