// Product Lab list filter, in ONE place so the product list and the vendor buttons can never drift apart.
// A "lab item" is a rule whose Shopify tags include one of LAB_TAGS; the tag 'lab-ignore' hides a product.
const LAB_TAGS = ['component:hub', 'component:rim', 'component:spoke', 'component:nipple', 'component:valvestem', 'component:freehub', 'addon', 'accessory', 'spoke', 'nipple', 'valvestem', 'hub', 'rim', 'freehub', 'handbuilt'];

const tagsOf = (r) => (Array.isArray(r && r.tags) ? r.tags.map((t) => String(t).toLowerCase()) : []);
const normalize = (str) => String(str || '').toLowerCase().replace(/×/g, 'x').replace(/\s+/g, ' ').trim();

/** shown in Product Lab at all (has a lab tag, not lab-ignore) */
function isLabItem(r) {
  const t = tagsOf(r);
  if (t.includes('lab-ignore')) return false;
  return t.some((x) => LAB_TAGS.includes(x));
}
/** 'all' or a tag id such as 'component:hub' */
const matchesCategory = (r, category) => !category || category === 'all' || tagsOf(r).includes(String(category).toLowerCase());
const matchesVendor = (r, selectedVendors) => !selectedVendors || selectedVendors.length === 0 || selectedVendors.includes(r.vendor_name);
function matchesSearch(r, search) {
  const tokens = normalize(search).split(' ').filter(Boolean);
  return tokens.length === 0 || tokens.every((tk) => normalize(r.title).includes(tk) || normalize(r.vendor_name).includes(tk));
}

/** the rows the product list shows (before grouping by product) */
function filterLabRules(rules, { category = 'all', selectedVendors = [], search = '' } = {}) {
  return (rules || []).filter((r) => isLabItem(r) && matchesVendor(r, selectedVendors) && matchesCategory(r, category) && matchesSearch(r, search));
}

/**
 * The vendor buttons. With no type chosen ('all') the list is exactly what it was: allVendorNames.
 * With a type chosen: only vendors that have at least one product of that type (same filter as the list, without the vendor test and
 * without the search box, so the buttons do not jump while typing). A vendor that is ticked stays visible so it can be unticked.
 */
function vendorsForCategory(rules, category, allVendorNames, selectedVendors = []) {
  if (!category || category === 'all') return allVendorNames;
  const set = new Set();
  for (const r of rules || []) if (r && r.vendor_name && isLabItem(r) && matchesCategory(r, category)) set.add(r.vendor_name);
  for (const v of selectedVendors) set.add(v);
  return Array.from(set).sort();
}

module.exports = { LAB_TAGS, isLabItem, matchesCategory, matchesVendor, matchesSearch, filterLabRules, vendorsForCategory };
