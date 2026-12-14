// lib/currency-pricing-shopify.js
// The only Shopify calls Currency Pricing makes. Everything goes through the injected gql(query, variables) -> data, so tests can fake it.
// READ: a product with its variants (price and compare-at).  WRITE: variant PRICE only (productVariantsBulkUpdate). Compare-at is never sent.

const PRODUCT_QUERY = `query($id: ID!, $cursor: String) {
  product(id: $id) {
    id title vendor status handle
    variants(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { id title price compareAtPrice } }
  }
}`;
const PRICE_MUTATION = `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id price } userErrors { field message } }
}`;
const idOf = (gid) => String(gid).split('/').pop();

/** @returns {Promise<null|{id,title,vendor,status,handle,variants:[{id,title,price,compareAt}]}>} null when the product does not exist */
async function readProduct(gql, productId) {
    const gid = `gid://shopify/Product/${productId}`;
    let cursor = null, product = null;
    const variants = [];
    for (let page = 0; page < 30; page++) {
        const d = await gql(PRODUCT_QUERY, { id: gid, cursor });
        if (!d || !d.product) return null;
        product = d.product;
        for (const v of d.product.variants.nodes) variants.push({ id: idOf(v.id), title: v.title, price: Number(v.price), compareAt: v.compareAtPrice === null || v.compareAtPrice === undefined ? null : Number(v.compareAtPrice) });
        if (!d.product.variants.pageInfo.hasNextPage) break;
        cursor = d.product.variants.pageInfo.endCursor;
    }
    return { id: idOf(product.id), title: product.title, vendor: product.vendor, status: product.status, handle: product.handle, variants };
}

/**
 * Writes prices (nothing else) and reads them back.
 * @param {{variantId:string, price:number}[]} changes
 * @returns {Promise<{ok:boolean, written:object[], errors:string[]}>} written = [{variantId, price}] as read back
 */
async function writePrices(gql, productId, changes) {
    const errors = [];
    for (let i = 0; i < changes.length; i += 50) {
        const chunk = changes.slice(i, i + 50);
        const d = await gql(PRICE_MUTATION, { productId: `gid://shopify/Product/${productId}`, variants: chunk.map((c) => ({ id: `gid://shopify/ProductVariant/${c.variantId}`, price: Number(c.price).toFixed(2) })) });
        const ue = (d && d.productVariantsBulkUpdate && d.productVariantsBulkUpdate.userErrors) || [];
        ue.forEach((e) => errors.push(String(e.message)));
        if (ue.length) break;   // stop at the first refused chunk; what was written before it is read back below
    }
    const after = await readProduct(gql, productId);
    const byId = new Map(((after && after.variants) || []).map((v) => [v.id, v.price]));
    const written = changes.filter((c) => byId.has(String(c.variantId)) && Math.abs(byId.get(String(c.variantId)) - Number(c.price)) < 0.005).map((c) => ({ variantId: String(c.variantId), price: Number(c.price) }));
    if (!errors.length && written.length !== changes.length) errors.push(`${changes.length - written.length} of ${changes.length} prices did not read back as written`);
    return { ok: errors.length === 0, written, errors };
}

module.exports = { readProduct, writePrices };
