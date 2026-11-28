// lib/auto-discovery.js
// Which store variants already have a Watcher rule? PURE.
// Auto-discovery adds a rule for every store variant "without one". A variant counts as having one when ANY rule row exists for it,
// with or without a vendor link: a row without a link is how we say "the vendor does not make this" (links cleared, or watcher-ignore).
// Before (Nov 26): only rows WITH a link counted, so discovery re-created every link-less row with the product's first link and undid the clean-up.

/** @returns {Set<string>} variant ids of every rule row given, whatever its vendor_url */
function ruleVariantIdSet(rules) {
    return new Set((Array.isArray(rules) ? rules : []).filter((r) => r && r.shopify_variant_id != null).map((r) => String(r.shopify_variant_id)));
}

/** @returns {string[]} store variant ids that need a new rule */
function variantsNeedingRules(storeVariantIds, rules) {
    const have = ruleVariantIdSet(rules);
    return [...storeVariantIds].map(String).filter((id) => !have.has(id));
}

/**
 * Is this sync call SELECTIVE, that is, does it hand the sync only some of a product's rules (the dashboard's Approve / "Run live sync for this item": `ruleIds` in the body, or `id`)?
 * Auto-discovery must not run then: it treats every store variant that is missing from the list it was given as "new" and used to re-write those rules with the first rule's
 * link and the product's tags (Nov 28: an approval of 2 rules reset the other 52 rules of "Project321 G3 Front Hub - Centerlock"). A whole-product or whole-vendor call is complete and still discovers.
 * @param {{body?:object, query?:object}} req
 */
function isSelectiveSync(req) {
    const ids = req && req.body && req.body.ruleIds;
    if (Array.isArray(ids) && ids.length > 0) return true;
    if (req && req.query && req.query.id) return true;
    return !!((req && req.body && req.body.productId) || (req && req.query && req.query.productId));   // one product: the list is complete for it, but only a whole-vendor or full run discovers
}

module.exports = { ruleVariantIdSet, variantsNeedingRules, isSelectiveSync };
