import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
// No Supabase needed here, only Shopify GraphQL
import { clearCopyIdentifiers, SKU_NOTE } from '../../lib/clone-clear-sku';
import { copyMetafields, describeResult, DEFAULT_STATUS } from '../../lib/duplicate-copy';

const SHOPIFY_DOMAIN = `${process.env.SHOPIFY_SHOP_NAME}.myshopify.com`;

async function getShopifyToken() {
  const response = await fetch(`https://${SHOPIFY_DOMAIN}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: process.env.SHOPIFY_CLIENT_ID,
      client_secret: process.env.SHOPIFY_CLIENT_SECRET,
      grant_type: 'client_credentials'
    })
  });
  const data = await response.json();
  return data.access_token;
}

async function shopifyQuery(query, variables = {}, token) {
  const res = await fetch(`https://${SHOPIFY_DOMAIN}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  return res.json();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (req.headers['x-dashboard-auth']?.trim() !== process.env.DASHBOARD_PASSWORD?.trim()) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { productId, options } = req.body; 
  if (!productId) return res.status(400).json({ error: 'Missing productId' });

  const { newTitle, status, includeMedia, copyAddons } = options || {};

  try {
    const SHOPIFY_TOKEN = await getShopifyToken();

    // 1. Duplicate the Product via Shopify GraphQL
    const duplicateMutation = `
      mutation productDuplicate($newTitle: String!, $productId: ID!, $includeImages: Boolean, $newStatus: ProductStatus) {
        productDuplicate(newTitle: $newTitle, productId: $productId, includeImages: $includeImages, newStatus: $newStatus) {
          newProduct { id title handle variants(first: 250) { edges { node { id title sku } } } }
          userErrors { field message }
        }
      }
    `;

    const dupRes = await shopifyQuery(duplicateMutation, { 
      productId, 
      newTitle: newTitle || "Cloned Hub - " + productId,
      includeImages: includeMedia ?? true,
      newStatus: status || DEFAULT_STATUS
    }, SHOPIFY_TOKEN);

    console.log('[DUPLICATE_DEBUG] Shopify Raw Response:', JSON.stringify(dupRes, null, 2));

    const dupData = dupRes.data?.productDuplicate;
    if (!dupData) return res.status(500).json({ error: 'Shopify API returned no duplication data' });

    if (dupData?.userErrors?.length > 0) {
      return res.status(400).json({ error: dupData.userErrors[0].message });
    }

    const newProduct = dupData.newProduct;
    if (!newProduct) return res.status(500).json({ error: 'Shopify duplication succeeded but new product was not returned' });

    // 2-4. Copy the metafields: ALL of them (paged), minus the ones a copy must never get (BTI part number and sync, stock-guard fields, and the add-on links unless ticked).
    // Every metafieldsSet batch is checked; failures are reported by name, never hidden.
    let copyReport, copyError = '';
    try {
      copyReport = await copyMetafields({ gql: (q, v) => shopifyQuery(q, v, SHOPIFY_TOKEN), sourceId: productId, newProduct, copyAddons: copyAddons === true });
    } catch (e) {
      copyError = String((e && e.message) || e);
      copyReport = { attempted: 0, copied: 0, failed: [], skipped: [], cleaned: 0, cleanFailed: [] };   // the SKU step below still runs: a copy must never share SKUs
    }

    // 5. The copy must not share SKUs or barcodes with the original
    const skuClear = await clearCopyIdentifiers({ newProductId: newProduct.id, shopifyQuery: (q, v) => shopifyQuery(q, v, SHOPIFY_TOKEN) });
    const skuWarning = skuClear.failed.length > 0
      ? ` WARNING: could not clear SKU/barcode on ${skuClear.failed.length} variant(s): ${skuClear.failed.slice(0, 5).map((f) => f.title || f.id || '?').join(', ')}. Clear them by hand before going live.`
      : '';

    const described = describeResult(copyReport, { skuWarning, skuNote: SKU_NOTE, copyError });
    return res.status(200).json({ 
      success: true, 
      newProductId: newProduct.id,
      newHandle: newProduct.handle,
      skuClear,
      warn: described.warn,
      copyReport: { copied: copyReport.copied, failed: copyReport.failed, skipped: copyReport.skipped, cleaned: copyReport.cleaned, cleanFailed: copyReport.cleanFailed },
      message: described.text
    });

  } catch (error) {
    console.error('Duplication Error:', error);
    return res.status(500).json({ error: error.message });
  }
}
