import { createBooksStoreFromEnv } from '../../lib/books/store';
import { handle } from '../../lib/books/handler';
import { withRetry } from '../../lib/books/gql';
import { makeGql } from '../../lib/build-guard-shopify';
import { getShopifyToken } from '../../lib/build-guard-run';

export const config = { api: { bodyParser: { sizeLimit: '100kb' } }, maxDuration: 60 };

// /api/books  (Books tab: Shopify sync, costs, sales tax ledger, monthly sales). Logic lives in lib/books/handler.js.
// Login: dashboard password, or the cron secret for the daily sync. Shopify is read only.
export default async function books(req, res) {
    let store;
    try { store = createBooksStoreFromEnv(process.env); } catch (e) { return res.status(500).json({ error: e.message }); }
    const out = await handle({
        method: req.method, query: req.query || {}, body: req.body || {}, headers: req.headers, env: process.env, store,
        makeGql: async () => withRetry(makeGql(fetch, process.env.SHOPIFY_SHOP_NAME, await getShopifyToken(fetch, process.env))),
    });
    if (out.csv !== undefined) {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${out.filename || 'books.csv'}"`);
        return res.status(out.status).send(out.csv);
    }
    return res.status(out.status).json(out.json);
}
