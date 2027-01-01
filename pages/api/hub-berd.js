import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
import { handleHubBerd } from '../../lib/hub-berd-api';
import { makeGql } from '../../lib/build-guard-shopify';
import { getShopifyToken } from '../../lib/build-guard-run';

// The Berd decision of ONE hub (custom.berd_compatible + custom.berd_note, product level). Shopify is written first, then that hub's rows in hubs.json (decision only).
// See lib/hub-berd-api.js. No Supabase. Writing needs BERD_WRITE_ENABLED=on; without it POST only previews.
export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const makeGqlFn = async () => makeGql(fetch, process.env.SHOPIFY_SHOP_NAME, await getShopifyToken(fetch, process.env), SHOPIFY_API_VERSION);
    const out = await handleHubBerd({ method: req.method, query: req.query || {}, body: req.body || {}, headers: req.headers, env: process.env, fetchFn: fetch, makeGqlFn });
    return res.status(out.status).json(out.body);
}
