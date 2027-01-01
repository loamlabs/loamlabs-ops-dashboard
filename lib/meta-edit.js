// Mass metafield editor (Product Lab): which value goes to which level.
// A field is identified by its LEVEL and key ("variant:hub_flange_diameter_left"), because the same key can exist at both the product and the variant
// level (the registry gets the variant copy from Shopify's definitions). Looking up by key alone found the product-level one first, so a value typed on the
// Variant tab was dropped (variants only selected) or written to the product (both selected).
const { prepareValue } = require('./metafield-panel');
const fieldId = (reg) => `${reg.target}:${reg.key}`;

const stripPrefix = (key, target) => String(key).replace(target === 'product' ? /^product_/ : /^variant_/, '');

/**
 * @param fields   { [fieldId]: value }  what the modal holds
 * @param registry metafield registry entries { key, target: 'product'|'variant', type }
 * @returns { productFields, variantFields, imageUrl }  each field is { namespace, key, value, type }
 */
function splitFields(fields, registry) {
  const byId = new Map();
  for (const reg of registry || []) byId.set(fieldId(reg), reg);
  const productFields = [], variantFields = [], errors = []; let imageUrl = null;
  for (const [id, val] of Object.entries(fields || {})) {
    if (val === undefined || val === '' || val === '_CONFLICT_') continue;
    const reg = byId.get(id);
    if (!reg) continue;
    if (reg.key === '_variant_image_url') { imageUrl = val; continue; }
    if (/^file_reference$/.test(String(reg.type || ''))) continue;   // files are set in Shopify admin
    const prepared = prepareValue(reg, val);
    if (!prepared.ok) { errors.push(prepared.error); continue; }
    const out = { namespace: 'custom', key: stripPrefix(reg.key, reg.target), value: prepared.value, type: reg.type };
    if (reg.target === 'product') productFields.push(out);
    else if (reg.target === 'variant') variantFields.push(out);
  }
  return { productFields, variantFields, imageUrl, errors };
}

/** the request bodies for /api/bulk-update-metafields (no network here) */
function buildRequests({ fields, registry, selectedProducts = [], selectedVariants = [], firstVariantProductId = null }) {
  const { productFields, variantFields, imageUrl, errors } = splitFields(fields, registry);
  const requests = [];
  if (selectedProducts.length > 0 && productFields.length > 0) requests.push({ ids: selectedProducts, metafields: productFields, targetType: 'Product' });
  if (selectedVariants.length > 0 && (variantFields.length > 0 || imageUrl)) requests.push({ ids: selectedVariants, metafields: variantFields, targetType: 'ProductVariant', imageUrl, productId: firstVariantProductId });
  return { requests, errors, empty: productFields.length === 0 && variantFields.length === 0 && !imageUrl && errors.length === 0 };
}

module.exports = { fieldId, splitFields, buildRequests };
