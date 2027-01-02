// lib/books/costs-apply.js
// Jerry types a cost in the "No cost / check" queue. This applies it to lines, optionally saves a rule, and writes an audit row.
// Methods: per_unit (dollars each), per_spoke (dollars per spoke x spokes per unit), percent (percent of the selling price).
// The lines become cost_source 'manual' (or 'rule' when "save as a rule" was ticked) and are frozen from that moment.
const { toMills, millsToStr, toCents, monthOf } = require('./util');

const RULE_TYPE = { per_unit: 'fixed_per_unit', per_spoke: 'per_spoke', percent: 'percent_of_price' };

function unitMillsFor(method, valueMills, line, spokesInput) {
    if (method === 'per_unit') return valueMills;
    if (method === 'percent') return Math.round(toCents(line.unit_price) * 100 * (valueMills / 10000) / 100);
    if (method === 'per_spoke') { const n = Number(spokesInput) || Number(line.spoke_count) || 0; return n > 0 ? valueMills * n : null; }
    return null;
}

/**
 * @param p { store, input, now }
 * input { handle?, title?, vendor?, lineIds?, method, value, spokes?, fromMonth? ('YYYY-MM'), scope? ('queue' | 'all_from_month'), saveRule?, note? }
 * store: findLines(filter) -> rows, updateLine(id, fields), insertRule(rule) -> {id}, audit(row)
 * @returns { ok, error?, updated, skipped, ruleId }
 */
async function applyCost({ store, input, now = new Date() }) {
    const method = String(input.method || '');
    if (!RULE_TYPE[method]) return { ok: false, error: 'Pick how the cost is typed: each, per spoke, or percent.' };
    const valueMills = toMills(input.value);
    if (valueMills === null || valueMills < 0) return { ok: false, error: 'Type the cost as a number, for example 45.50.' };
    if (method === 'percent' && valueMills > 1000000) return { ok: false, error: 'A percent above 100 is not a cost. Check the number.' };
    const lineIds = Array.isArray(input.lineIds) ? input.lineIds.map(Number).filter(Boolean) : null;
    if (!lineIds && !input.handle && !input.title) return { ok: false, error: 'No product or line was chosen.' };
    const scope = input.scope === 'all_from_month' ? 'all_from_month' : 'queue';
    const fromMonth = /^\d{4}-\d{2}$/.test(String(input.fromMonth || '')) ? input.fromMonth : null;
    const lines = await store.findLines({ handle: input.handle || null, title: input.handle ? null : input.title || null, vendor: input.vendor || null, lineIds, onlyQueue: !lineIds && scope === 'queue', fromMonth: scope === 'all_from_month' ? fromMonth : null });
    if (!lines.length) return { ok: false, error: 'No lines matched. Nothing was changed.' };
    const wantRule = !!input.saveRule;
    if (wantRule && !input.handle) return { ok: false, error: 'This is a custom item with no product page, so a rule cannot be saved for it. Untick "save as a rule" (the cost still goes on these lines).' };
    if (method === 'per_spoke' && !Number(input.spokes) && lines.some((l) => !l.spoke_count)) return { ok: false, error: 'Type how many spokes each unit has (for example 32).' };

    let ruleId = null;
    if (wantRule) {
        const rule = { match_handle: input.handle, rule_type: RULE_TYPE[method], value: millsToStr(valueMills), note: input.note || null, active: true };
        if (input.matchChoice) rule.match_choice = String(input.matchChoice).toLowerCase();   // product + variant choice (freehub ignored); needs sql/books_004_cost_choice.sql
        const r = await store.insertRule(rule);
        ruleId = r.id;
    }
    const before = [];
    let updated = 0, skipped = 0;
    for (const l of lines) {
        const mills = unitMillsFor(method, valueMills, l, input.spokes);
        if (mills === null) { skipped += 1; continue; }
        before.push({ id: l.shopify_line_id, order: l.order_number, was: l.unit_cost_at_sale, wasSource: l.cost_source });
        await store.updateLine(l.shopify_line_id, { unit_cost_at_sale: millsToStr(mills), cost_source: wantRule ? 'rule' : 'manual', cost_frozen_at: now.toISOString(), needs_check: false, note: input.note || null });
        updated += 1;
    }
    await store.audit({ action: 'set_cost', target: input.handle || input.title || ('lines:' + (lineIds || []).join(',')), detail: { method, value: millsToStr(valueMills), spokes: input.spokes || null, scope, fromMonth, ruleId, choice: input.matchChoice || null, updated, skipped, lines: before.slice(0, 200) } });
    return { ok: true, updated, skipped, ruleId };
}

module.exports = { applyCost, RULE_TYPE, unitMillsFor };
