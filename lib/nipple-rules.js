// lib/nipple-rules.js
// Vendor Watcher rules for the Sapim nipple products bought from Velonix (Dec 24). Pure functions, no store or database access.
//   buildRules(links, ours, snapshot)  one watcher_rules row per variant: Velonix handle + variant id, option_values taken from the vendor's own title
//   velonixNippleMatch(options, title) the exact match the Watcher uses for rules tagged 'nipples' (whole segments, so "Green" never matches "Bright Green")
//   dryRun(rules, ours, snapshot)      what the Watcher would do today, per product, changing nothing
// Rules carry the tags 'nipples' (exact match + no price writes: the title also says Nipples), 'stock-only' (never a price write) and 'baseline'
// (evaluated, nothing written until Jerry removes the tag).
const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
const seg = (title) => norm(title).toLowerCase().split('/').map((s) => s.trim()).filter(Boolean);

/** Velonix public titles look like "12mm / Non-Secure Lock / Black" or "Polyax / Secure Lock / Black" (double square page) */
function optionsFromTitle(publicTitle) {
  const o = {};
  for (const s of norm(publicTitle).split('/').map((x) => x.trim())) {
    if (/^\d+(\.\d+)?\s*mm$/i.test(s)) o.Length = s.replace(/\s+/g, '').toLowerCase();
    else if (/secure lock/i.test(s)) o['Secure Lock v Non-Secure Lock'] = /non-secure/i.test(s) ? 'Non-Secure Lock' : 'Secure Lock';
    else if (/^(polyax|classic)$/i.test(s)) o.Type = s;
    else o.Color = s;
  }
  return o;
}

/** exact segment match (a Pack Size option is ours, Velonix has none, so it is never compared): every option the rule carries must equal one whole segment of the vendor title (colors compare "turquoise" with Velonix's "Turqoise") */
function velonixNippleMatch(options, publicTitle) {
  const parts = seg(publicTitle);
  const want = [];
  for (const [k, v] of Object.entries(options || {})) { if (k !== '__order' && !/pack/i.test(k) && v) want.push(norm(v).toLowerCase()); }
  if (!want.length) return false;
  const fix = (s) => (s === 'turquoise' ? 'turqoise' : s);
  return want.every((w) => parts.includes(fix(w)) || parts.includes(w));
}

function parseCsv(text) {
  const lines = String(text).trim().split(/\r?\n/); const head = lines.shift().split(',');
  return lines.map((l) => { const c = l.split(','); return Object.fromEntries(head.map((h, i) => [h, c[i]])); });
}
function parseSnapshot(text) {
  const map = new Map();
  for (const l of String(text).trim().split(/\r?\n/)) { const [handle, id, title, avail] = l.split('|'); map.set(id, { handle, id, title, available: avail === '1' }); }
  return map;
}

function buildRules(links, ours, snapshot) {
  const byVariant = new Map(ours.map((o) => [String(o.vid), o]));
  const rules = [];
  for (const l of links) {
    const o = byVariant.get(String(l.shopify_variant_id)), s = snapshot.get(String(l.velonix_variant_id));
    if (!o) throw new Error('variant not in our list: ' + l.shopify_variant_id);
    if (!s) throw new Error('variant not in the Velonix read: ' + l.velonix_variant_id);
    rules.push({
      shopify_product_id: String(l.shopify_product_id), shopify_variant_id: String(l.shopify_variant_id),
      title: o.ptitle + ' (' + o.vtitle + ')', vendor_name: 'Velonix', site_type: 'SHOPIFY',
      option_values: optionsFromTitle(s.title), tags: ['nipples', 'stock-only', 'baseline'],
      vendor_url: 'https://velonixcyclesupply.com/products/' + l.velonix_handle,
      auto_update: true, needs_review: false, price_adjustment_factor: 1.0, last_availability: false,
    });
  }
  return rules;
}

/** what one Watcher run would do today for each rule: the stock write only flips inventory policy (opens when Velonix has it and we hold none; closes when it does not) */
function dryRun(rules, ours, snapshot, vendorPages) {
  const byVariant = new Map(ours.map((o) => [String(o.vid), o]));
  const pages = vendorPages || new Map();
  const rows = [];
  for (const r of rules) {
    const o = byVariant.get(r.shopify_variant_id);
    const handle = r.vendor_url.split('/').pop();
    const cands = [...snapshot.values()].filter((s) => s.handle === handle && velonixNippleMatch(r.option_values, s.title));
    const vendorIn = cands.length ? cands.some((c) => c.available) : null;
    let action = 'no match (check the rule)';
    if (cands.length > 1) action = 'AMBIGUOUS: ' + cands.length + ' vendor variants match';
    else if (cands.length === 1) {
      const qty = o.qty || 0;
      if (qty > 0) action = 'none (we hold stock)';
      else if (!vendorIn && o.policy === 'CONTINUE') action = 'close (DENY)';
      else if (vendorIn && o.policy === 'DENY') action = 'open (CONTINUE)';
      else action = 'none (already ' + o.policy + ')';
    }
    rows.push({ product: o.ptitle, variant: o.vtitle, vendorTitle: cands[0] ? cands[0].title : '', matches: cands.length, vendorInStock: vendorIn, policy: o.policy, action });
  }
  return rows;
}
module.exports = { optionsFromTitle, velonixNippleMatch, parseCsv, parseSnapshot, buildRules, dryRun };
