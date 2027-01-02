// lib/books/sync.js
// Shopify -> books_ tables. READ ONLY on the Shopify side; safe to re-run (every write is an upsert by Shopify id).
//   first run : every order created from 2026-01-01 (New York midnight), oldest first, resumable
//   later runs: orders changed since the last run (minus 15 minutes of overlap)
// Frozen cost: once a line has a real cost (shopify / shopify_backfill / rule / manual) no later sync changes it. Estimates are re-worked each sync.
const { mapOrder, orderRow, refundRow, taxRow, checkScopes, readOrdersPage, readMoreLines, readPayouts, mapLine } = require('./shopify-read');
const { chooseCost, isFrozenSource } = require('./costs');
const { centsToStr, millsToStr } = require('./util');
const { choiceKeys } = require('./choice');

const HISTORY_FROM = '2026-01-01T05:00:00Z';   // midnight New York (EST) on Jan 1 2026
const OVERLAP_MS = 15 * 60 * 1000;

/** the DB row for a line, applying the frozen-cost rule. existing = the row already stored (or undefined). */
function buildLineRow(line, existing, { rules, fallbackMarginPct, now, productOptions = {} }) {
    let cost;
    if (existing && isFrozenSource(existing.cost_source) && existing.cost_frozen_at) {
        cost = { unit_cost_at_sale: existing.unit_cost_at_sale, cost_source: existing.cost_source, cost_frozen_at: existing.cost_frozen_at, needs_check: existing.needs_check, note: existing.note };
    } else {
        const ck = choiceKeys(line.variant_title, productOptions[line.product_id]);
        const c = chooseCost({ ...line, choice_key: ck.ignoring, choice_full: ck.full }, { rules, fallbackMarginPct });
        cost = { unit_cost_at_sale: millsToStr(c.unit_cost_mills), cost_source: c.cost_source, cost_frozen_at: isFrozenSource(c.cost_source) ? now.toISOString() : null, needs_check: c.needs_check, note: c.note };
    }
    return {
        shopify_line_id: line.shopify_line_id, shopify_order_id: line.shopify_order_id, order_number: line.order_number, order_date: line.order_date,
        product_id: line.product_id, variant_id: line.variant_id, product_title: line.product_title, variant_title: line.variant_title, product_handle: line.product_handle,
        vendor: line.vendor, product_type: line.product_type, sku: line.sku, quantity: line.quantity, unit_price: centsToStr(line.unit_price_cents), line_discount: centsToStr(line.line_discount_cents),
        spoke_count: line.spoke_count, ...cost, test_order: line.test_order, excluded: line.excluded, synced_at: now.toISOString(),
    };
}

/**
 * @param p { store, gql, now?, budgetMs?, maxPages? }
 * store: getSyncState, setSyncState, getSettings, getRules, getExistingLines(ids), savePage({orders,lines,taxes,refunds,orderIds,keep}), upsertPayouts(rows)
 * @returns { ok, done, error?, pages, orders, lines, warnings[], payouts }
 */
async function runSync({ store, gql, now = new Date(), budgetMs = 45000, maxPages = 1000 }) {
    const started = Date.now();
    const state = await store.getSyncState();
    const warnings = [];
    let scopes;
    try { scopes = await checkScopes(gql); } catch (e) {
        const error = 'Could not ask Shopify which permissions the app has: ' + String(e.message).slice(0, 120);
        await store.setSyncState({ ...state, lastError: error, lastErrorAt: now.toISOString() });
        return { ok: false, error, pages: 0, orders: 0, lines: 0, warnings };
    }
    if (!scopes.canReadOrders) {
        const error = 'The Shopify app behind the dashboard cannot read orders yet. In the Shopify dev dashboard add the permissions: ' + scopes.missing.map((m) => m.handle).join(', ') + '. Then release the new version and approve it in the store. Nothing was read or changed.';
        await store.setSyncState({ ...state, lastError: error, lastErrorAt: now.toISOString(), missingScopes: scopes.missing });
        return { ok: false, error, missingScopes: scopes.missing, pages: 0, orders: 0, lines: 0, warnings };
    }
    if (!state.initialDone && !scopes.canReadOld) {
        const error = 'The app can read only the last 60 days of orders. Add the permission read_all_orders in the Shopify dev dashboard (Shopify may ask you to request it) so the 2026 history can be loaded. Nothing was read.';
        await store.setSyncState({ ...state, lastError: error, lastErrorAt: now.toISOString(), missingScopes: scopes.missing });
        return { ok: false, error, missingScopes: scopes.missing, pages: 0, orders: 0, lines: 0, warnings };
    }
    let run = state.run;
    if (!run) run = state.initialDone ? { mode: 'updated', since: new Date(new Date(state.lastSyncedAt).getTime() - OVERLAP_MS).toISOString(), cursor: null, startedAt: now.toISOString() } : { mode: 'created', since: HISTORY_FROM, cursor: null, startedAt: now.toISOString() };
    const settings = await store.getSettings();
    const rules = await store.getRules();
    let pages = 0, orders = 0, lines = 0, done = false, noAddress = false;
    try {
        for (; pages < maxPages;) {
            let page;
            try { page = await readOrdersPage(gql, { mode: run.mode, since: run.since, cursor: run.cursor, noAddress }); } catch (e) {
                // the ship-to state is protected customer data: without that approval, read orders without it (tax is then told apart by what Shopify says about who is liable)
                if (noAddress || !/protected customer data|shippingAddress|not approved|access denied/i.test(String(e.message))) throw e;
                noAddress = true; warnings.push('Ship-to state could not be read (Shopify protected customer data is not approved for the app), so sales tax is sorted by what Shopify says about who remits it.');
                page = await readOrdersPage(gql, { mode: run.mode, since: run.since, cursor: run.cursor, noAddress });
            }
            const mapped = page.nodes.map((n) => mapOrder(n));
            for (const m of mapped) {
                if (m.moreLines && m.lineCursor) {
                    const extra = await readMoreLines(gql, m.gid, m.lineCursor);
                    m.lines.push(...extra.map((li) => mapLine(li, m.order)));
                    m.order.gross_cents = m.lines.reduce((s, l) => s + l.unit_price_cents * l.quantity, 0);
                    m.order.discounts_cents = Math.max(m.order.order_discount_cents || 0, m.lines.reduce((s, l) => s + l.line_discount_cents, 0));
                }
            }
            const allLines = mapped.flatMap((m) => m.lines);
            const existing = await store.getExistingLines(allLines.map((l) => l.shopify_line_id));
            const lineRows = allLines.map((l) => buildLineRow(l, existing[l.shopify_line_id], { rules, fallbackMarginPct: settings.fallbackMarginPct, now, productOptions: settings.productOptions || {} }));
            await store.savePage({
                orders: mapped.map((m) => orderRow(m.order)),
                lines: lineRows,
                taxes: mapped.flatMap((m) => m.taxes.map(taxRow)),
                refunds: mapped.flatMap((m) => m.refunds.map(refundRow)),
                orderIds: mapped.map((m) => m.order.shopify_order_id),
                keep: Object.fromEntries(mapped.map((m) => [m.order.shopify_order_id, m.lines.map((l) => l.shopify_line_id)])),
            });
            pages += 1; orders += mapped.length; lines += allLines.length;
            run = { ...run, cursor: page.hasNext ? page.endCursor : null };
            if (!page.hasNext) { done = true; break; }
            await store.setSyncState({ ...state, run, lastError: null });   // resume point
            if (Date.now() - started > budgetMs) break;
        }
    } catch (e) {
        const error = 'Reading orders stopped: ' + String(e.message).slice(0, 160) + (pages ? ' (' + orders + ' orders were saved; press Sync now again to continue)' : '');
        await store.setSyncState({ ...state, run, lastError: error, lastErrorAt: now.toISOString() });
        return { ok: false, error, pages, orders, lines, warnings };
    }
    let payouts = { ok: false, count: 0, error: 'not read' };
    if (done) {
        if (scopes.canReadPayouts) {
            const p = await readPayouts(gql);
            if (p.ok) { await store.upsertPayouts(p.rows); payouts = { ok: true, count: p.rows.length }; } else payouts = { ok: false, count: 0, error: p.error };
        } else payouts = { ok: false, count: 0, error: 'The app cannot read Shopify Payments payouts yet (permission read_shopify_payments_payouts). Payouts can be added from a file later.' };
        if (!payouts.ok) warnings.push(payouts.error);
        await store.setSyncState({ ...state, initialDone: true, run: null, lastSyncedAt: run.startedAt, lastOkAt: now.toISOString(), lastError: null, missingScopes: scopes.missing, payouts, lastCounts: { orders, lines } });
    }
    return { ok: true, done, more: !done, pages, orders, lines, warnings, payouts };
}

module.exports = { runSync, buildLineRow, HISTORY_FROM };
