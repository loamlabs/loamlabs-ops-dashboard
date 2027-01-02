// lib/books/util.js
// Small shared helpers for the Books tab. Money is handled as integer CENTS inside every sum; never floats.
// Dates: an order belongs to the month it was created in New York (America/New_York), not UTC.

/** "12.34" | 12.34 | "$1,234.50" | null -> integer cents (0 for junk). Rounds half away from zero. */
function toCents(v) {
    if (v === null || v === undefined || v === '') return 0;
    const s = String(v).replace(/[$,\s]/g, '');
    if (!/^-?\d*\.?\d+$/.test(s)) return 0;
    const neg = s.startsWith('-');
    const [whole, frac = ''] = s.replace('-', '').split('.');
    const f3 = (frac + '000').slice(0, 3);
    let cents = Number(whole || '0') * 100 + Number(f3.slice(0, 2));
    if (Number(f3[2]) >= 5) cents += 1;
    return neg ? -cents : cents;
}
/** integer cents -> "1234.50" (no currency sign, for CSV and for numeric columns) */
function centsToStr(c) {
    const n = Math.round(Number(c) || 0);
    const sign = n < 0 ? '-' : '';
    const a = Math.abs(n);
    return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}
/** cents -> "$1,234.50" for screens */
function fmtMoney(c) {
    const n = Math.round(Number(c) || 0);
    const a = Math.abs(n);
    const whole = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${n < 0 ? '-' : ''}$${whole}.${String(a % 100).padStart(2, '0')}`;
}
/** A unit cost can have 4 decimals ($0.6300, $1.2500). Returned as a number of 1/10000 dollars (integer). */
function toMills(v) {
    if (v === null || v === undefined || v === '') return null;
    const s = String(v).replace(/[$,\s]/g, '');
    if (!/^-?\d*\.?\d+$/.test(s)) return null;
    return Math.round(Number(s) * 10000);
}
/** line cost in cents = unit cost (1/10000 dollar) x quantity / 100, rounded once per line */
function lineCostCents(unitMills, qty) {
    if (unitMills === null || unitMills === undefined) return 0;
    return Math.round((unitMills * qty) / 100);
}
const millsToStr = (m) => (m === null || m === undefined ? '' : (m / 10000).toFixed(4));

const NY = 'America/New_York';
/** ISO instant -> "YYYY-MM-DD" in New York time */
function nyDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: NY, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const g = (t) => p.find((x) => x.type === t).value;
    return `${g('year')}-${g('month')}-${g('day')}`;
}
const monthOf = (dateStr) => String(dateStr || '').slice(0, 7);
/** minutes after midnight in New York */
function nyMinutes(date) {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: NY, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(date);
    return (Number(p.find((x) => x.type === 'hour').value) % 24) * 60 + Number(p.find((x) => x.type === 'minute').value);
}
/** The one quiet window (Jerry): 8:50 to 9:20 am New York. Sync never runs inside it. */
function inQuietWindow(date) { const m = nyMinutes(date); return m >= 8 * 60 + 50 && m < 9 * 60 + 20; }

/** "gid://shopify/Order/123" -> 123 (number); junk -> null */
function gidNum(gid) { const m = String(gid || '').match(/(\d+)$/); return m ? Number(m[1]) : null; }

/** CSV cell */
function csvCell(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(header, rows) {
    return [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

/** a small CSV reader: quoted cells, doubled quotes, commas and line breaks inside quotes. Returns an array of rows (arrays of strings). */
function parseCsv(text) {
    const rows = []; let row = [], cur = '', q = false; const t = String(text).replace(/^\uFEFF/, '');
    for (let i = 0; i < t.length; i++) {
        const ch = t[i];
        if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cur); cur = ''; }
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
        else cur += ch;
    }
    row.push(cur); if (row.some((x) => x !== '')) rows.push(row);
    return rows;
}

module.exports = { parseCsv, toCents, centsToStr, fmtMoney, toMills, lineCostCents, millsToStr, nyDate, monthOf, nyMinutes, inQuietWindow, gidNum, csvCell, toCsv, NY };
