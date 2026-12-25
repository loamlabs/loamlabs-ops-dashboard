// lib/approve-token.js
// Signed "Approve all" links. The token holds only { j: link id, k: kind, e: expiry, h: hash of the item list }, signed with HMAC-SHA256.
// The item list itself is kept on the server (lib/approvals.js, key "approvals"), so a long list never makes a long link.
// A token proves: we made it, it has not expired, and the stored list is the list it was made for (a changed or swapped list fails the hash).
// Secret: env APPROVE_LINK_SECRET (set by Jerry in Vercel; never printed or stored in code).
const crypto = require('crypto');

const DEFAULT_TTL_MS = 72 * 3600 * 1000;
const b64 = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

/** hash of the item list: same ids and same snapshot strings = same hash, order does not matter */
function itemsHash(kind, items) {
    const rows = (items || []).map((i) => `${i.id}\u0001${i.s === undefined || i.s === null ? '' : i.s}`).sort();
    return crypto.createHash('sha256').update(kind + '\u0002' + rows.join('\u0003')).digest('base64url');
}
const newLinkId = () => crypto.randomBytes(12).toString('base64url');

function signToken({ secret, id, kind, items, now = new Date(), ttlMs = DEFAULT_TTL_MS }) {
    if (!secret) throw new Error('no link secret');
    const payload = b64(JSON.stringify({ j: id, k: kind, e: now.getTime() + ttlMs, h: itemsHash(kind, items) }));
    return payload + '.' + hmac(secret, payload);
}

/** { ok: true, id, kind, exp, hash } or { ok: false, reason: 'missing' | 'bad' | 'expired' } */
function readToken({ secret, token, now = new Date() }) {
    if (!secret || typeof token !== 'string' || token.length > 600 || !token.includes('.')) return { ok: false, reason: 'bad' };
    const [payload, sig] = token.split('.');
    const want = hmac(secret, payload);
    const a = Buffer.from(sig || ''), b = Buffer.from(want);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'bad' };
    let p; try { p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (e) { return { ok: false, reason: 'bad' }; }
    if (!p || !p.j || !p.k || !p.h || !Number.isFinite(p.e)) return { ok: false, reason: 'bad' };
    if (now.getTime() > p.e) return { ok: false, reason: 'expired', id: p.j, kind: p.k };
    return { ok: true, id: p.j, kind: p.k, exp: p.e, hash: p.h };
}

module.exports = { DEFAULT_TTL_MS, itemsHash, newLinkId, signToken, readToken };
