// Global Edit (Product Lab side panel): the field list comes from the LIVE metafield definitions (GET /api/get-metafield-definitions), not a typed-in list,
// so a definition added next month shows up by itself. PURE: no network, no React.
// Groups (part types) come from Backend 1's "applies to" column (lib/metafield-applies-to.json); a definition that column does not know appears under General.
const APPLIES = require('./metafield-applies-to.json').appliesTo;

const GROUP_ORDER = ['RIM', 'HUB', 'SPOKE', 'NIPPLE', 'VALVESTEM', 'FREEHUB', 'ADDON', 'ACCESSORY', 'PRESET', 'GENERAL'];
const GROUP_LABELS = { RIM: 'Rim', HUB: 'Hub', SPOKE: 'Spoke', NIPPLE: 'Nipple', VALVESTEM: 'Valve stem', FREEHUB: 'Freehub body', ADDON: 'Add-on', ACCESSORY: 'Accessory', PRESET: 'Preset wheel page', GENERAL: 'General' };
const PARTS = ['RIM', 'HUB', 'SPOKE', 'NIPPLE', 'VALVESTEM', 'FREEHUB', 'ADDON', 'ACCESSORY'];
const WORD_TO_GROUPS = {
  'all parts': PARTS, 'synced/stocked parts': PARTS, 'synced parts': PARTS,
  rim: ['RIM'], 'integrated rim': ['RIM'], hub: ['HUB'], spoke: ['SPOKE'], nipple: ['NIPPLE'], valve: ['VALVESTEM'], accessory: ['ACCESSORY'],
  'add-on': ['ADDON'], 'add-on parent': ['ADDON'], 'rim, hub': ['RIM', 'HUB'], 'spoke, hub': ['SPOKE', 'HUB'], 'hub, add-on': ['HUB', 'ADDON'],
  'rim, hub, accessory': ['RIM', 'HUB', 'ACCESSORY'], 'rim, hub, spoke (parents)': ['RIM', 'HUB', 'SPOKE'],
  'preset wheel pages': ['PRESET'], 'wheel set': ['PRESET'], general: ['GENERAL'], 'none read': ['GENERAL'],
};
/** the groups a definition key appears under (a field that applies to several types appears under each); unknown keys: General */
function groupsFor(key) {
  const a = APPLIES[key];
  const g = a && WORD_TO_GROUPS[String(a).toLowerCase()] ? WORD_TO_GROUPS[String(a).toLowerCase()].slice() : ['GENERAL'];
  if (/freehub/.test(key) && !g.includes('FREEHUB') && !g.includes('GENERAL')) g.push('FREEHUB');   // freehub fields also sit with the freehub bodies
  return g;
}

const choicesOf = (def) => {
  const v = (def.validations || []).find((x) => x.name === 'choices');
  if (!v || !v.value) return undefined;
  try { const p = JSON.parse(v.value); return Array.isArray(p) && p.length ? p : undefined; } catch (e) { return undefined; }
};
const typeName = (def) => (def.type && def.type.name) || def.type || 'single_line_text_field';
const labelFor = (def) => (def.ownerType === 'PRODUCTVARIANT' ? 'Variant Metafield' : 'Metafield') + ': custom.' + def.key + ' [' + typeName(def) + ']';

/** what kind of input a field gets */
function inputKind(reg) {
  const t = String(reg.type || '');
  if (/^file_reference$/.test(t)) return 'file';
  if (t === 'boolean') return 'boolean';
  if (t === 'json' || t === 'json_string') return 'json';
  if (t.startsWith('list.')) return reg.options && reg.options.length ? 'list-choice' : 'list';
  if (reg.options && reg.options.length) return 'choice';
  if (/^number_/.test(t) || t === 'rating') return 'number';
  return 'text';
}

const HELPERS = [
  { key: 'shopify_product_id', label: 'Shopify Product ID', categories: PARTS.slice(0, 5).concat(['ACCESSORY']), target: 'product', type: 'single_line_text_field', helper: true },
  { key: 'shopify_variant_id', label: 'Shopify Variant ID', categories: PARTS.slice(0, 5).concat(['ACCESSORY']), target: 'variant', type: 'single_line_text_field', helper: true },
  { key: '_variant_image_url', label: 'Variant Thumbnail Image URL (Paste Shopify Link)', categories: PARTS.slice(0, 5).concat(['ACCESSORY']), target: 'variant', type: 'url', helper: true },
];

/**
 * @param definitions live definitions [{ namespace, key, type:{name}, validations, ownerType: 'PRODUCT'|'PRODUCTVARIANT' }]
 * @param prev        the registry the page holds now (categories a person ticked in Admin are kept, added to the live groups)
 * @returns registry entries { key, label, categories, target, type, options?, defined: true }
 */
function buildRegistry(definitions, prev = []) {
  const prevMap = new Map((prev || []).map((p) => [p.key + '-' + p.target, p]));
  const out = HELPERS.map((h) => { const p = prevMap.get(h.key + '-' + h.target); return p && p.categories ? { ...h, categories: Array.from(new Set([...h.categories, ...p.categories])) } : { ...h }; });
  for (const def of (definitions || [])) {
    if (def.namespace !== 'custom') continue;                       // shopify.*, reviews.*, seo.* and Google fields are not edited here
    const target = def.ownerType === 'PRODUCTVARIANT' ? 'variant' : 'product';
    const p = prevMap.get(def.key + '-' + target);
    const cats = Array.from(new Set([...groupsFor(def.key), ...((p && p.categories) || []).filter((c) => GROUP_ORDER.includes(c))]));
    const options = choicesOf(def);
    out.push({ key: def.key, label: labelFor(def), categories: cats, target, type: typeName(def), ...(options ? { options } : {}), defined: true });
  }
  return out;
}

/** how many fields (product / variant) each group holds */
function groupCounts(registry) {
  const c = {};
  for (const g of GROUP_ORDER) c[g] = { product: 0, variant: 0 };
  for (const r of registry || []) { if (r.helper) continue; for (const g of r.categories || []) if (c[g]) c[g][r.target]++; }
  return c;
}

/** "Add New Metafield": only a field that is defined in Shopify can be added; it keeps its real type. name = 'rim_width' or 'custom.rim_width' */
function addDefinedField(registry, name, group, target) {
  const key = String(name || '').trim().replace(/^custom\./, '');
  if (!key) return { ok: false, message: 'Type the name of a defined metafield.', registry };
  const matches = (registry || []).filter((r) => r.defined && r.key === key && (!target || r.target === target));
  if (!matches.length) return { ok: false, message: 'Only metafields that are defined in Shopify can be added. Define "' + key + '" in Shopify admin first, then reload the dashboard.', registry };
  if (!GROUP_ORDER.includes(group)) return { ok: false, message: 'Unknown group.', registry };
  const next = registry.map((r) => (matches.includes(r) ? { ...r, categories: Array.from(new Set([...(r.categories || []), group])) } : r));
  return { ok: true, message: '', registry: next };
}

/**
 * A typed value -> what is sent. Lists become a proper JSON list, JSON is checked, numbers are checked.
 * @returns {{ok:true, value:string}|{ok:false, error:string}}
 */
function prepareValue(reg, raw) {
  const t = String(reg.type || ''); const v = typeof raw === 'string' ? raw : raw;
  if (t.startsWith('list.')) {
    let arr;
    if (Array.isArray(v)) arr = v;
    else { const s = String(v).trim(); if (s.startsWith('[')) { try { arr = JSON.parse(s); } catch (e) { return { ok: false, error: reg.key + ': the list is not valid. Use commas, for example a, b, c.' }; } if (!Array.isArray(arr)) return { ok: false, error: reg.key + ': that is not a list.' }; } else arr = s.split(',').map((x) => x.trim()).filter(Boolean); }
    if (t === 'list.number_integer' || t === 'list.number_decimal') arr = arr.map((x) => Number(x));
    if (arr.some((x) => typeof x === 'number' && !Number.isFinite(x))) return { ok: false, error: reg.key + ': the list must hold numbers.' };
    return { ok: true, value: JSON.stringify(arr) };
  }
  if (t === 'json' || t === 'json_string') { try { JSON.parse(String(v)); } catch (e) { return { ok: false, error: reg.key + ': that is not valid JSON.' }; } return { ok: true, value: String(v) }; }
  if (/^number_/.test(t) || t === 'rating') { const n = Number(String(v).trim()); if (!Number.isFinite(n) || String(v).trim() === '') return { ok: false, error: reg.key + ': that is not a number.' }; if (t === 'number_integer' && !Number.isInteger(n)) return { ok: false, error: reg.key + ': that must be a whole number.' }; return { ok: true, value: String(v).trim() }; }
  return { ok: true, value: String(v) };
}

module.exports = { GROUP_ORDER, GROUP_LABELS, groupsFor, inputKind, buildRegistry, groupCounts, addDefinedField, prepareValue, choicesOf };
