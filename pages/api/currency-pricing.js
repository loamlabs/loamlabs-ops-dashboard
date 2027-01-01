import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { createSupabaseStore } from '../../lib/currency-pricing-store';
import { blockedWindow } from '../../lib/store-windows';
import { addProduct, saveProduct, removeProduct, runCheck, approve, undo, ignoreProduct, unignoreProduct, getView } from '../../lib/currency-pricing-run';
import { makeGql } from '../../lib/build-guard-shopify';
import { getShopifyToken } from '../../lib/build-guard-run';
import { buildApprovals } from '../../lib/approvals-server';

// /api/currency-pricing   (dashboard password, or the cron secret for the daily check)
//   GET                      everything the Currency Pricing page shows. Reads storage only.
//   POST { action }          add | save | remove | check | approve | undo
// The only Shopify WRITE is in approve / undo (variant price), and both refuse inside the blocked store-write windows.
// { dryRun: true } on approve / undo runs every check and answers what would be written, without writing.
export default async function handler(req, res) {
    const auth = (req.headers['x-dashboard-auth'] || req.headers['x-loam-secret'] || '').trim();
    const okDash = auth && auth === process.env.DASHBOARD_PASSWORD?.trim();
    const okCron = auth && auth === process.env.CRON_SECRET?.trim();
    if (!okDash && !okCron) return res.status(401).json({ error: 'Unauthorized' });
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(500).json({ error: 'Storage settings are missing on the server.' });
    const store = createSupabaseStore(createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY));
    const now = new Date();
    try {
        if (req.method === 'GET') return res.status(200).json(await getView({ store, now }));
        if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
        const body = req.body || {};
        const action = String(body.action || '');
        if (okCron && !okDash && action !== 'check') return res.status(403).json({ error: 'The scheduled job may only run the check.' });
        await store.get('config');   // finds out whether the table exists
        if (store.missingTable) return res.status(409).json({ error: 'The storage table does not exist yet. Run CURRENCY_PRICING_TABLE.sql once in Supabase (SQL Editor).' });
        const gql = makeGql(fetch, process.env.SHOPIFY_SHOP_NAME, await getShopifyToken(fetch, process.env), SHOPIFY_API_VERSION);
        const productId = String(body.productId || '');
        let out;
        if (action === 'add') out = await addProduct({ store, gql, input: body.input, now });
        else if (action === 'save') out = await saveProduct({ store, gql, productId, patch: body.patch || {} });
        else if (action === 'remove') out = await removeProduct({ store, productId });
        else if (action === 'check') {
            // the page's "Check now" never emails; the scheduled job (cron secret, or sendEmail:true from it) does
            const mail = okCron && process.env.RESEND_API_KEY && process.env.REPORT_EMAIL
                ? async (subject, html) => { await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Watcher <system@loamlabsusa.com>', to: process.env.REPORT_EMAIL, subject, html }); }
                : null;
            let approveLink = null;
            if (mail && process.env.APPROVE_LINK_SECRET) { const b = buildApprovals({ env: process.env, req }); approveLink = async (items, kind = 'currency') => b.linkFor(kind, items, now); }
            out = { ok: true, summary: await runCheck({ store, gql, fetchFn: fetch, now, sendEmail: mail, approveLink }) };
        }
        else if (action === 'approve') {
            // inside a blocked window the approval is QUEUED (applied when the window ends, after the same checks), never refused
            if (body.dryRun !== true && blockedWindow(now).blocked) {
                const state = await store.get('state'); const pr = state.proposals[productId];
                if (!pr) out = { ok: false, error: 'There is no pending proposal for this product. Press Check now.' };
                else { const r = await buildApprovals({ env: process.env, req }).approvals.approveItems({ kind: 'currency', items: [{ id: productId, s: pr.key }], how: 'dashboard', now }); out = r.status === 'queued' ? { ok: true, queued: true, applyAt: r.applyAt, alreadyQueued: !!(r.queued[0] && r.queued[0].already) } : { ok: false, error: (r.skipped[0] && r.skipped[0].reason) || 'That did not work.' }; }
            } else out = await approve({ store, gql, productId, now, dryRun: body.dryRun === true });
        }
        else if (action === 'ignore') out = await ignoreProduct({ store, productId, now });   // records the ignore in storage only; never calls Shopify, so no window blocks it
        else if (action === 'unignore') out = await unignoreProduct({ store, productId, now });
        else if (action === 'undo') out = await undo({ store, gql, productId, now, dryRun: body.dryRun === true });
        else return res.status(400).json({ error: 'Unknown action.' });
        return res.status(out.ok ? 200 : (out.blocked ? 423 : 400)).json({ ...out, view: await getView({ store, now: new Date() }) });
    } catch (e) {
        return res.status(500).json({ error: 'Currency Pricing failed: ' + String(e.message).slice(0, 160) });
    }
}
