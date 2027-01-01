import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
// No Supabase needed here, only Shopify GraphQL
import { clearCopyIdentifiers, SKU_NOTE } from '../../lib/clone-clear-sku';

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

  const { newTitle, status, includeMedia } = options || {};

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
      newStatus: status || 'ACTIVE'
    }, SHOPIFY_TOKEN);

    console.log('[DUPLICATE_DEBUG] Shopify Raw Response:', JSON.stringify(dupRes, null, 2));

    const dupData = dupRes.data?.productDuplicate;
    if (!dupData) return res.status(500).json({ error: 'Shopify API returned no duplication data' });

    if (dupData?.userErrors?.length > 0) {
      return res.status(400).json({ error: dupData.userErrors[0].message });
    }

    const newProduct = dupData.newProduct;
    if (!newProduct) return res.status(500).json({ error: 'Shopify duplication succeeded but new product was not returned' });

    // 2. Fetch Metafields from Source Product & Variants
    const sourceDataQuery = `
      query getProductMeta($id: ID!) {
        product(id: $id) {
          metafields(first: 50) { edges { node { namespace key value type } } }
          variants(first: 250) {
            edges {
              node {
                title
                sku
                metafields(first: 50) { edges { node { namespace key value type } } }
              }
            }
          }
        }
      }
    `;

    const sourceRes = await shopifyQuery(sourceDataQuery, { id: productId }, SHOPIFY_TOKEN);
    const sourceProduct = sourceRes.data?.product;
    if (!sourceProduct) return res.status(404).json({ error: 'Source product not found for metafield copy' });

    // 3. Apply Metafields to New Product
    const metafieldsToSet = [];

    // Product Level
    sourceProduct.metafields.edges.forEach(({ node }) => {
      // Skip internal shopify ones if any. The product-level weight_g is retired (weights live on the variants): never copy it to the new product.
      if (node.namespace !== 'shopify' && !(node.namespace === 'custom' && node.key === 'weight_g')) {
        metafieldsToSet.push({
          ownerId: newProduct.id,
          namespace: node.namespace,
          key: node.key,
          value: node.value,
          type: node.type
        });
      }
    });

    // Variant Level
    // We match variants by TITLE. This is the safest way since titles should match exactly on duplication.
    sourceProduct.variants.edges.forEach(({ node: sourceVariant }) => {
      const targetVariant = newProduct.variants.edges.find(e => e.node.title === sourceVariant.title)?.node;
      if (targetVariant) {
        sourceVariant.metafields.edges.forEach(({ node: meta }) => {
          if (meta.namespace !== 'shopify') {
            metafieldsToSet.push({
              ownerId: targetVariant.id,
              namespace: meta.namespace,
              key: meta.key,
              value: meta.value,
              type: meta.type
            });
          }
        });
      }
    });

    // 4. Batch Set Metafields
    if (metafieldsToSet.length > 0) {
      const setMetaMutation = `
        mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields { id key }
            userErrors { field message }
          }
        }
      `;
      // Chunking if too many
      const chunkSize = 25;
      for (let i = 0; i < metafieldsToSet.length; i += chunkSize) {
        await shopifyQuery(setMetaMutation, { metafields: metafieldsToSet.slice(i, i + chunkSize) }, SHOPIFY_TOKEN);
      }
    }

    // 5. The copy must not share SKUs or barcodes with the original
    const skuClear = await clearCopyIdentifiers({ newProductId: newProduct.id, shopifyQuery: (q, v) => shopifyQuery(q, v, SHOPIFY_TOKEN) });
    const skuWarning = skuClear.failed.length > 0
      ? ` WARNING: could not clear SKU/barcode on ${skuClear.failed.length} variant(s): ${skuClear.failed.slice(0, 5).map((f) => f.title || f.id || '?').join(', ')}. Clear them by hand before going live.`
      : '';

    return res.status(200).json({ 
      success: true, 
      newProductId: newProduct.id,
      newHandle: newProduct.handle,
      skuClear,
      message: `Product duplicated and ${metafieldsToSet.length} metafields migrated. ${SKU_NOTE}${skuWarning}` 
    });

  } catch (error) {
    console.error('Duplication Error:', error);
    return res.status(500).json({ error: error.message });
  }
}
