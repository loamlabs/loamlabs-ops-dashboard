import { buildApprovals } from '../../lib/approvals-server';

// /api/approvals   (dashboard password; the cron secret may only run the queue)
//   GET                       queued approvals + recent results + whether a blocked window is on. Also applies the queue when no window is blocked.
//   POST { action: 'preview', token }    what an "Approve all" link would approve (changes nothing)
//   POST { action: 'confirm', token }    the one real approval: single use, re-checks every item, queues it inside a blocked window
//   POST { action: 'approve', kind, items: [{ id, s }] }   the dashboard's own approve (Watcher rules); queued inside a blocked window
//   POST { action: 'cancel', id }        cancel a queued approval before it applies
//   POST { action: 'run' }               apply the queue now if no window is blocked (cron job, or the dashboard)
// A GET never approves anything (mail programs open links by themselves): the email link only opens the /approve page, which asks first.
export const maxDuration = 300;   // approving Watcher rules runs the selective sync
export default async function handler(req, res) {
    const auth = String(req.headers['x-dashboard-auth'] || req.headers['x-loam-secret'] || '').trim();
    const okDash = auth && auth === String(process.env.DASHBOARD_PASSWORD || '').trim();
    const okCron = auth && auth === String(process.env.CRON_SECRET || '').trim();
    if (!okDash && !okCron) return res.status(401).json({ error: 'Unauthorized' });
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'Storage settings are missing on the server.' });
    const now = new Date();
    try {
        const { approvals, store, testMode, makeTestLink } = buildApprovals({ env: process.env, req });
        if (req.method === 'GET') {
            if (!okDash) return res.status(403).json({ error: 'Dashboard sign-in needed.' });
            await approvals.processQueue(now);
            return res.status(200).json({ ok: true, ...(await approvals.queueView(now)), linksReady: !!process.env.APPROVE_LINK_SECRET, testMode });
        }
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const body = req.body || {}, action = String(body.action || '');
        if (action === 'run') return res.status(200).json({ ok: true, ...(await approvals.processQueue(now)) });
        if (!okDash) return res.status(403).json({ error: 'Dashboard sign-in needed.' });
        await store.get('approvals');
        if (store.missingTable) return res.status(409).json({ error: 'The storage table does not exist yet. Run CURRENCY_PRICING_TABLE.sql once in Supabase (SQL Editor).' });
        if (action === 'preview') return res.status(200).json({ ok: true, ...(await approvals.preview(String(body.token || ''), now)) });
        if (action === 'confirm') return res.status(200).json({ ok: true, ...(await approvals.confirm(String(body.token || ''), now)) });
        if (action === 'make-test') { const url = await makeTestLink(now); return url ? res.status(200).json({ ok: true, url }) : res.status(403).json({ error: 'Test mode is off here (APPROVE_TEST_MODE) or the link secret is missing.' }); }
        if (action === 'cancel') return res.status(200).json(await approvals.cancel(String(body.id || ''), now));
        if (action === 'approve') {
            const kind = String(body.kind || ''); const items = Array.isArray(body.items) ? body.items.slice(0, 200).map((i) => ({ id: String(i.id), s: i.s === undefined ? null : i.s })) : [];
            if (!['currency', 'watcher', ...(testMode ? ['test'] : [])].includes(kind) || items.length === 0) return res.status(400).json({ error: 'Nothing to approve.' });
            return res.status(200).json({ ok: true, ...(await approvals.approveItems({ kind, items, how: 'dashboard', now })) });
        }
        return res.status(400).json({ error: 'Unknown action.' });
    } catch (e) {
        return res.status(500).json({ error: 'Approvals failed: ' + String(e.message).slice(0, 160) });
    }
}
