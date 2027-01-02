// lib/books/queue-actions.js  the "No cost / check" page: option names, group cards, saving a cost for a group, the cost CSV out and in.
const { buildGroupedQueue, groupLineIds, groupCsvHead } = require('./queue-groups');
const { applyCost } = require('./costs-apply');
const { toCsv, centsToStr, parseCsv, toMills } = require('./util');
const RT = require('./report-types');

/** option names per product (for finding the freehub option). Cached in books_settings; missing products are read from Shopify (read only). Never fails the page. */
async function loadOptionNames({ store, makeGql, productIds }) {
    let cache = {};
    try { cache = (await store.getSetting('product_options', {})) || {}; } catch (e) { cache = {}; }
    const missing = [...new Set(productIds.filter(Boolean))].filter((id) => !(id in cache));
    if (missing.length && makeGql) {
        try {
            const gql = await makeGql();
            for (let i = 0; i < missing.length; i += 40) {
                const chunk = missing.slice(i, i + 40);
                const data = await gql('query($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id options { name } } } }', { ids: chunk.map((id) => `gid://shopify/Product/${id}`) });
                for (const n of data.nodes || []) if (n && n.id) cache[Number(String(n.id).split('/').pop())] = (n.options || []).map((o) => o.name);
                for (const id of chunk) if (!(id in cache)) cache[id] = [];
            }
            await store.setSetting('product_options', cache);
        } catch (e) { /* the page still works: the freehub is then found by its value */ }
    }
    return cache;
}

async function loadQueue({ store, makeGql, query, typeOf }) {
    const [queueLines, costLines] = await Promise.all([store.loadQueueLines(), store.loadCostLines()]);
    const optionNames = await loadOptionNames({ store, makeGql, productIds: queueLines.map((l) => l.product_id) });
    const split = new Set(String(query.split || '').split(',').filter(Boolean));
    const opts = { queueLines, costLines, optionNames, split, typeOf, vendor: String(query.vendor || ''), type: String(query.type || ''), minSales: query.min ? Math.round(Number(query.min) * 100) || 0 : 0 };
    return { ...buildGroupedQueue(opts), optionNames, queueLines, costLines, split };
}

/** save a cost for one group card (or a service product at 0) */
async function applyGroup({ store, input, q, now }) {
    const group = [...q.groups, ...q.services].find((g) => g.id === input.groupId);
    if (!group) return { ok: false, error: 'That group is not in the queue any more (it may have been filled in). Refresh the page.' };
    const scope = input.scope === 'all_from_month' ? 'all_from_month' : 'queue';
    const lineIds = groupLineIds({ lines: scope === 'all_from_month' ? q.costLines : q.queueLines, group, optionNames: q.optionNames, scope, fromMonth: /^\d{4}-\d{2}$/.test(String(input.fromMonth || '')) ? input.fromMonth : null });
    if (!lineIds.length) return { ok: false, error: 'No lines matched. Nothing was changed.' };
    const base = { lineIds, handle: group.handle, title: group.title, vendor: group.vendor, method: input.method, value: input.value, spokes: input.spokes, saveRule: !!input.saveRule && !!group.handle, scope, note: input.service ? 'service or labour: no product cost' : input.note };
    if (input.saveRule && !group.handle) return { ok: false, error: 'This is a custom item with no product page, so a rule cannot be saved for it. Untick "save as a rule" (the cost still goes on these lines).' };
    const choice = input.service ? '' : group.choiceKey;
    try { return await applyCost({ store, input: { ...base, matchChoice: choice || null }, now }); }
    catch (e) {
        if (/match_choice/i.test(String(e.message))) return { ok: false, needsSql: true, error: 'A rule for one variant choice needs one more column. Run sql/books_004_cost_choice.sql once in Supabase (SQL Editor), then try again. Nothing was changed.' };
        throw e;
    }
}

function queueCsv(q) {
    const rows = [...q.services, ...q.groups].map((g) => [g.id, g.title, g.vendor, g.label + (g.hadFreehub && !g.split ? ' / any freehub' : ''), g.lines, g.units, centsToStr(g.sales), g.priceLow === null ? '' : centsToStr(g.priceLow), g.priceHigh === null ? '' : centsToStr(g.priceHigh), centsToStr(g.estUnit), '', '']);
    return toCsv(groupCsvHead, rows);
}

/** read a filled CSV against the current queue. Returns { change[], skipped, errors[], totalSales } */
function previewCsv(q, csvText) {
    const rows = parseCsv(csvText);
    if (!rows.length) return { ok: false, error: 'The file is empty.' };
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = (n) => head.indexOf(n);
    if (col('group_id') < 0 || col('unit_cost') < 0 || col('percent_of_price') < 0) return { ok: false, error: 'This is not the queue file. It needs the columns group_id, unit_cost and percent_of_price (download the queue CSV and fill those two).' };
    const byId = new Map([...q.services, ...q.groups].map((g) => [g.id, g]));
    const out = { ok: true, change: [], skipped: 0, errors: [], totalSales: 0 };
    rows.slice(1).forEach((r, i) => {
        const id = (r[col('group_id')] || '').trim(), uc = (r[col('unit_cost')] || '').trim(), pc = (r[col('percent_of_price')] || '').trim();
        const line = i + 2;
        if (!uc && !pc) { out.skipped += 1; return; }
        const g = byId.get(id);
        if (!g) { out.errors.push({ row: line, message: 'This group is not in the queue (already filled in, or the file is old).' }); return; }
        if (uc && pc) { out.errors.push({ row: line, message: 'Fill unit_cost OR percent_of_price, not both.' }); return; }
        const num = toMills(uc || pc);
        if (num === null || num < 0) { out.errors.push({ row: line, message: 'The number is not readable: ' + (uc || pc).slice(0, 20) }); return; }
        if (pc && num > 1000000) { out.errors.push({ row: line, message: 'A percent above 100 is not a cost.' }); return; }
        out.change.push({ groupId: id, product: g.title, choice: g.label, lines: g.lines, sales: g.sales, method: uc ? 'per_unit' : 'percent', value: uc || pc });
        out.totalSales += g.sales;
    });
    return out;
}
async function applyCsv({ store, q, csvText, now }) {
    const pv = previewCsv(q, csvText);
    if (!pv.ok) return pv;
    const results = []; let lines = 0;
    for (const c of pv.change) {
        const r = await applyGroup({ store, q, now, input: { groupId: c.groupId, method: c.method, value: c.value, saveRule: true, scope: 'queue' } });
        results.push({ product: c.product, choice: c.choice, ok: !!r.ok, error: r.error || null, updated: r.updated || 0 });
        if (r.ok) lines += r.updated;
        if (r.needsSql) break;
    }
    await store.audit({ action: 'queue_csv_apply', target: 'cost queue', detail: { rows: pv.change.length, applied: results.filter((x) => x.ok).length, lines } });
    return { ok: true, applied: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok), lines, results };
}
module.exports = { loadOptionNames, loadQueue, applyGroup, queueCsv, previewCsv, applyCsv };
