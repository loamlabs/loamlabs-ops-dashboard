// lib/import-keep-rules.js
// PURE. The Catalog Import must never overwrite what a Watcher rule already holds. On Dec 31 2026 it replaced title, option_values and tags of existing rules
// (tags such as nipples, stock-only, price-add-10, watcher-ignore drive the Watcher), which broke the next morning's run. A rule that exists keeps those fields;
// only the audit columns that come from the store are refreshed. A variant without a rule gets a full new row.

/** columns a re-import may refresh on a rule that already exists (they are read from the store, never hand-set on the rule) */
const REFRESH_FIELDS = ['wheel_spec_position', 'wheel_spec_brake_interface', 'wheel_spec_hub_spacing', 'wheel_spec_rim_size', 'rim_erd', 'internal_width_mm', 'inventory_alert_threshold', 'hub_manual_cross_value', 'bti_part_number', 'bti_inventory_active'];

/** @param {object[]} batch full import rows  @param {Set<string>} existingIds shopify_variant_id values that already have a rule
 *  @returns {{ fresh: object[], refresh: { shopify_variant_id: string, fields: object }[] }} */
function splitImportBatch(batch, existingIds) {
    const fresh = [], refresh = [];
    for (const row of batch) {
        if (existingIds.has(String(row.shopify_variant_id))) {
            const fields = {};
            for (const k of REFRESH_FIELDS) if (row[k] !== undefined && row[k] !== null) fields[k] = row[k];   // a blank from the store never erases a stored value
            refresh.push({ shopify_variant_id: row.shopify_variant_id, fields });
        } else fresh.push(row);
    }
    return { fresh, refresh };
}

module.exports = { REFRESH_FIELDS, splitImportBatch };
