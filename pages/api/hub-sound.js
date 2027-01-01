import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
import { handleHubSound } from '../../lib/hub-sound-api';
import { makeGql } from '../../lib/build-guard-shopify';
import { getShopifyToken } from '../../lib/build-guard-run';

// The Hub Sound tab: the sound clip of each rear hub model (custom.hub_sound, hub_sound_source, hub_sound_not_needed on the main product). No Supabase.
// Reading is always on; changes need HUB_SOUND_WRITE_ENABLED=on (without it every POST answers "switched off" and writes nothing). See lib/hub-sound-api.js.
export const config = { api: { bodyParser: { sizeLimit: '100kb' } }, maxDuration: 30 };
export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const makeGqlFn = async () => {
        const raw = makeGql(fetch, process.env.SHOPIFY_SHOP_NAME, await getShopifyToken(fetch, process.env), SHOPIFY_API_VERSION);
        // the shared helper returns data and throws on errors; this tab wants { data, errors } so it can tell a missing permission from a failed request
        return async (query, variables) => { try { return { data: await raw(query, variables) }; } catch (e) { return { errors: [{ message: String(e.message) }] }; } };
    };
    const out = await handleHubSound({ method: req.method, body: req.body || {}, headers: req.headers, env: process.env, fetchFn: fetch, makeGqlFn });
    return res.status(out.status).json(out.body);
}
