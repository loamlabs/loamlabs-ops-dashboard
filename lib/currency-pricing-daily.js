const { SHOPIFY_API_VERSION } = require('./shopify-api-version');
// lib/currency-pricing-daily.js
// The daily Currency Pricing check, started at the end of the scheduled full Vendor Watcher run in pages/api/sync.js (same schedule, no new cron).
// It reads the exchange rate and the store prices, refreshes the proposals, and sends at most one email. It never writes to Shopify.
const { createSupabaseStore } = require('./currency-pricing-store');
const { runCheck } = require('./currency-pricing-run');
const { makeGql } = require('./build-guard-shopify');
const { getShopifyToken } = require('./build-guard-run');

async function runDailyCurrencyCheck(env = process.env, fetchFn = fetch) {
    const { createClient } = require('@supabase/supabase-js');   // loaded here so the pure helper below can be tested without the packages
    const { Resend } = require('resend');
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return { skipped: 'storage settings are missing' };
    const store = createSupabaseStore(createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY));
    const config = await store.get('config');
    if (store.missingTable) return { skipped: 'the storage table does not exist yet (CURRENCY_PRICING_TABLE.sql)' };
    if (Object.keys(config.products).length === 0) return { skipped: 'no products on the Currency Pricing page' };
    const gql = makeGql(fetchFn, env.SHOPIFY_SHOP_NAME, await getShopifyToken(fetchFn, env), SHOPIFY_API_VERSION);
    const sendEmail = env.RESEND_API_KEY && env.REPORT_EMAIL
        ? async (subject, html) => { await new Resend(env.RESEND_API_KEY).emails.send({ from: 'Watcher <system@loamlabsusa.com>', to: env.REPORT_EMAIL, subject, html }); }
        : null;
    let approveLink = null;
    if (sendEmail && env.APPROVE_LINK_SECRET) { const { buildApprovals } = require('./approvals-server'); const b = buildApprovals({ env, supabase: null, fetchImpl: fetchFn }); approveLink = async (items, kind = 'currency') => b.linkFor(kind, items, new Date()); }
    return runCheck({ store, gql, fetchFn, now: new Date(), sendEmail, approveLink });
}

/**
 * true only for the scheduled full Watcher run: called with the cron secret, not for one vendor / product / chosen rows,
 * and with enough of the 300 s function time left (the check needs a few seconds).
 */
function isScheduledFullRun(req, env, elapsedMs) {
    const secret = String((req.headers && req.headers['x-loam-secret']) || '').trim();
    if (!secret || secret !== String(env.CRON_SECRET || '').trim()) return false;
    const q = req.query || {}, b = req.body || {};
    if (q.vendor || q.productId || q.id || b.productId || (Array.isArray(b.ruleIds) && b.ruleIds.length)) return false;
    return elapsedMs < 280000;
}

module.exports = { runDailyCurrencyCheck, isScheduledFullRun };
