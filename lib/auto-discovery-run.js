const { SHOPIFY_API_VERSION } = require('./shopify-api-version');
// lib/auto-discovery-run.js
// Auto-discovery of the Watcher: gives every store variant of a product that has a Watcher link a rule row. MOVED unchanged from pages/api/sync.js so it can be tested against a fake database;
// only the shop name and fetch can be injected. It only ever INSERTS (ignoreDuplicates): an existing rule keeps its link, tags and settings. The caller must not run it on a selective
// call (see isSelectiveSync in lib/auto-discovery.js): it treats every store variant that is not in the list it is given as new.
const { mergeBtiNumber } = require('./bti-number');
const { ruleVariantIdSet } = require('./auto-discovery');

async function runAutoDiscovery(adminToken, supabase, initialRules, deps = {}) {
  const doFetch = deps.fetch || fetch;
  const shop = deps.shop || process.env.SHOPIFY_SHOP_NAME;
  const haveRule = ruleVariantIdSet(initialRules);   // every rule row counts as existing, with or without a vendor link (a link-less row means 'the vendor does not make it')
  const productMap = {};
  for (const rule of initialRules) {
    if (!rule.vendor_url) continue; // Skip BTI Sync products and anything without a Vendor URL
    if (!productMap[rule.shopify_product_id]) {
      productMap[rule.shopify_product_id] = { vendor_url: rule.vendor_url, rules: [] };
    }
    productMap[rule.shopify_product_id].rules.push(rule);
  }

  let totalAdded = 0;
  let totalDeleted = 0;

  for (const [productId, data] of Object.entries(productMap)) {
    console.log(`[AUTO-DISCOVERY] Checking Shopify Product ${productId}...`);
    let hasNextPage = true;
    let cursor = null;
    const shopifyVariants = new Map();
    let productTitle, productVendor, productTags;

    while (hasNextPage) {
      const response = await doFetch(`https://${shop}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'X-Shopify-Access-Token': adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `query($id: ID!, $cursor: String) {
            product(id: $id) {
              title vendor tags
              variants(first: 250, after: $cursor) {
                pageInfo { hasNextPage }
                edges {
                  cursor
                  node {
                    id title sku
                    selectedOptions { name value }
                    metafields(first: 10, namespace: "custom") { edges { node { key value } } }
                  }
                }
              }
            }
          }`,
          variables: { id: `gid://shopify/Product/${productId}`, cursor: cursor }
        })
      });
      const resData = await response.json();
      const product = resData.data?.product;
      if (!product) break;

      productTitle = product.title;
      productVendor = product.vendor;
      productTags = product.tags;

      for (const edge of product.variants.edges) {
        const v = edge.node;
        const vId = v.id.split('/').pop();
        shopifyVariants.set(vId, v);
      }
      hasNextPage = product.variants.pageInfo.hasNextPage;
      if (hasNextPage) cursor = product.variants.edges[product.variants.edges.length - 1].cursor;
    }

    if (shopifyVariants.size === 0) continue;

    const existingVariantIds = data.rules.map(r => String(r.shopify_variant_id));
    const toDelete = existingVariantIds.filter(id => !shopifyVariants.has(id));
    if (toDelete.length > 0) {
      console.log(`[AUTO-DISCOVERY] Deleting ${toDelete.length} orphaned rules for product ${productId}.`);
      await supabase.from('watcher_rules').delete().in('shopify_variant_id', toDelete);
      totalDeleted += toDelete.length;
    }

    const newVariants = [];
    for (const [vId, v] of shopifyVariants.entries()) {
      if (!existingVariantIds.includes(vId) && !haveRule.has(vId)) {
        const mappedOptions = {};
        let packSize = 1;
        v.selectedOptions.forEach(opt => { 
          mappedOptions[opt.name] = opt.value; 
          if (opt.name === 'Pack Size') packSize = parseInt(opt.value, 10) || 1;
        });
        mappedOptions.__order = v.selectedOptions.map(o => o.name);
        
        // Inherit custom mappings (like Type or Secure Lock) from existing rules
        if (data.rules.length > 0) {
            const templateOpts = data.rules[0].option_values || {};
            if (templateOpts['Type']) mappedOptions['Type'] = templateOpts['Type'];
            if (templateOpts['Secure Lock v Non-Secure Lock']) mappedOptions['Secure Lock v Non-Secure Lock'] = templateOpts['Secure Lock v Non-Secure Lock'];
        }
        
        const spokeOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('spoke') && k !== 'pack size');
        if (spokeOptNames.length > 0) {
           let val = mappedOptions[spokeOptNames[0]];
           if (!val.toLowerCase().includes('spokes')) {
              mappedOptions[spokeOptNames[0]] = val + ' Spokes';
           }
        }
        
        const mFields = {};
        v.metafields.edges.forEach(e => { mFields[e.node.key] = e.node.value; });

        newVariants.push({
          shopify_product_id: productId,
          shopify_variant_id: vId,
          title: `${productTitle} (${v.title})`.replace(/×/g, 'x').trim(),
          vendor_name: productVendor,
          site_type: 'SHOPIFY',
          option_values: mappedOptions,
          vendor_url: data.vendor_url,
          tags: productTags || [],
          bti_part_number: mergeBtiNumber(mFields.bti_part_number, null),
          bti_inventory_active: mFields.bti_sync_authority === 'true',
          auto_update: true,
          price_adjustment_factor: packSize
        });
      }
    }

    if (newVariants.length > 0) {
      console.log(`[AUTO-DISCOVERY] Adding ${newVariants.length} new variants for product ${productId}.`);
      await supabase.from('watcher_rules').upsert(newVariants, { onConflict: 'shopify_variant_id', ignoreDuplicates: true });   // only ever INSERT: an existing rule keeps its link, tags and settings
      totalAdded += newVariants.length;
    }
  }

  return { totalAdded, totalDeleted };
}

module.exports = { runAutoDiscovery };
