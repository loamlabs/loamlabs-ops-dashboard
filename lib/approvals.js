// lib/approvals.js
// "Approve all" links and the queue of approvals made inside a blocked store-write window.
// Everything outside comes in as a parameter (store, adapters, sendEmail, secret), so the tests run with fakes.
//
// An ADAPTER is one kind of thing Jerry approves ('currency' = a Currency Pricing proposal of one product, 'watcher' = one Vendor Watcher rule):
//   check(item, ctx)  -> { ok: boolean, reason?: string, title: string, lines: string[] }   item = { id, s }; s = snapshot string from the email; ok:false = changed since
//   apply(items, ctx) -> [{ id, ok, reason? }]                                              does the real write; only ever called outside the blocked windows
//   writesStore: false (optional)                                                         the adapter never writes to the store (for example 'currency-ignore'), so a blocked window does not queue it
// Store key "approvals": { links: {id: {kind, items, exp, createdAt}}, used: {id: {at, result}}, queue: [...], log: [...] }.
const T = require('./approve-token');
const W = require('./store-windows');

const CAP = { queue: 500, log: 500, links: 200 };
const DAY = 86400000;
const clone = (v) => JSON.parse(JSON.stringify(v));
const newId = () => require('crypto').randomBytes(9).toString('base64url');

function createApprovals({ store, secret, adapters, sendEmail = null, ttlMs = T.DEFAULT_TTL_MS }) {
    const load = async () => { const a = await store.get('approvals'); return { links: a.links || {}, used: a.used || {}, queue: a.queue || [], log: a.log || [] }; };
    const save = async (a) => { a.queue = a.queue.slice(-CAP.queue); a.log = a.log.slice(-CAP.log); await store.set('approvals', a); };
    const adapter = (kind) => { const x = adapters[kind]; if (!x) throw new Error('unknown approval kind ' + kind); return x; };
    const logLine = (a, now, who, how, kind, itemId, title, outcome, extra) => a.log.push({ at: now.toISOString(), who, how, kind, itemId, title, outcome, ...(extra || {}) });

    /** make a signed link for the items listed in one email. items = [{ id, s }]. Returns { token, path } or null when there is no secret / nothing to approve. */
    async function createLink(kind, items, now = new Date()) {
        if (!secret || !items || items.length === 0) return null;
        adapter(kind);
        const a = await load(); const id = T.newLinkId();
        const exp = now.getTime() + ttlMs;
        for (const [k, l] of Object.entries(a.links)) if (l.exp < now.getTime() - 7 * DAY) { delete a.links[k]; delete a.used[k]; }
        const keys = Object.keys(a.links); if (keys.length >= CAP.links) delete a.links[keys.sort((x, y) => a.links[x].exp - a.links[y].exp)[0]];
        a.links[id] = { kind, items: items.map((i) => ({ id: String(i.id), s: i.s === undefined ? null : i.s })), exp, createdAt: now.toISOString() };
        await save(a);
        const token = T.signToken({ secret, id, kind, items: a.links[id].items, now, ttlMs });
        return { token, path: '/approve?t=' + encodeURIComponent(token), count: items.length };
    }

    /** verify a token against the stored list; never approves anything */
    async function open(token, now) {
        const t = T.readToken({ secret, token, now });
        if (!t.ok) return { status: t.reason === 'expired' ? 'expired' : 'bad' };
        const a = await load(); const link = a.links[t.id];
        if (!link || link.kind !== t.kind || T.itemsHash(link.kind, link.items) !== t.hash) return { status: 'bad' };
        if (a.used[t.id]) return { status: 'used', result: a.used[t.id].result || null, at: a.used[t.id].at };
        return { status: 'ready', a, link, id: t.id };
    }

    /** what the confirmation page shows: every item, current vs proposed, nothing is changed */
    async function preview(token, now = new Date()) {
        const o = await open(token, now);
        if (o.status !== 'ready') return { status: o.status, result: o.result };
        const items = []; for (const it of o.link.items) { const c = await adapter(o.link.kind).check(it, { now }); items.push({ id: it.id, ok: !!c.ok, title: c.title, lines: c.lines || [], reason: c.ok ? null : (c.reason || 'changed') }); }
        const w = adapter(o.link.kind).writesStore === false ? { blocked: false } : W.blockedWindow(now);
        return { status: 'ready', kind: o.link.kind, items, willApply: items.filter((i) => i.ok).length, blocked: w.blocked ? { label: w.label, endsLabel: w.endsLabel } : null };
    }

    /** core: approve a list of items now, or queue them when the window is blocked. Checks every item first. */
    async function approveItems({ kind, items, how, who = 'Jerry', now = new Date() }) {
        const a = await load(); const ad = adapter(kind); const w = ad.writesStore === false ? { blocked: false } : W.blockedWindow(now);
        const good = [], skipped = [];
        for (const it of items) { const c = await ad.check(it, { now }); if (c.ok) good.push({ it, title: c.title }); else { skipped.push({ id: it.id, title: c.title || it.id, reason: c.reason || 'changed' }); logLine(a, now, who, how, kind, it.id, c.title, 'skipped', { reason: c.reason || 'changed' }); } }
        if (w.blocked) {
            const queued = [];
            for (const g of good) {
                if (a.queue.some((q) => q.status === 'queued' && q.kind === kind && q.itemId === g.it.id)) { queued.push({ id: g.it.id, title: g.title, already: true }); continue; }   // a second click does not queue twice
                a.queue.push({ id: newId(), kind, itemId: g.it.id, s: g.it.s === undefined ? null : g.it.s, title: g.title, approvedAt: now.toISOString(), how, who, status: 'queued' });
                logLine(a, now, who, how, kind, g.it.id, g.title, 'queued'); queued.push({ id: g.it.id, title: g.title });
            }
            await save(a);
            return { status: 'queued', kind, queued, skipped, applyAt: w.endsLabel, window: w.label };
        }
        const applied = [];
        const res = good.length ? await ad.apply(good.map((g) => g.it), { now, how }) : [];
        const byId = new Map(res.map((r) => [String(r.id), r]));
        for (const g of good) { const r = byId.get(String(g.it.id)) || { ok: false, reason: 'no answer' }; if (r.ok) { applied.push({ id: g.it.id, title: g.title }); logLine(a, now, who, how, kind, g.it.id, g.title, 'applied'); } else { skipped.push({ id: g.it.id, title: g.title, reason: r.reason || 'failed' }); logLine(a, now, who, how, kind, g.it.id, g.title, 'failed', { reason: r.reason || 'failed' }); } }
        await save(a);
        return { status: 'applied', kind, applied, skipped };
    }

    /** the POST behind "Confirm approve all": single use. */
    async function confirm(token, now = new Date()) {
        const o = await open(token, now);
        if (o.status !== 'ready') return { status: o.status, result: o.result };
        o.a.used[o.id] = { at: now.toISOString(), result: null };   // burnt FIRST: a second click or a replay can never approve twice
        await save(o.a);
        let result;
        try { result = await approveItems({ kind: o.link.kind, items: o.link.items, how: o.link.kind === 'currency-ignore' ? 'email ignore-all' : 'email approve-all', now }); }
        catch (e) { result = { status: 'error', error: String(e.message).slice(0, 160) }; }
        const a = await load(); a.used[o.id] = { at: now.toISOString(), result: slim(result) }; await save(a);
        return result;
    }

    async function cancel(queueId, now = new Date()) {
        const a = await load(); const q = a.queue.find((x) => x.id === queueId);
        if (!q) return { ok: false, error: 'That queued approval is not there.' };
        if (q.status !== 'queued') return { ok: false, error: `It is already ${q.status}.` };
        q.status = 'cancelled'; q.doneAt = now.toISOString(); logLine(a, now, 'Jerry', 'dashboard', q.kind, q.itemId, q.title, 'cancelled');
        await save(a); return { ok: true };
    }

    /** apply what is queued, only when no window is blocked. Sends one short email only when something was skipped. */
    async function processQueue(now = new Date()) {
        const w = W.blockedWindow(now);
        if (w.blocked) return { ran: false, reason: 'blocked', endsLabel: w.endsLabel };
        const a = await load(); const waiting = a.queue.filter((q) => q.status === 'queued');
        if (waiting.length === 0) return { ran: true, applied: 0, skipped: 0 };
        let applied = 0, skipped = 0; const notes = [];
        for (const kind of [...new Set(waiting.map((q) => q.kind))]) {
            const ad = adapter(kind); const mine = waiting.filter((q) => q.kind === kind); const good = [];
            for (const q of mine) { const c = await ad.check({ id: q.itemId, s: q.s }, { now }); if (c.ok) good.push(q); else { q.status = 'skipped'; q.reason = c.reason || 'changed'; q.doneAt = now.toISOString(); skipped++; notes.push(`${q.title || q.itemId}: ${q.reason}`); logLine(a, now, q.who, 'queued', kind, q.itemId, q.title, 'skipped', { reason: q.reason }); } }
            const res = good.length ? await ad.apply(good.map((q) => ({ id: q.itemId, s: q.s })), { now, how: 'queued approval' }) : [];
            const byId = new Map(res.map((r) => [String(r.id), r]));
            for (const q of good) { const r = byId.get(String(q.itemId)) || { ok: false, reason: 'no answer' }; q.doneAt = now.toISOString(); if (r.ok) { q.status = 'applied'; applied++; logLine(a, now, q.who, 'queued', kind, q.itemId, q.title, 'applied'); } else { q.status = 'skipped'; q.reason = r.reason || 'failed'; skipped++; notes.push(`${q.title || q.itemId}: ${q.reason}`); logLine(a, now, q.who, 'queued', kind, q.itemId, q.title, 'failed', { reason: q.reason }); } }
        }
        await save(a);
        let emailed = false;
        if (skipped > 0 && sendEmail) { try { await sendEmail(`Queued approvals: ${applied} applied, ${skipped} skipped`, `<div style="font-family:sans-serif"><p>Queued approvals: ${applied} applied, ${skipped} skipped.</p><ul>${notes.map((n) => `<li>${String(n).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('')}</ul></div>`); emailed = true; } catch (e) { /* the result stays in the dashboard */ } }
        return { ran: true, applied, skipped, emailed };
    }

    async function queueView(now = new Date()) {
        const a = await load(); const w = W.blockedWindow(now);
        return { queued: a.queue.filter((q) => q.status === 'queued'), recent: a.queue.filter((q) => q.status !== 'queued').slice(-20).reverse(), window: { blocked: w.blocked, label: w.label, endsLabel: w.endsLabel || null } };
    }

    return { createLink, preview, confirm, approveItems, cancel, processQueue, queueView };
}
const slim = (r) => { const c = clone(r); return c; };

/** the email button: a plain link in a table cell (works in every mail program). url is absolute. */
function approveAllButtonHtml(url, n, ignoreUrl = null) {
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const ignoreCell = ignoreUrl ? `<td style="width:12px"></td><td style="background:#52525b;border-radius:8px"><a href="${esc(ignoreUrl)}" target="_blank" style="display:inline-block;padding:12px 22px;color:#fff;font-weight:bold;font-family:sans-serif;text-decoration:none">Ignore all (${n})</a></td>` : '';
    const ignoreText = ignoreUrl ? ` Ignore all leaves the store prices as they are and stops these proposals for 30 days; it also lists the items first and does nothing until you press Confirm.` : '';
    return `<table role="presentation" style="margin:14px 0"><tr><td style="background:#16a34a;border-radius:8px"><a href="${esc(url)}" target="_blank" style="display:inline-block;padding:12px 22px;color:#fff;font-weight:bold;font-family:sans-serif;text-decoration:none">Approve all (${n})</a></td>${ignoreCell}</tr></table><p style="font-size:12px;color:#666;font-family:sans-serif">The button opens a page that lists these ${n} item${n === 1 ? '' : 's'} first. Nothing is approved until you press Confirm there.${ignoreText} Each link works once and expires in 72 hours.</p>`;
}

module.exports = { createApprovals, approveAllButtonHtml, CAP };
