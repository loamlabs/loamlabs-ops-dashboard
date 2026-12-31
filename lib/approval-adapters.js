// lib/approval-adapters.js
// The two kinds of thing Jerry approves from an email, as adapters for lib/approvals.js.
//   currency : one Currency Pricing proposal (item id = Shopify product id, s = the proposal key at the time of the email)
//   watcher  : one Vendor Watcher rule waiting for approval (item id = rule id, s = its review reason at the time of the email)
// Both re-check the item right before anything is written, and both use the SAME code path as the dashboard's own Approve button.
const { approve, ignoreProduct } = require('./currency-pricing-run');
const { groupItems } = require('./currency-pricing-run');

const money = (n) => '$' + Number(n).toFixed(2);

function currencyAdapter({ store, gql }) {
    return {
        async check(item) {
            const [state, config] = [await store.get('state'), await store.get('config')];
            const title = (config.products[item.id] || {}).title || (state.proposals[item.id] || {}).title || item.id;
            const pr = state.proposals[item.id];
            if (!pr) return { ok: false, title, lines: [], reason: 'no longer proposed (already approved, rejected, or the numbers moved)' };
            const lines = groupItems(pr.items).map((g) => `${g.n} variant${g.n === 1 ? '' : 's'}: ${money(g.old)} to ${money(g.new)} (${g.direction === 'lower' ? 'lower' : 'raise'})`);
            if (item.s && pr.key !== item.s) return { ok: false, title, lines, reason: 'changed since the email (new prices)' };
            return { ok: true, title, lines };
        },
        async apply(items, ctx) {
            const out = [];
            for (const it of items) {
                try { const r = await approve({ store, gql, productId: it.id, now: ctx.now, how: ctx.how }); out.push({ id: it.id, ok: !!r.ok, reason: r.ok ? null : r.error }); }
                catch (e) { out.push({ id: it.id, ok: false, reason: String(e.message).slice(0, 120) }); }
            }
            return out;
        },
    };
}

/** IGNORE a Currency Pricing proposal: same check as 'currency', but apply only records the ignore in the dashboard's storage (never calls Shopify; allowed in every window) */
function currencyIgnoreAdapter({ store }) {
    const base = currencyAdapter({ store, gql: null });
    return {
        writesStore: false,
        check: base.check,
        async apply(items, ctx) {
            const out = [];
            for (const it of items) {
                try { const r = await ignoreProduct({ store, productId: it.id, now: ctx.now, how: ctx.how }); out.push({ id: it.id, ok: !!r.ok, reason: r.ok ? null : r.error }); }
                catch (e) { out.push({ id: it.id, ok: false, reason: String(e.message).slice(0, 120) }); }
            }
            return out;
        },
    };
}

function watcherAdapter({ supabase, baseUrl, password, fetchImpl = globalThis.fetch }) {
    const read = async (ids) => { const { data, error } = await supabase.from('watcher_rules').select('id,title,needs_review,review_reason').in('id', ids); if (error) throw new Error('rule read failed'); return data || []; };
    return {
        async check(item) {
            const rows = await read([item.id]); const r = rows[0];
            if (!r) return { ok: false, title: String(item.id), lines: [], reason: 'the rule no longer exists' };
            const lines = r.review_reason ? [r.review_reason] : [];
            if (!r.needs_review) return { ok: false, title: r.title, lines, reason: 'no longer waiting for approval' };
            if (item.s && r.review_reason !== item.s) return { ok: false, title: r.title, lines, reason: 'changed since the email (' + (r.review_reason || 'no reason') + ')' };
            return { ok: true, title: r.title, lines };
        },
        async apply(items) {
            const ids = items.map((i) => i.id);
            // the same call the dashboard's Approve button makes: a selective sync of just these rules with force_approve
            const res = await fetchImpl(baseUrl + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': password }, body: JSON.stringify({ ruleIds: ids, force_approve: true }) });
            if (!res.ok) return ids.map((id) => ({ id, ok: false, reason: 'the sync answered ' + res.status }));
            const after = await read(ids); const still = new Set(after.filter((r) => r.needs_review).map((r) => String(r.id)));
            return ids.map((id) => (still.has(String(id)) ? { id, ok: false, reason: 'still waiting after the sync' } : { id, ok: true }));
        },
    };
}

/**
 * TEST kind: fake items kept only in storage (key approvalTest). Applying one writes NOTHING to Shopify or anywhere else, it only marks the fake item done.
 * Used on a preview deployment (APPROVE_TEST_MODE=1) to try the confirmation page, the queue and the cancel button safely.
 */
function testAdapter({ store }) {
    return {
        async check(item) {
            const t = await store.get('approvalTest'); const x = (t.items || {})[item.id];
            if (!x) return { ok: false, title: String(item.id), lines: [], reason: 'no longer there' };
            if (x.done) return { ok: false, title: x.title, lines: [x.line], reason: 'already approved' };
            if (item.s && x.s !== item.s) return { ok: false, title: x.title, lines: [x.line], reason: 'changed since the email' };
            return { ok: true, title: x.title, lines: [x.line] };
        },
        async apply(items, ctx) {
            const t = await store.get('approvalTest');
            const out = items.map((it) => { const x = (t.items || {})[it.id]; if (!x || x.done) return { id: it.id, ok: false, reason: 'not open' }; x.done = ctx.now.toISOString(); x.how = ctx.how; return { id: it.id, ok: true }; });
            await store.set('approvalTest', t); return out;
        },
        /** three fake items; returns the item list for a link */
        async make(now = new Date()) {
            const t = await store.get('approvalTest'); const stamp = now.getTime().toString(36); const items = [];
            for (let n = 1; n <= 3; n++) { const id = `test-${stamp}-${n}`; t.items[id] = { title: `TEST item ${n} (nothing is written anywhere)`, line: `fake price ${10 * n}.99 to ${10 * n + 5}.99`, s: 'v1', madeAt: now.toISOString(), done: null }; items.push({ id, s: 'v1' }); }
            for (const k of Object.keys(t.items).sort().slice(0, Math.max(0, Object.keys(t.items).length - 30))) delete t.items[k];
            await store.set('approvalTest', t); return items;
        },
    };
}

module.exports = { currencyAdapter, watcherAdapter, testAdapter, currencyIgnoreAdapter };
