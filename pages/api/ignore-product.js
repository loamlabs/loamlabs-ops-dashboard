import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
import { createClient } from '@supabase/supabase-js';


// Initialize Supabase only if credentials exist
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = (supabaseUrl && supabaseKey) ? createClient(supabaseUrl, supabaseKey) : null;

// Helper to check supabase
const checkSupabase = (res) => {
  if (!supabase) {
    res.status(500).json({ 
      error: 'Supabase configuration is missing. Please check the server environment variables.',
      details: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is undefined.'
    });
    return false;
  }
  return true;
};


async function getShopifyToken() {
  const response = await fetch(`https://${process.env.SHOPIFY_SHOP_NAME}.myshopify.com/admin/oauth/access_token`, {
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

export default async function handler(req, res) {
  if (!checkSupabase(res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (req.headers['x-dashboard-auth']?.trim() !== process.env.DASHBOARD_PASSWORD?.trim()) return res.status(401).json({ error: 'Unauthorized' });

  const { product_ids } = req.body;
  
  if (!product_ids || !Array.isArray(product_ids) || product_ids.length === 0) {
    return res.status(400).json({ error: 'Missing or invalid product_ids array' });
  }

  try {
    const adminToken = await getShopifyToken();
    if (!adminToken) throw new Error("Missing Shopify Token");

    // Deduplicate array
    const uniqueIds = [...new Set(product_ids)];

    for (const pid of uniqueIds) {
      const productGid = `gid://shopify/Product/${pid}`;
      
      const IGNORE_TAG = "watcher-ignore";
      const updateRes = await fetch(`https://${process.env.SHOPIFY_SHOP_NAME}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'X-Shopify-Access-Token': adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `mutation tagsAdd($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } } }`,
          variables: { id: productGid, tags: [IGNORE_TAG] }
        })
      });
      
      const updateData = await updateRes.json();
      if (updateData.errors) {
          console.error("Shopify GraphQL Root Error:", updateData.errors);
      }
      if (updateData.data?.tagsAdd?.userErrors?.length > 0) {
         console.error("Shopify Mutate Error:", updateData.data.tagsAdd.userErrors);
      }
    }

    // Purge all variants of the targeted products from Supabase natively using a vectorized IN block mapped precisely to Strings to safely bypass Javascript BigInt arithmetic limits
    const stringifiedIds = uniqueIds.map(id => id.toString());
    await supabase.from('watcher_rules').delete().in('shopify_product_id', stringifiedIds);

    res.status(200).json({ success: true, count: uniqueIds.length });
  } catch (err) {
    console.error("Ignore API Error:", err);
    res.status(500).json({ error: err.message });
  }
}
