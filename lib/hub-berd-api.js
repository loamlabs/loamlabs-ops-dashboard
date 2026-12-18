// lib/hub-berd-api.js
// The server side of the Berd decision dialog (pages/api/hub-berd.js is a thin wrapper). No Supabase. Shopify first, then ONE library commit of that hub's rows.
//   GET  ?productId=<id>                      current values from Shopify (+ whether an undo exists, whether writing is switched on)
//   POST { action:'apply', productId, decision, code, text }   one edit
//   POST { action:'undo',  productId }                          put the old values of the newest logged edit back
// Writing needs BERD_WRITE_ENABLED=on on the server; otherwise POST answers with a preview and writes nothing (like the rim push).
const { readFile, saveFiles, updateListFile } = require('./components-store');
const B = require('./berd-decision');

const LOG_NAME = 'berd-log';   // component-data/berd-log.json in the calculator repository: never served by the calculator API (it reads only the four component files)
const READ = `query($id: ID!) { product(id: $id) { id title status tags
  bc: metafield(namespace: "custom", key: "berd_compatible") { value }
  bn: metafield(namespace: "custom", key: "berd_note") { value }
  variants(first: 250) { pageInfo { hasNextPage } nodes { id title bc: metafield(namespace: "custom", key: "berd_compatible") { value } } } } }`;
const SET = `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }`;
const DEL = `mutation($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { field message } } }`;
const gidOf = (id) => `gid://shopify/Product/${String(id).replace(/\D/g, '')}`;
const num = (id) => String(id || '').split('/').pop();

function shopifyAdapter(gql) {
    return {
        async read(productId) {
            const d = await gql(READ, { id: gidOf(productId) });
            const p = d && d.product;
            if (!p) return { found: false };
            return {
                found: true, title: p.title, status: p.status, isHub: Array.isArray(p.tags) && p.tags.includes('component:hub'),
                decision: p.bc ? p.bc.value : '', note: p.bn ? p.bn.value : '',
                variants: p.variants.nodes.map((v) => ({ id: num(v.id), title: v.title, value: v.bc ? v.bc.value : '' })), moreVariants: !!p.variants.pageInfo.hasNextPage,
            };
        },
        async set(productId, items) {
            const d = await gql(SET, { m: items.map((i) => ({ ownerId: gidOf(productId), namespace: 'custom', key: i.key, type: 'single_line_text_field', value: i.value })) });
            const ue = d.metafieldsSet.userErrors; if (ue.length) throw new Error(ue[0].message);
        },
        async del(productId, keys) {
            const d = await gql(DEL, { m: keys.map((k) => ({ ownerId: gidOf(productId), namespace: 'custom', key: k })) });
            const ue = d.metafieldsDelete.userErrors; if (ue.length) throw new Error(ue[0].message);
        },
    };
}

function libraryAdapter({ fetchFn, repo, pat }) {
    return {
        async save(productId, decision, title = '') {
            const f = await readFile({ fetchFn, repo, pat, name: 'hubs' });
            if (!f.ok) return { saved: false, error: f.error };
            const mine = B.rowsOfProduct(f.data, productId);
            if (!mine.length) return { saved: false, skipped: true, error: 'This hub has no rows in the library, so there is nothing to mirror.' };
            const { rows, changed } = B.applyDecisionToRows(f.data, productId, decision);
            if (!changed) return { saved: true, unchanged: true, sha: f.sha, rows: 0 };
            const out = await saveFiles({ fetchFn, repo, pat, changes: { hubs: rows }, baseShas: { hubs: f.sha }, allowLocked: true,
                messageOverride: `Dashboard: Berd decision ${decision || 'cleared'} on ${String(title).slice(0, 80)} (${changed} rows, hubs.json)` });
            if (out.status !== 200) return { saved: false, error: out.body && out.body.error };
            return { saved: true, sha: out.body.written && out.body.written.hubs && out.body.written.hubs.sha, rows: changed };
        },
    };
}

function logAdapter({ fetchFn, repo, pat }) {
    return {
        async append(entry) {
            const out = await updateListFile({ fetchFn, repo, pat, name: LOG_NAME, mutate: (list) => list.concat([entry]).slice(-500), message: `Dashboard: Berd decision log (${entry.kind} ${entry.new && entry.new.decision || 'cleared'})` });
            if (out.status !== 200) throw new Error('could not write the Berd log; nothing was written to Shopify');
        },
        async read() { const f = await readFile({ fetchFn, repo, pat, name: LOG_NAME, allowMissing: true }); return f.ok ? f.data : []; },
    };
}

/**
 * @param {object} p { method, query, body, headers, env, fetchFn, gql | makeGqlFn } gql(query, variables) is injected for tests; in the API file makeGqlFn builds it from the Shopify settings
 * @returns {Promise<{status:number, body:object}>}
 */
async function handleHubBerd({ method, query = {}, body = {}, headers = {}, env, fetchFn = fetch, gql = null, makeGqlFn = null }) {
    if (String(headers['x-dashboard-auth'] || '').trim() !== String(env.DASHBOARD_PASSWORD || '').trim() || !env.DASHBOARD_PASSWORD) return { status: 401, body: { error: 'Unauthorized' } };
    const repo = env.GITHUB_COMPONENTS_REPO, pat = env.GITHUB_COMPONENTS_PAT;
    if (!repo || !pat) return { status: 500, body: { error: 'GitHub credentials missing from environment variables.' } };
    const enabled = env.BERD_WRITE_ENABLED === 'on';
    const log = logAdapter({ fetchFn, repo, pat }), library = libraryAdapter({ fetchFn, repo, pat });
    try {
        const shopify = shopifyAdapter(gql || await makeGqlFn());   // the Shopify token is asked for only after the password has been checked
        if (method === 'GET') {
            const productId = String(query.productId || '').replace(/\D/g, '');
            if (!productId) return { status: 400, body: { error: 'productId is required.' } };
            const cur = await shopify.read(productId);
            if (!cur.found) return { status: 404, body: { error: 'Shopify has no product with this id.' } };
            const p = B.parseNote(cur.note);
            const logList = await log.read();
            return { status: 200, body: { productId, title: cur.title, isHub: cur.isHub, decision: cur.decision || '', note: cur.note || '', code: p.code, text: p.text, overrides: B.variantOverrides(cur.variants, String(cur.decision || '').toLowerCase()).length,
                enabled, canUndo: !!B.planUndo(logList, productId), decisions: B.DECISIONS, codes: B.CODES.map((c) => ({ code: c, label: B.CODE_LABELS[c] })) } };
        }
        if (method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
        const productId = String(body.productId || '').replace(/\D/g, '');
        if (!productId) return { status: 400, body: { error: 'productId is required.' } };
        const action = String(body.action || 'apply');
        let input = { decision: body.decision, code: body.code, text: body.text }, kind = 'edit';
        if (action === 'undo') {
            const u = B.planUndo(await log.read(), productId);
            if (!u) return { status: 404, body: { error: 'No logged Berd edit for this hub.' } };
            input = u.input; kind = 'undo';
        } else if (action !== 'apply') return { status: 400, body: { error: 'Unknown action.' } };
        const out = await B.executeEdit({ productId, input, enabled, shopify, log, library, kind });
        return { status: out.ok ? 200 : (out.switchedOff ? 200 : 422), body: { ...out, enabled } };
    } catch (e) {
        return { status: 500, body: { error: String(e && e.message || e).slice(0, 160) } };
    }
}

module.exports = { handleHubBerd, shopifyAdapter, libraryAdapter, logAdapter, LOG_NAME };
