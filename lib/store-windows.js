// lib/store-windows.js
// The ONE list of times (America/New_York) when store writes must not happen. Shared by Currency Pricing (approve / undo),
// the approval queue (lib/approvals.js) and anything else that asks "may I write now?". Change the times here only.
// from is inclusive, to is exclusive, both in minutes after midnight Eastern: 14:00:00 is blocked, 15:00:00 is open.
const BLOCKED_WINDOWS = [
    { from: 8 * 60 + 50, to: 9 * 60 + 20, label: 'the 9:00 am Vendor Watcher run (8:50 to 9:20 am)' },
    { from: 14 * 60, to: 15 * 60, label: '2:00 to 3:00 pm' },
    { from: 15 * 60 + 15, to: 16 * 60 + 30, label: '3:15 to 4:30 pm' },
    { from: 19 * 60, to: 19 * 60 + 45, label: '7:00 to 7:45 pm' },
];

function easternParts(date) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(date);
    const g = (t) => Number(parts.find((p) => p.type === t).value);
    return { h: g('hour') % 24, m: g('minute'), s: g('second') };
}
function easternMinutes(date) { const p = easternParts(date); return p.h * 60 + p.m; }

/** { blocked, label, endsAt } for a Date. endsAt = the Date when the window ends (null when open). */
function blockedWindow(date) {
    const t = easternMinutes(date);
    const w = BLOCKED_WINDOWS.find((x) => t >= x.from && t < x.to);
    if (!w) return { blocked: false, label: '', endsAt: null };
    const p = easternParts(date);
    const msLeft = ((w.to - t) * 60 - p.s) * 1000 - (date.getTime() % 1000);   // minutes are whole inside one Eastern day; no window crosses the 2 am clock change
    return { blocked: true, label: w.label, endsAt: new Date(date.getTime() + msLeft), endsLabel: clockLabel(w.to) };
}
function clockLabel(mins) { const h = Math.floor(mins / 60), m = mins % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; }

module.exports = { BLOCKED_WINDOWS, blockedWindow, easternMinutes, clockLabel };
