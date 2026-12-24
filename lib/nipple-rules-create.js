// Creates the Velonix Watcher rules for the 8 Sapim nipple products (data/nipple-rule../data/nipple-rules/nipple_rules.json).
// DRY RUN by default (reads nothing from the store, writes nothing). Add --write to insert into watcher_rules (skips variants that already have a rule).
// Rules start with the tag 'baseline': the Watcher evaluates them and only reports. Remove the tag from the rules to let them change stock.
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env.local') });
const fs = require('fs');
const rules = require('../data/nipple-rules/nipple_rules.json');
(async () => {
  console.log(`${rules.length} rules for ${new Set(rules.map((r) => r.shopify_product_id)).size} products`);
  if (!process.argv.includes('--write')) { console.log('Dry run only. Add --write to insert.'); return; }
  const { createClient } = require('@supabase/supabase-js');
  const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  const ids = rules.map((r) => r.shopify_variant_id);
  const { data: have, error } = await supabase.from('watcher_rules').select('shopify_variant_id').in('shopify_variant_id', ids);
  if (error) throw error;
  const skip = new Set((have || []).map((h) => String(h.shopify_variant_id)));
  const todo = rules.filter((r) => !skip.has(r.shopify_variant_id));
  for (let i = 0; i < todo.length; i += 50) { const { error: e } = await supabase.from('watcher_rules').insert(todo.slice(i, i + 50)); if (e) throw e; }
  console.log(`Inserted ${todo.length}, skipped ${skip.size} that already had a rule.`);
})().catch((e) => { console.error(e); process.exit(1); });
