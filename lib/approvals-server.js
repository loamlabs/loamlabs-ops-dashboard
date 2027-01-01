const { SHOPIFY_API_VERSION } = require('./shopify-api-version');
// lib/approvals-server.js
// Builds the real approvals object for the server (API routes and the daily jobs) from the environment. Plain CommonJS.
// Settings used (names only): APPROVE_LINK_SECRET (signs the email links), DASHBOARD_PASSWORD, CRON_SECRET, RESEND_API_KEY, REPORT_EMAIL,
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SHOPIFY_*, and DASHBOARD_BASE_URL (the address the email links open; falls back to the Vercel production address).
const { createSupabaseStore } = require('./currency-pricing-store');
const { createApprovals } = require('./approvals');
const { currencyAdapter, currencyIgnoreAdapter, watcherAdapter, testAdapter } = require('./approval-adapters');
const { makeGql } = require('./build-guard-shopify');
const { getShopifyToken } = require('./build-guard-run');

function baseUrlOf(env, req) {
    const set = String(env.DASHBOARD_BASE_URL || '').trim().replace(/\/+$/, '');
    if (set) return set;
    if (env.VERCEL_PROJECT_PRODUCTION_URL) return 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL;
    const host = req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host);
    return host ? 'https://' + String(host).split(',')[0].trim() : '';
}

function buildApprovals({ env = process.env, req = null, supabase = null, fetchImpl = globalThis.fetch } = {}) {
    const { createClient } = require('@supabase/supabase-js');
    const { Resend } = require('resend');
    const db = supabase || createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
    const store = createSupabaseStore(db);
    let gqlReal = null;
    const gql = async (...a) => { if (!gqlReal) gqlReal = makeGql(fetchImpl, env.SHOPIFY_SHOP_NAME, await getShopifyToken(fetchImpl, env), SHOPIFY_API_VERSION); return gqlReal(...a); };
    const baseUrl = baseUrlOf(env, req);
    const sendEmail = env.RESEND_API_KEY && env.REPORT_EMAIL
        ? async (subject, html) => { await new Resend(env.RESEND_API_KEY).emails.send({ from: 'Watcher <system@loamlabsusa.com>', to: env.REPORT_EMAIL, subject, html }); }
        : null;
    const approvals = createApprovals({
        store, secret: env.APPROVE_LINK_SECRET, sendEmail,
        adapters: { test: testAdapter({ store }), currency: currencyAdapter({ store, gql }), 'currency-ignore': currencyIgnoreAdapter({ store }), watcher: watcherAdapter({ supabase: db, baseUrl, password: String(env.DASHBOARD_PASSWORD || '').trim(), fetchImpl }) },
    });
    /** absolute link for the items of one email, or null (no secret, nothing to approve, storage trouble) */
    const linkFor = async (kind, items, now = new Date()) => { const l = await approvals.createLink(kind, items, now); return l && baseUrl ? baseUrl + l.path : null; };
    const testMode = String(env.APPROVE_TEST_MODE || '') === '1';
    /** test mode only: three fake items and a link for them (no email, no write anywhere) */
    const makeTestLink = async (now = new Date()) => { if (!testMode) return null; const items = await testAdapter({ store }).make(now); return linkFor('test', items, now); };
    return { approvals, store, gql, baseUrl, sendEmail, linkFor, testMode, makeTestLink };
}

module.exports = { buildApprovals, baseUrlOf };
