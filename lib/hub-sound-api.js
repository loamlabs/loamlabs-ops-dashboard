// lib/hub-sound-api.js
// The server side of the Hub Sound tab (pages/api/hub-sound.js is a thin wrapper). No Supabase. The hub list comes from the Component library file (GitHub) and ONE batched Shopify read.
//   GET                                  -> { rows, counts, enabled, fieldsReady, missingFields, urlReadable, canUpload, scopes }
//   POST { action:'define' }             create the three metafield definitions that are missing
//   POST { action:'stage', productId, filename, size, mime }   a staged upload target (the browser sends the file straight to it)
//   POST { action:'attach', productId, resourceUrl, filename, source, confirmReplace }   file record + the three fields
//   POST { action:'copy', productId (the source), targets:[ids], confirmReplace }   point each target at the SAME file and copy the Mine / Borrowed mark; nothing is uploaded again
//   POST { action:'source', productId, source }   mine / borrowed
//   POST { action:'not_needed', productId, value } true / false
//   POST { action:'remove', productId }  clear the clip and its mark (the file stays in Shopify Files; harmless)
// Writing needs HUB_SOUND_WRITE_ENABLED=on on the server; otherwise every POST answers { switchedOff: true } and writes nothing (nothing is even staged).
const { readFile } = require('./components-store');
const H = require('./hub-sound');

const POSITION = 'Variant Metafield: custom.wheel_spec_position [single_line_text_field]';
const gidOf = (id) => `gid://shopify/Product/${String(id).replace(/\D/g, '')}`;
const num = (id) => String(id || '').split('/').pop();

/** product ids of the library's rear hubs (not retired): the same file and the same rows the Component library tab shows */
function rearProductIds(rows) {
    const ids = new Set();
    for (const r of rows || []) {
        if (r[POSITION] !== 'Rear' || String(r.Status || '').toLowerCase() === 'retired') continue;
        const id = String(r.shopify_product_id || '').replace(/\D/g, ''); if (id) ids.add(id);
    }
    return [...ids];
}

const productFields = (withUrl) => `id title status vendor tags
  sound: metafield(namespace: "custom", key: "${H.KEYS.sound}") { value ${withUrl ? 'reference { ... on GenericFile { url } }' : ''} }
  source: metafield(namespace: "custom", key: "${H.KEYS.source}") { value }
  notNeeded: metafield(namespace: "custom", key: "${H.KEYS.notNeeded}") { value }
  variants(first: 3) { nodes { fh: metafield(namespace: "custom", key: "freehub") { value } } }`;
const readQuery = (withUrl) => `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { ${productFields(withUrl)} } } }`;
const readOneQuery = `query($id: ID!) { product(id: $id) { id title status tags sound: metafield(namespace: "custom", key: "${H.KEYS.sound}") { value } source: metafield(namespace: "custom", key: "${H.KEYS.source}") { value } } }`;
const SCOPES = '{ currentAppInstallation { app { title } accessScopes { handle } } }';
const DEFS = `{ metafieldDefinitions(ownerType: PRODUCT, first: 250, namespace: "custom") { nodes { key } } }`;
const SET = `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }`;
const DEL = `mutation($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { field message } } }`;
const DEFINE = `mutation($d: MetafieldDefinitionInput!) { metafieldDefinitionCreate(definition: $d) { createdDefinition { id } userErrors { field message code } } }`;
const STAGE = `mutation($i: [StagedUploadInput!]!) { stagedUploadsCreate(input: $i) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`;
const FILE = `mutation($f: [FileCreateInput!]!) { fileCreate(files: $f) { files { id } userErrors { field message code } } }`;

function toProduct(n) {
    return { id: num(n.id), title: n.title, status: n.status, vendor: n.vendor, tags: n.tags || [], hasFreehub: (n.variants && n.variants.nodes || []).some((v) => v.fh && v.fh.value && v.fh.value !== '[]'),
        sound: n.sound && n.sound.value, soundUrl: n.sound && n.sound.reference && n.sound.reference.url || '', source: n.source && n.source.value, notNeeded: n.notNeeded && n.notNeeded.value };
}

/** product ids of the Industry Nine System hubs (tag i9_system). The library has no rows for them, so they are found in Shopify itself; no id is hard-coded. Front hubs drop out later (no freehub). */
async function systemHubIds(gql) {
    const d = await gql('{ products(first: 50, query: "tag:i9_system") { nodes { id tags } } }');
    return (((d && d.data && d.data.products && d.data.products.nodes) || []).filter((n) => (n.tags || []).includes('component:hub')).map((n) => num(n.id)));
}

async function listHubs({ gql, ids }) {
    let urlReadable = true; const products = [];
    for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50).map(gidOf);
        let d = await gql(readQuery(true), { ids: chunk });
        if (d && d.errors && d.errors.length && /access|scope|denied/i.test(JSON.stringify(d.errors))) { urlReadable = false; d = await gql(readQuery(false), { ids: chunk }); }   // reading the file link needs the read_files scope
        for (const n of (d && d.data && d.data.nodes) || []) if (n) products.push(toProduct(n));
    }
    return { products, urlReadable };
}

/** the Shopify side with the GraphQL call injected (tests fake it) */
function shopifyWriter(gql) {
    const ue = (d, name) => { if (d && d.errors && d.errors.length) throw new Error(String(d.errors[0].message || 'Shopify refused the request').slice(0, 400)); const e = d.data && d.data[name] && d.data[name].userErrors; if (e && e.length) throw new Error(e[0].message); return d.data[name]; };
    return {
        async define(missingKeys) { const done = []; for (const def of H.DEFINITIONS.filter((x) => missingKeys.includes(x.key))) { ue(await gql(DEFINE, { d: { name: def.name, namespace: H.NS, key: def.key, type: def.type, description: def.description, ownerType: 'PRODUCT', access: { storefront: def.storefront } } }), 'metafieldDefinitionCreate'); done.push(def.key); } return done; },
        async stage({ filename, size, mime }) { const r = ue(await gql(STAGE, { i: [{ resource: 'FILE', filename, mimeType: mime, fileSize: String(size), httpMethod: 'POST' }] }), 'stagedUploadsCreate'); return r.stagedTargets[0]; },
        async createFile({ resourceUrl, filename }) { const r = ue(await gql(FILE, { f: [{ originalSource: resourceUrl, filename, contentType: 'FILE' }] }), 'fileCreate'); return r.files[0].id; },
        async setFields(productId, fields) { ue(await gql(SET, { m: fields.map((f) => ({ ownerId: gidOf(productId), namespace: H.NS, key: f.key, type: f.type, value: f.value })) }), 'metafieldsSet'); },
        async clear(productId, keys) { ue(await gql(DEL, { m: keys.map((k) => ({ ownerId: gidOf(productId), namespace: H.NS, key: k })) }), 'metafieldsDelete'); },
        async readOne(productId) { const d = await gql(readOneQuery, { id: gidOf(productId) }); return d && d.data && d.data.product; },
    };
}

/**
 * @param {object} p { method, body, headers, env, fetchFn, gql | makeGqlFn }
 * @returns {Promise<{status:number, body:object}>}
 */
async function handleHubSound({ method, body = {}, headers = {}, env, fetchFn = fetch, gql = null, makeGqlFn = null, libraryRows = null }) {
    if (String(headers['x-dashboard-auth'] || '').trim() !== String(env.DASHBOARD_PASSWORD || '').trim() || !env.DASHBOARD_PASSWORD) return { status: 401, body: { error: 'Unauthorized' } };
    const enabled = env.HUB_SOUND_WRITE_ENABLED === 'on';
    try {
        if (method === 'GET') {
            let rows = libraryRows;
            if (!rows) {
                const repo = env.GITHUB_COMPONENTS_REPO, pat = env.GITHUB_COMPONENTS_PAT;
                if (!repo || !pat) return { status: 500, body: { error: 'GitHub credentials missing from environment variables.' } };
                const f = await readFile({ fetchFn, repo, pat, name: 'hubs' });
                if (!f.ok) return { status: 502, body: { error: f.error } };
                rows = f.data;
            }
            const g = gql || await makeGqlFn();
            const sysIds = await systemHubIds(g).catch(() => []);   // a failed System lookup never hides the standard hubs
            const [{ products, urlReadable }, sc, defs] = await Promise.all([listHubs({ gql: g, ids: [...new Set([...rearProductIds(rows), ...sysIds])] }), g(SCOPES), g(DEFS)]);
            const inst = (sc && sc.data && sc.data.currentAppInstallation) || {}; const scopes = (inst.accessScopes || []).map((s) => s.handle); const appName = (inst.app && inst.app.title) || '';
            const missingScopes = ['read_files', 'write_files'].filter((s) => !scopes.includes(s));
            const have = new Set(((defs && defs.data && defs.data.metafieldDefinitions && defs.data.metafieldDefinitions.nodes) || []).map((n) => n.key));
            const missingFields = H.DEFINITIONS.map((d) => d.key).filter((k) => !have.has(k));
            const list = H.sortByMaker(products.filter(H.isRearHubProduct).map(H.hubRow));
            return { status: 200, body: { rows: list, counts: H.countsOf(list), enabled, fieldsReady: missingFields.length === 0, missingFields, definitions: H.DEFINITIONS, urlReadable, scopes, appName, missingScopes, canUpload: missingScopes.length === 0 } };
        }
        if (method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
        const action = String(body.action || '');
        if (!['define', 'stage', 'attach', 'copy', 'source', 'not_needed', 'remove'].includes(action)) return { status: 400, body: { error: 'Unknown action.' } };
        if (!enabled) return { status: 200, body: { ok: false, switchedOff: true, enabled, message: 'Uploads and changes are switched off (HUB_SOUND_WRITE_ENABLED is not on). Nothing was written.' } };
        const w = shopifyWriter(gql || await makeGqlFn());
        if (action === 'define') {
            const g = gql || await makeGqlFn(); const defs = await g(DEFS);
            const have = new Set(((defs && defs.data && defs.data.metafieldDefinitions && defs.data.metafieldDefinitions.nodes) || []).map((n) => n.key));
            const created = await w.define(H.DEFINITIONS.map((d) => d.key).filter((k) => !have.has(k)));
            return { status: 200, body: { ok: true, created } };
        }
        const productId = String(body.productId || '').replace(/\D/g, '');
        if (!productId) return { status: 400, body: { error: 'productId is required.' } };
        if (action === 'copy') {
            const targets = [...new Set((Array.isArray(body.targets) ? body.targets : []).map((t) => String(t).replace(/\D/g, '')).filter(Boolean))];
            if (!targets.length) return { status: 422, body: { ok: false, error: 'Pick at least one hub to copy to.' } };
            if (targets.includes(productId)) return { status: 422, body: { ok: false, error: 'A hub cannot be copied onto itself.' } };
            const src = await w.readOne(productId);
            if (!src) return { status: 404, body: { error: 'Shopify has no product with this id.' } };
            if (!(src.sound && src.sound.value)) return { status: 422, body: { ok: false, error: 'The source hub has no clip to copy.' } };
            const cur = []; for (const t of targets) { const p = await w.readOne(t); if (!p) return { status: 404, body: { error: `Shopify has no product ${t}.` } }; cur.push({ id: t, title: p.title, has: !!(p.sound && p.sound.value) }); }
            const replacing = cur.filter((c) => c.has);
            if (replacing.length && body.confirmReplace !== true) return { status: 409, body: { ok: false, needsConfirm: true, replacing: replacing.map((c) => c.title), error: 'Some targets already have a clip. Replacing needs your confirmation.' } };
            const source = H.SOURCES.includes(String(src.source && src.source.value)) ? src.source.value : 'borrowed';
            for (const t of targets) await w.setFields(t, [{ key: H.KEYS.sound, type: 'file_reference', value: src.sound.value }, { key: H.KEYS.source, type: 'single_line_text_field', value: source }, { key: H.KEYS.notNeeded, type: 'boolean', value: 'false' }]);
            return { status: 200, body: { ok: true, copied: targets.length, source } };
        }
        if (action === 'stage') {
            const chk = H.checkFile({ name: body.filename, size: Number(body.size), type: body.mime });
            if (!chk.ok) return { status: 422, body: { ok: false, error: chk.error } };
            const t = await w.stage({ filename: String(body.filename).slice(0, 120), size: Number(body.size), mime: chk.mime });
            return { status: 200, body: { ok: true, target: t } };
        }
        if (action === 'attach') {
            const cur = await w.readOne(productId);
            if (!cur) return { status: 404, body: { error: 'Shopify has no product with this id.' } };
            if (cur.sound && cur.sound.value && body.confirmReplace !== true) return { status: 409, body: { ok: false, error: 'This hub already has a clip. Replacing it needs your confirmation.', needsConfirm: true } };
            const source = H.SOURCES.includes(String(body.source)) ? String(body.source) : 'borrowed';
            if (!/^https:\/\//.test(String(body.resourceUrl || ''))) return { status: 422, body: { ok: false, error: 'The staged file address is missing.' } };
            const fileId = await w.createFile({ resourceUrl: body.resourceUrl, filename: String(body.filename || 'hub-sound').slice(0, 120) });
            await w.setFields(productId, [{ key: H.KEYS.sound, type: 'file_reference', value: fileId }, { key: H.KEYS.source, type: 'single_line_text_field', value: source }, { key: H.KEYS.notNeeded, type: 'boolean', value: 'false' }]);
            return { status: 200, body: { ok: true, fileId, source } };
        }
        if (action === 'source') {
            if (!H.SOURCES.includes(String(body.source))) return { status: 422, body: { ok: false, error: 'Source must be mine or borrowed.' } };
            await w.setFields(productId, [{ key: H.KEYS.source, type: 'single_line_text_field', value: String(body.source) }]);
            return { status: 200, body: { ok: true } };
        }
        if (action === 'not_needed') {
            await w.setFields(productId, [{ key: H.KEYS.notNeeded, type: 'boolean', value: body.value === true ? 'true' : 'false' }]);
            return { status: 200, body: { ok: true } };
        }
        await w.clear(productId, [H.KEYS.sound, H.KEYS.source]);   // remove
        return { status: 200, body: { ok: true } };
    } catch (e) {
        return { status: 500, body: { ok: false, error: String(e && e.message || e).slice(0, 400) } };
    }
}

module.exports = { handleHubSound, rearProductIds, systemHubIds, listHubs, shopifyWriter };
