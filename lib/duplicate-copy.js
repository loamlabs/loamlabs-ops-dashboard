// Product Lab "Duplicate" (Clone Architect): which metafields a copy gets, and an honest account of what happened. No network here: `gql(query, variables)` is passed in.
// A copy NEVER gets (so it cannot sell with the original's supplier link or stock-guard state):
//   custom.bti_part_number, custom.bti_sync_authority                      (BTI sync: set the part number on the copy before it sells)
//   custom.build_guard_state, custom.build_guard_off                        (Build Guard stock-guard fields, read in lib/build-guard-shopify.js)
// and, unless "Also copy the add-on links" is ticked, not the four add-on link fields either.
const NS = 'custom';
const ALWAYS_SKIP = { bti_part_number: 'BTI part number', bti_sync_authority: 'BTI sync', build_guard_state: 'stock-guard state', build_guard_off: 'stock-guard switch' };
const ADDON_KEYS = ['optional_addon_gids', 'required_addon_variants', 'required_addon_by_freehub', 'addon_exclusive_group'];
const CHUNK = 25;

const isCustom = (m) => m && m.namespace === NS;
/** the keys a copy must not receive */
const skipKeys = (copyAddons) => [...Object.keys(ALWAYS_SKIP), ...(copyAddons ? [] : ADDON_KEYS)];

/**
 * @param {{namespace,key,value,type}[]} metafields of ONE owner (product or variant)
 * @param {{level:'product'|'variant', copyAddons?:boolean}} opts
 * @returns {{copy: object[], skipped: {key:string, reason:string}[]}}
 */
function planCopy(metafields, { level, copyAddons = false } = {}) {
  const copy = [], skipped = [];
  const skip = new Set(skipKeys(copyAddons));
  for (const m of metafields || []) {
    if (!m || m.namespace === 'shopify') continue;                                    // Shopify's own fields are not ours to copy
    if (level === 'product' && isCustom(m) && m.key === 'weight_g') continue;          // the product-level weight is retired (weights live on variants)
    if (isCustom(m) && skip.has(m.key)) { skipped.push({ key: m.key, reason: ALWAYS_SKIP[m.key] ? 'never copied: ' + ALWAYS_SKIP[m.key] : 'add-on link (box not ticked)' }); continue; }
    copy.push({ namespace: m.namespace, key: m.key, value: m.value, type: m.type });
  }
  return { copy, skipped };
}

/** which of an owner's metafields are in the skip list (used to clean a copy that Shopify's own duplicate may have carried them onto) */
const findSkipped = (metafields, copyAddons) => { const s = new Set(skipKeys(copyAddons)); return (metafields || []).filter((m) => isCustom(m) && s.has(m.key)); };

/** failures of one metafieldsSet batch: [{ key, ownerId, message }]. `items` = the batch sent, `response` = the parsed GraphQL answer */
function batchFailures(items, response) {
  const fail = (it, message) => ({ key: it.namespace + '.' + it.key, ownerId: it.ownerId, message: String(message || 'unknown error').slice(0, 160) });
  if (!response || typeof response !== 'object') return items.map((it) => fail(it, 'no answer from Shopify'));
  if (Array.isArray(response.errors) && response.errors.length) return items.map((it) => fail(it, response.errors[0].message || 'Shopify error'));
  const out = response.data && response.data.metafieldsSet;
  if (!out) return items.map((it) => fail(it, 'no answer from Shopify'));
  const errs = out.userErrors || [];
  const seen = new Set(); const res = [];
  let general = null;
  for (const e of errs) {
    const idx = Number.isInteger(e.elementIndex) ? e.elementIndex : (Array.isArray(e.field) && /^\d+$/.test(String(e.field[1])) ? Number(e.field[1]) : null);
    if (idx !== null && items[idx]) { if (!seen.has(idx)) { seen.add(idx); res.push(fail(items[idx], e.message)); } } else if (!general) general = e.message;
  }
  if (general && res.length === 0) return items.map((it) => fail(it, general));   // an error we cannot pin to one field: the whole batch is in doubt
  if (general) res.push({ key: '(other)', ownerId: null, message: String(general).slice(0, 160) });
  return res;
}

const SET_MUTATION = 'mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { metafields { key } userErrors { field message elementIndex } } }';
const DELETE_MUTATION = 'mutation metafieldsDelete($metafields: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $metafields) { deletedMetafields { key } userErrors { field message } } }';
const OWNER_QUERY = 'query ownerMeta($id: ID!, $after: String) { node(id: $id) { ... on HasMetafields { metafields(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { namespace key value type } } } } }';
const VARIANTS_QUERY = 'query productVariants($id: ID!, $after: String) { product(id: $id) { variants(first: 25, after: $after) { pageInfo { hasNextPage endCursor } nodes { id title metafields(first: 100) { pageInfo { hasNextPage endCursor } nodes { namespace key value type } } } } } }';

/** every metafield of one owner (product or variant), all pages (the old code stopped at 50) */
async function readOwnerMetafields(gql, ownerId, start = []) {
  const all = [...start];
  let after = null, guard = 0;
  if (start.length) return all;
  do {
    const r = await gql(OWNER_QUERY, { id: ownerId, after });
    const conn = r && r.data && r.data.node && r.data.node.metafields;
    if (!conn) throw new Error('could not read the metafields of ' + ownerId + (r && r.errors ? ': ' + String(r.errors[0].message).slice(0, 80) : ''));
    all.push(...conn.nodes);
    after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (after && ++guard < 50);
  return all;
}
/** every variant with ALL its metafields: [{ id, title, metafields: [...] }] */
async function readVariants(gql, productId) {
  const out = []; let after = null, guard = 0;
  do {
    const r = await gql(VARIANTS_QUERY, { id: productId, after });
    const conn = r && r.data && r.data.product && r.data.product.variants;
    if (!conn) throw new Error('could not read the variants of ' + productId + (r && r.errors ? ': ' + String(r.errors[0].message).slice(0, 80) : ''));
    for (const v of conn.nodes) {
      let metas = v.metafields.nodes;
      if (v.metafields.pageInfo.hasNextPage) {
        const rest = []; let a = v.metafields.pageInfo.endCursor, g2 = 0;
        do {
          const rr = await gql(OWNER_QUERY, { id: v.id, after: a });
          const c = rr && rr.data && rr.data.node && rr.data.node.metafields;
          if (!c) throw new Error('could not read all metafields of variant ' + v.title);
          rest.push(...c.nodes); a = c.pageInfo.hasNextPage ? c.pageInfo.endCursor : null;
        } while (a && ++g2 < 50);
        metas = metas.concat(rest);
      }
      out.push({ id: v.id, title: v.title, metafields: metas });
    }
    after = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
  } while (after && ++guard < 50);
  return out;
}

/**
 * Copy the metafields of `sourceId` onto `newProduct` ({ id, variants: { edges|nodes: [{ id, title }] } }).
 * @returns {{ attempted:number, copied:number, failed:{key,ownerId,message}[], skipped:{key,reason,level}[], cleaned:number, cleanFailed:{key,message}[] }}
 */
async function copyMetafields({ gql, sourceId, newProduct, copyAddons = false }) {
  const toSet = []; const skipped = [];
  const prod = planCopy(await readOwnerMetafields(gql, sourceId), { level: 'product', copyAddons });
  prod.copy.forEach((m) => toSet.push({ ownerId: newProduct.id, ...m }));
  prod.skipped.forEach((s) => skipped.push({ ...s, level: 'product' }));
  const newVariants = (newProduct.variants && (newProduct.variants.nodes || (newProduct.variants.edges || []).map((e) => e.node))) || [];
  const srcVariants = await readVariants(gql, sourceId);
  const skippedByKey = new Map();
  for (const sv of srcVariants) {
    const target = newVariants.find((nv) => nv.title === sv.title);
    const plan = planCopy(sv.metafields, { level: 'variant', copyAddons });
    plan.skipped.forEach((s) => skippedByKey.set(s.key, (skippedByKey.get(s.key) || { ...s, level: 'variant', count: 0 })));
    plan.skipped.forEach((s) => { skippedByKey.get(s.key).count++; });
    if (target) plan.copy.forEach((m) => toSet.push({ ownerId: target.id, ...m }));
  }
  skippedByKey.forEach((v) => skipped.push({ key: v.key, reason: v.reason, level: 'variant', count: v.count }));
  const failed = [];
  for (let i = 0; i < toSet.length; i += CHUNK) {
    const batch = toSet.slice(i, i + CHUNK);
    let resp; try { resp = await gql(SET_MUTATION, { metafields: batch }); } catch (e) { resp = { errors: [{ message: e.message }] }; }
    failed.push(...batchFailures(batch, resp));
  }
  // Shopify's own duplicate may already have carried some fields across: take the skipped ones off the copy
  const toDelete = [];
  for (const m of findSkipped(await readOwnerMetafields(gql, newProduct.id), copyAddons)) toDelete.push({ ownerId: newProduct.id, namespace: m.namespace, key: m.key });
  for (const nv of newVariants) for (const m of findSkipped(await readOwnerMetafields(gql, nv.id), copyAddons)) toDelete.push({ ownerId: nv.id, namespace: m.namespace, key: m.key });
  let cleaned = 0; const cleanFailed = [];
  for (let i = 0; i < toDelete.length; i += CHUNK) {
    const batch = toDelete.slice(i, i + CHUNK);
    let resp; try { resp = await gql(DELETE_MUTATION, { metafields: batch }); } catch (e) { resp = { errors: [{ message: e.message }] }; }
    const out = resp && resp.data && resp.data.metafieldsDelete;
    if (!out || (resp.errors && resp.errors.length) || (out.userErrors || []).length) batch.forEach((b) => cleanFailed.push({ key: b.namespace + '.' + b.key, message: String((out && out.userErrors && out.userErrors[0] && out.userErrors[0].message) || (resp && resp.errors && resp.errors[0] && resp.errors[0].message) || 'no answer').slice(0, 120) }));
    else cleaned += batch.length;
  }
  const failedCount = failed.length;
  return { attempted: toSet.length, copied: toSet.length - failedCount, failed, skipped, cleaned, cleanFailed };
}

/** the sentence shown to Jerry; `warn` = true gives the amber notice */
function describeResult(r, { skuWarning = '', skuNote = '', copyError = '' } = {}) {
  const skippedNames = Array.from(new Set((r.skipped || []).map((s) => s.key)));
  const parts = [];
  const problems = (r.failed || []).length + (r.cleanFailed || []).length;
  if (copyError) {
    parts.push('Duplicated, but the metafields could not be read or copied (' + String(copyError).slice(0, 140) + '). Nothing was copied across: check the new product before using it.');
  } else if (problems) {
    const names = Array.from(new Set([...(r.failed || []).map((f) => f.key + ' (' + f.message + ')'), ...(r.cleanFailed || []).map((f) => 'could not remove ' + f.key + ' from the copy (' + f.message + ')')]));
    parts.push('Copied, but ' + problems + ' field' + (problems === 1 ? '' : 's') + ' did not copy: ' + names.slice(0, 8).join('; ') + (names.length > 8 ? '; and ' + (names.length - 8) + ' more' : '') + '.');
  } else parts.push('Product duplicated and ' + r.copied + ' metafields copied.');
  if (skippedNames.length) parts.push('Deliberately not copied: ' + skippedNames.join(', ') + '.');
  if (skuNote) parts.push(skuNote);
  if (skuWarning) parts.push(skuWarning.trim());
  return { warn: problems > 0 || !!skuWarning || !!copyError, text: parts.join(' ') };
}

/** the dead Create New Product button: be honest instead of doing nothing */
const CREATE_NEW_MESSAGE = 'New products are made with Duplicate: find a similar product in the list and press Duplicate.';
const DUPLICATE_SKIP_NOTES = ['BTI part number, BTI sync and stock-guard fields are never copied.', 'The add-on links are copied only if the box above is ticked.'];
/** a copy starts as a draft: it has no BTI sync and no SKUs yet, so it must not be on sale until it is ready */
const DEFAULT_STATUS = 'DRAFT';
const DRAFT_NOTE = 'The copy is saved as a draft. Turn it on in Shopify when it is ready.';
const STATUS_NOTE = 'A copy starts without BTI sync; set the part number before it sells.';

module.exports = { DEFAULT_STATUS, DRAFT_NOTE, CREATE_NEW_MESSAGE, DUPLICATE_SKIP_NOTES, STATUS_NOTE, NS, ALWAYS_SKIP, ADDON_KEYS, skipKeys, planCopy, findSkipped, batchFailures, readOwnerMetafields, readVariants, copyMetafields, describeResult, SET_MUTATION, DELETE_MUTATION, OWNER_QUERY, VARIANTS_QUERY };
