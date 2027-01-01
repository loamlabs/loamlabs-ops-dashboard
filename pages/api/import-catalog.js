import { SHOPIFY_API_VERSION } from '../../lib/shopify-api-version';
import { createClient } from '@supabase/supabase-js';
import { mergeBtiNumber } from '../../lib/bti-number';
import { splitImportBatch } from '../../lib/import-keep-rules';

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


const EXCLUDED_TAGS = ['tires', 'rotor', 'tubeless-tape', 'forgebond', 'coloring-kit', 'wheelbuildingtools', 'fillmore-capkit', 'apparel', 'loamlabs10', 'assembly-service'];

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

async function fetchAllVariants(adminToken, productId, initialConnection) {
  let allEdges = [...initialConnection.edges];
  let hasNext = initialConnection.pageInfo?.hasNextPage;
  let cursor = initialConnection.edges[initialConnection.edges.length - 1]?.cursor;

  while (hasNext && cursor) {
    const response = await fetch(`https://${process.env.SHOPIFY_SHOP_NAME}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': adminToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `query($id: ID!, $after: String) {
          product(id: $id) {
            variants(first: 250, after: $after) {
              pageInfo { hasNextPage }
              edges {
                cursor
                node {
                  id
                  title
                  barcode
                  sku
                  selectedOptions { name value }
                  metafields(first: 10, namespace: "custom") {
                    edges {
                      node {
                        key
                        value
                      }
                    }
                  }
                }
              }
            }
          }
        }`,
        variables: { id: productId, after: cursor }
      })
    });
    const data = await response.json();
    if (data.errors) {
      console.error(`[API] fetchAllVariants returned errors for ${productId}:`, JSON.stringify(data.errors));
      break;
    }
    const connection = data.data?.product?.variants;
    if (connection && connection.edges) {
      allEdges = allEdges.concat(connection.edges);
      hasNext = connection.pageInfo?.hasNextPage;
      cursor = connection.edges[connection.edges.length - 1]?.cursor;
    } else {
      hasNext = false;
    }
  }
  return allEdges;
}

export default async function handler(req, res) {
  if (!checkSupabase(res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  if (req.headers['x-dashboard-auth']?.trim() !== process.env.DASHBOARD_PASSWORD?.trim()) return res.status(401).json({ error: 'Unauthorized' });

  try {
    if (req.body?.resetFactors) {
      const { error } = await supabase.from('watcher_rules').update({ price_adjustment_factor: 1.0 }).neq('title', 'XXX');
      if (error) throw error;
      return res.status(200).json({ success: true, count: 'all' });
    }

    const adminToken = await getShopifyToken();
    const vendorFilter = req.body?.vendor;
    const productIdFilter = req.body?.productId;
    let hasNextPage = true;
    let cursor = null;
    let importedTotal = 0;

    while (hasNextPage) {
      const queryArg = productIdFilter ? `id:${productIdFilter}` : `status:active`;
      const response = await fetch(`https://${process.env.SHOPIFY_SHOP_NAME}.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'X-Shopify-Access-Token': adminToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: `query($after: String, $query: String) { 
            products(first: 50, after: $after, query: $query) { 
              pageInfo { hasNextPage } 
              edges { 
                cursor 
                node { 
                  id title vendor tags 
                  variants(first: 250) { 
                    pageInfo { hasNextPage }
                    edges { 
                      cursor 
                      node { 
                        id 
                        title 
                        barcode
                        sku
                        selectedOptions { name value } 
                        metafields(first: 10, namespace: "custom") {
                          edges {
                            node {
                              key
                              value
                            }
                          }
                        }
                      } 
                    } 
                  } 
                } 
              } 
            } 
          }`,
          variables: { after: cursor, query: queryArg }
        })
      });

      const data = await response.json();
      const products = data.data?.products?.edges || [];
      if (products.length === 0) break;

      const filtered = products.filter(edge => {
        const tags = (edge.node.tags || []).map(t => t.toLowerCase());
        const vendor = edge.node.vendor?.toLowerCase() || '';
        if (vendorFilter && vendor !== vendorFilter.toLowerCase()) return false;
        return !tags.some(tag => EXCLUDED_TAGS.includes(tag)) && vendor !== 'your own component';
      });

      if (filtered.length > 0) {
        let variantBatch = [];
        for (const p of filtered) {
          const seenTechnicalSpecs = new Set();
          const allVariantEdges = await fetchAllVariants(adminToken, p.node.id, p.node.variants);

          for (const v of allVariantEdges) {
            const mappedOptions = {};
            v.node.selectedOptions.forEach(opt => { mappedOptions[opt.name] = opt.value; });
            mappedOptions.__order = v.node.selectedOptions.map(o => o.name);

            const isRim = p.node.title.toLowerCase().includes('rim');
            const isWheelset = p.node.title.toLowerCase().includes('wheel');
            const isSpoke = p.node.title.toLowerCase().includes('spoke');
            const spokeOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('spoke'));
            const spokeCountValue = spokeOptNames.length > 0 ? mappedOptions[spokeOptNames[0]] : 'Std';

            let colorOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('color'));
            let colorValue = colorOptNames.length > 0 ? mappedOptions[colorOptNames[0]] : '';

            let technicalKey = `${p.node.id}-${spokeCountValue}-${colorValue}`;
            let titleSuffix = colorValue && spokeCountValue !== 'Std' ? `(${spokeCountValue} / ${colorValue})` : colorValue ? `(${colorValue})` : `(${spokeCountValue})`;

            if (isRim) {
              const sizeOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('size'));
              const colorOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('color'));
              
              const sizeValue = sizeOptNames.length > 0 ? mappedOptions[sizeOptNames[0]] : '';
              const colorValue = colorOptNames.length > 0 ? mappedOptions[colorOptNames[0]] : '';
              
              technicalKey = `${p.node.id}-${spokeCountValue}-${sizeValue}-${colorValue}`;
              
              const parts = [];
              if (sizeValue) parts.push(sizeValue);
              if (colorValue) parts.push(colorValue);
              if (spokeCountValue !== 'Std') parts.push(spokeCountValue);
              
              titleSuffix = parts.length > 0 ? `(${parts.join(' / ')})` : '';
            } else if (isSpoke) {
              const lengthOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('length') || k.toLowerCase().includes('size'));
              const lengthValue = lengthOptNames.length > 0 ? mappedOptions[lengthOptNames[0]] : '';
              
              technicalKey = `${p.node.id}-${colorValue}-${lengthValue}-${spokeCountValue}`;
              
              const parts = [];
              if (colorValue) parts.push(colorValue);
              if (lengthValue) parts.push(lengthValue);
              if (spokeCountValue !== 'Std') parts.push(spokeCountValue);
              
              titleSuffix = parts.length > 0 ? `(${parts.join(' / ')})` : '';
            } else if (p.node.title.toLowerCase().includes('valve')) {
              // Valve Stems usually have Color and Length
              const lengthOptNames = Object.keys(mappedOptions).filter(k => k.toLowerCase().includes('length') || k.toLowerCase().includes('size'));
              const lengthValue = lengthOptNames.length > 0 ? mappedOptions[lengthOptNames[0]] : '';
              
              technicalKey = `${p.node.id}-${colorValue}-${lengthValue}`;
              const parts = [];
              if (colorValue) parts.push(colorValue);
              if (lengthValue) parts.push(lengthValue);
              titleSuffix = parts.length > 0 ? `(${parts.join(' / ')})` : '';
            } else if (isWheelset || p.node.title.toLowerCase().includes('hub')) {
              // Extract all variants precisely
              technicalKey = `${p.node.id}-${v.node.id}`;
              const parts = Object.entries(mappedOptions).filter(([k, val]) => k !== '__order' && Boolean(val)).map(([k, val]) => val);
              titleSuffix = parts.length > 0 ? `(${parts.join(' / ')})` : '';
            }

            if (!seenTechnicalSpecs.has(technicalKey)) {
              seenTechnicalSpecs.add(technicalKey);

              const mFields = {};
              v.node.metafields.edges.forEach(edge => {
                mFields[edge.node.key] = edge.node.value;
              });

              variantBatch.push({
                shopify_product_id: p.node.id.split('/').pop(),
                shopify_variant_id: v.node.id.split('/').pop(),
                title: `${p.node.title} ${titleSuffix}`.replace(/×/g, 'x').trim(),
                vendor_name: p.node.vendor,
                site_type: 'SHOPIFY',
                option_values: mappedOptions,
                bti_part_number: v.node.btiPart?.value || mFields.bti_part_number || null,
                bti_inventory_active: v.node.btiMonitor?.value === 'true' || mFields.bti_sync_authority === 'true',
                tags: p.node.tags || [],
                // Audit Metafields
                wheel_spec_position: mFields.wheel_spec_position || mFields.position || null,
                wheel_spec_brake_interface: mFields.wheel_spec_brake_interface || mFields.brake_interface || null,
                wheel_spec_hub_spacing: mFields.wheel_spec_hub_spacing || mFields.hub_spacing || null,
                wheel_spec_rim_size: mFields.wheel_spec_rim_size || mFields.rim_size || null,
                rim_erd: mFields.rim_erd || null,
                internal_width_mm: mFields.internal_width_mm || null,
                inventory_alert_threshold: mFields.inventory_alert_threshold || null,
                hub_manual_cross_value: mFields.hub_manual_cross_value || null
              });
            }
          }
        }
        
        if (variantBatch.length > 0) {
          // Never replace a real stored BTI part number with blank or IGNORE (see lib/bti-number.js)
          const storedNumbers = new Map();
          const ids = variantBatch.map(r => r.shopify_variant_id);
          for (let i = 0; i < ids.length; i += 150) {
            const { data: existing, error: existingError } = await supabase.from('watcher_rules').select('shopify_variant_id, bti_part_number').in('shopify_variant_id', ids.slice(i, i + 150));
            if (existingError) throw existingError;
            (existing || []).forEach(r => storedNumbers.set(String(r.shopify_variant_id), r.bti_part_number));
          }
          variantBatch.forEach(r => { r.bti_part_number = mergeBtiNumber(r.bti_part_number, storedNumbers.get(String(r.shopify_variant_id))); });

          // A rule that exists keeps its title, options and tags (they drive the Watcher); only new variants get a full row (lib/import-keep-rules.js)
          const { fresh, refresh } = splitImportBatch(variantBatch, new Set(storedNumbers.keys()));
          if (fresh.length > 0) {
            const { error: upsertError } = await supabase.from('watcher_rules').upsert(fresh, { onConflict: 'shopify_variant_id', ignoreDuplicates: true });
            if (upsertError) throw upsertError;
          }
          for (let i = 0; i < refresh.length; i += 20) {
            const results = await Promise.all(refresh.slice(i, i + 20).map(r => Object.keys(r.fields).length ? supabase.from('watcher_rules').update(r.fields).eq('shopify_variant_id', r.shopify_variant_id) : { error: null }));
            const failed = results.find(x => x.error); if (failed) throw failed.error;
          }
          importedTotal += variantBatch.length;
        }
      }
      
      hasNextPage = data.data.products.pageInfo.hasNextPage;
      if (hasNextPage) cursor = products[products.length - 1].cursor;
    }

    res.status(200).json({ success: true, count: importedTotal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
