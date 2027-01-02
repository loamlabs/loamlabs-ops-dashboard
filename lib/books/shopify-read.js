// lib/books/shopify-read.js
// READ-ONLY Shopify Admin GraphQL for the Books tab: orders (lines, discounts, shipping, tax by jurisdiction, refunds), inventory item cost, payouts.
// Nothing here writes to the store. No customer name, email, phone or street address is asked for: the only address fields are province and country (sales tax).
// All calls go through an injected gql(query, variables) so tests can fake it.
const { toCents, centsToStr, nyDate, gidNum } = require('./util');
const { spokeCountFromLine } = require('./costs');

const REQUIRED_SCOPES = [
    ['read_orders', 'reading orders (the last 60 days)'],
    ['read_all_orders', 'reading orders older than 60 days (2026)'],
    ['read_shopify_payments_payouts', 'reading Shopify Payments payouts and fees'],
    ['read_shopify_payments_accounts', 'opening the Shopify Payments account (the payouts need this one too)'],
];

const ORDERS_QUERY = `query($cursor: String, $q: String, $sort: OrderSortKeys) {
  orders(first: 25, after: $cursor, query: $q, sortKey: $sort) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt updatedAt cancelledAt displayFinancialStatus tags test discountCodes
      totalPriceSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } } currentShippingPriceSet { shopMoney { amount } }
      totalDiscountsSet { shopMoney { amount } } totalRefundedSet { shopMoney { amount } } currentTotalTaxSet { shopMoney { amount } } netPaymentSet { shopMoney { amount } }
      shippingAddress { provinceCode countryCodeV2 }
      taxLines { title rate channelLiable priceSet { shopMoney { amount } } }
      lineItems(first: 50) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id title quantity currentQuantity sku vendor customAttributes { key value }
          originalUnitPriceSet { shopMoney { amount } } totalDiscountSet { shopMoney { amount } }
          product { id handle productType vendor }
          variant { id title inventoryItem { tracked unitCost { amount } } }
        }
      }
      refunds {
        id createdAt
        totalRefundedSet { shopMoney { amount } }
        refundShippingLines(first: 5) { nodes { subtotalAmountSet { shopMoney { amount } } taxAmountSet { shopMoney { amount } } } }
        refundLineItems(first: 50) { nodes { quantity restockType subtotalSet { shopMoney { amount } } totalTaxSet { shopMoney { amount } } lineItem { id } } }
      }
    }
  }
}`;

// the fuller payout summary (gross and fee of each kind). If Shopify refuses one of these fields the plain query below is used instead, so the payout read never breaks.
const PAYOUTS_QUERY_FULL = `query($cursor: String) { shopifyPaymentsAccount { payouts(first: 50, after: $cursor, reverse: true) {
  pageInfo { hasNextPage endCursor }
  nodes { id issuedAt status net { amount }
    summary { chargesFee { amount } chargesGross { amount } refundsFee { amount } refundsFeeGross { amount } adjustmentsFee { amount } adjustmentsGross { amount }
      advanceFees { amount } advanceGross { amount } reservedFundsFee { amount } reservedFundsGross { amount } retriedPayoutsFee { amount } retriedPayoutsGross { amount } } }
} } }`;

const MORE_LINES_QUERY = `query($id: ID!, $cursor: String) { order(id: $id) { lineItems(first: 50, after: $cursor) {
  pageInfo { hasNextPage endCursor }
  nodes { id title quantity currentQuantity sku vendor customAttributes { key value }
    originalUnitPriceSet { shopMoney { amount } } totalDiscountSet { shopMoney { amount } }
    product { id handle productType vendor } variant { id title inventoryItem { tracked unitCost { amount } } } }
} } }`;

const SCOPES_QUERY = `{ currentAppInstallation { accessScopes { handle } } }`;

const PAYOUTS_QUERY = `query($cursor: String) { shopifyPaymentsAccount { payouts(first: 50, after: $cursor, reverse: true) {
  pageInfo { hasNextPage endCursor }
  nodes { id issuedAt status net { amount }
    summary { chargesFee { amount } refundsFee { amount } adjustmentsFee { amount } } }
} } }`;

const money = (set) => toCents(set && set.shopMoney ? set.shopMoney.amount : null);

/** Test orders stay out of every total: discount code "test", order numbers #1457 to #1460, a "test" tag, or Shopify's own test flag. */
const TEST_NUMBERS = [1457, 1458, 1459, 1460];
function testReason(node, testNumbers = TEST_NUMBERS) {
    const codes = (node.discountCodes || []).map((c) => String(c).trim().toLowerCase());
    if (codes.includes('test')) return 'test order (discount code "test")';
    const num = Number(String(node.name || '').replace(/[^\d]/g, ''));
    if (testNumbers.includes(num)) return `test order (order number ${node.name})`;
    if ((node.tags || []).some((t) => String(t).trim().toLowerCase() === 'test')) return 'test order (tag "test")';
    if (node.test === true) return 'test order (Shopify test flag)';
    return null;
}

function mapLine(li, order) {
    const qty = Number(li.quantity) || 0;   // as ordered: Shopify's currentQuantity already drops refunded and removed units, and the refunds are counted on their own
    const variant = li.variant || null;
    const product = li.product || null;
    const cost = variant && variant.inventoryItem && variant.inventoryItem.unitCost ? variant.inventoryItem.unitCost.amount : null;
    const variantTitle = variant ? variant.title : null;
    return {
        shopify_line_id: gidNum(li.id),
        shopify_order_id: order.shopify_order_id,
        order_number: order.order_number,
        order_date: order.order_date,
        product_id: product ? gidNum(product.id) : null,
        variant_id: variant ? gidNum(variant.id) : null,
        product_title: li.title || null,
        variant_title: variantTitle === 'Default Title' ? null : variantTitle,
        product_handle: product ? product.handle : null,
        vendor: (product && product.vendor) || li.vendor || null,
        product_type: product ? product.productType || null : null,
        sku: li.sku || null,
        quantity: qty,
        unit_price_cents: money(li.originalUnitPriceSet),
        line_discount_cents: money(li.totalDiscountSet),
        spoke_count: spokeCountFromLine({ variantTitle, customAttributes: li.customAttributes }),
        shopify_cost_mills: cost === null || cost === undefined ? null : Math.round(Number(cost) * 10000),
        tracked: variant && variant.inventoryItem ? variant.inventoryItem.tracked !== false : false,
        test_order: order.test_order,
        excluded: !!(order.test_order || order.cancelled),
    };
}

/** Shopify order node -> { order, lines, taxes, refunds }. Only the fields the Books tables hold. */
function mapOrder(node, { testNumbers } = {}) {
    const reason = testReason(node, testNumbers);
    const voided = String(node.displayFinancialStatus || '').toUpperCase() === 'VOIDED';
    const cancelled = !!node.cancelledAt;
    const order = {
        shopify_order_id: gidNum(node.id),
        order_number: node.name,
        order_date: nyDate(node.createdAt),
        created_at_shopify: node.createdAt,
        updated_at_shopify: node.updatedAt,
        status: node.displayFinancialStatus || null,
        cancelled: cancelled || voided,
        tax_state: node.shippingAddress ? node.shippingAddress.provinceCode || null : null,
        tax_country: node.shippingAddress ? node.shippingAddress.countryCodeV2 || null : null,
        discounts_cents: 0, gross_cents: 0,
        shipping_cents: money(node.currentShippingPriceSet || node.totalShippingPriceSet),   // shipping still charged after order edits and refunds
        order_discount_cents: money(node.totalDiscountsSet),
        tax_cents: money(node.totalTaxSet),
        total_cents: money(node.totalPriceSet),
        refunded_cents: money(node.totalRefundedSet),
        test_order: !!reason,
        excluded_reason: reason || (cancelled ? 'cancelled' : voided ? 'voided' : null),
    };
    const lineNodes = (node.lineItems && node.lineItems.nodes) || [];
    const lines = lineNodes.map((li) => mapLine(li, order));
    for (const l of lines) { order.gross_cents += l.unit_price_cents * l.quantity; order.discounts_cents += l.line_discount_cents; }
    // a discount typed on the whole order is not always spread over the lines: the order total is the truth
    if (order.order_discount_cents > order.discounts_cents) order.discounts_cents = order.order_discount_cents;
    const taxes = (node.taxLines || []).map((t) => {
        const state = order.tax_state;
        let by = 'loamlabs';
        if (t.channelLiable === true) by = 'marketplace_withheld';
        else if (t.channelLiable !== false && state && order.tax_country === 'US' && state !== 'NY') by = 'marketplace_withheld';
        return { shopify_order_id: order.shopify_order_id, order_number: order.order_number, order_date: order.order_date, jurisdiction: t.title || 'Tax', rate: t.rate === null || t.rate === undefined ? null : Number(t.rate), amount_cents: money(t.priceSet), collected_by: by };
    });
    // Dating, learned from the 2026 answer key: an order edit (items CANCELLED, no money) and any refund that paid money back count on the day of the refund record.
    // A RETURN recorded with no money moved is dated when the return was started, which Shopify only shows with the read_returns permission; without it the order month is used.
    let refunds = (node.refunds || []).map((r) => {
        const rl = (r.refundLineItems && r.refundLineItems.nodes) || [];
        const sl = (r.refundShippingLines && r.refundShippingLines.nodes) || [];
        const items = rl.reduce((s, x) => s + money(x.subtotalSet), 0);
        const shipRefunded = sl.reduce((s, x) => s + money(x.subtotalAmountSet), 0);
        const tax = rl.reduce((s, x) => s + money(x.totalTaxSet), 0) + sl.reduce((s, x) => s + money(x.taxAmountSet), 0);
        const total = money(r.totalRefundedSet);
        const edit = rl.length > 0 && total === 0 && rl.every((x) => x.restockType === 'RETURN');   // a return recorded with no money paid back
        return {
            shopify_refund_id: gidNum(r.id), shopify_order_id: order.shopify_order_id, order_number: order.order_number, refund_date: edit ? order.order_date : nyDate(r.createdAt),
            items_cents: items, tax_cents: tax, shipping_cents: shipRefunded, total_cents: total,
            restocked_lines: rl.map((x) => ({ shopify_line_id: gidNum(x.lineItem && x.lineItem.id), quantity: Number(x.quantity) || 0, restocked: !!(x.restockType && x.restockType !== 'NO_RESTOCK'), amount: centsToStr(money(x.subtotalSet)), edit })),
        };
    });
    // Tax after order edits: the tax lines keep the amounts from checkout, the order's current tax does not. Scale the lines down by what the edit took away.
    if (node.currentTotalTaxSet && order.tax_cents > 0) {
        const refundTax = refunds.reduce((s, x) => s + x.tax_cents, 0);
        const cut = order.tax_cents - money(node.currentTotalTaxSet) - refundTax;
        if (cut > 0 && cut < order.tax_cents) {
            const keep = order.tax_cents - cut;
            let left = keep;
            taxes.forEach((t, i) => { const v = i === taxes.length - 1 ? left : Math.round((t.amount_cents * keep) / order.tax_cents); t.amount_cents = v; left -= v; });
            order.tax_cents = keep;
        }
    }
    // A cancelled (not voided) order where money was kept: the kept amount counts as sales, in the month the order was placed.
    if (cancelled && !voided && !reason) {
        const kept = money(node.netPaymentSet);
        if (kept > 0) {
            const keptTax = Math.min(kept, money(node.currentTotalTaxSet));
            refunds = refunds.map((x) => ({ ...x, items_cents: Math.max(0, x.total_cents - x.shipping_cents - x.tax_cents), restocked_lines: [] }));
            order.cancelled = false;
            order.excluded_reason = 'cancelled, kept ' + centsToStr(kept) + ' (counted as sales)';
            order.gross_cents = kept - keptTax + refunds.reduce((s, x) => s + x.items_cents, 0);
            order.discounts_cents = 0; order.shipping_cents = 0; order.tax_cents = keptTax;
            for (const l of lines) l.excluded = true;
            for (const t of taxes) t.amount_cents = Math.round((t.amount_cents * keptTax) / (taxes.reduce((s, y) => s + y.amount_cents, 0) || 1));
        }
    }
    return { order, lines, taxes, refunds, moreLines: !!(node.lineItems && node.lineItems.pageInfo && node.lineItems.pageInfo.hasNextPage), lineCursor: node.lineItems && node.lineItems.pageInfo ? node.lineItems.pageInfo.endCursor : null, gid: node.id };
}

/** DB row shapes (numeric strings for numeric columns) */
function orderRow(o) {
    return {
        shopify_order_id: o.shopify_order_id, order_number: o.order_number, order_date: o.order_date, created_at_shopify: o.created_at_shopify, updated_at_shopify: o.updated_at_shopify,
        status: o.status, cancelled: o.cancelled, tax_state: o.tax_state, tax_country: o.tax_country,
        gross_sales: centsToStr(o.gross_cents), discounts: centsToStr(o.discounts_cents), shipping_charged: centsToStr(o.shipping_cents), tax_collected: centsToStr(o.tax_cents),
        total: centsToStr(o.total_cents), refunded_amount: centsToStr(o.refunded_cents), test_order: o.test_order, excluded_reason: o.excluded_reason, synced_at: new Date().toISOString(),
    };
}
const refundRow = (r) => ({ shopify_refund_id: r.shopify_refund_id, shopify_order_id: r.shopify_order_id, order_number: r.order_number, refund_date: r.refund_date, items_amount: centsToStr(r.items_cents), tax_refunded: centsToStr(r.tax_cents), shipping_refunded: centsToStr(r.shipping_cents), total_refunded: centsToStr(r.total_cents), restocked_lines: r.restocked_lines, synced_at: new Date().toISOString() });
const taxRow = (t) => ({ shopify_order_id: t.shopify_order_id, order_number: t.order_number, order_date: t.order_date, jurisdiction: t.jurisdiction, rate: t.rate, amount: centsToStr(t.amount_cents), collected_by: t.collected_by });

/** which of the scopes Books needs are missing. Plain words. */
async function checkScopes(gql) {
    const data = await gql(SCOPES_QUERY);
    const have = ((data && data.currentAppInstallation && data.currentAppInstallation.accessScopes) || []).map((s) => s.handle);
    const missing = REQUIRED_SCOPES.filter(([h]) => !have.includes(h)).map(([handle, why]) => ({ handle, why }));
    return { have, missing, canReadOrders: have.includes('read_orders'), canReadOld: have.includes('read_all_orders'), canReadPayouts: (have.includes('read_shopify_payments_payouts') || have.includes('read_shopify_payments')) && (have.includes('read_shopify_payments_accounts') || have.includes('read_shopify_payments')) };
}

/** one page of orders. mode 'created' = history from a date (oldest first); mode 'updated' = changed since a time. */
async function readOrdersPage(gql, { mode, since, cursor, noAddress = false }) {
    const q = mode === 'created' ? `created_at:>='${since}'` : `updated_at:>='${since}'`;
    const data = await gql(noAddress ? ORDERS_QUERY.replace(/\s*shippingAddress \{[^}]*\}/, '') : ORDERS_QUERY, { cursor: cursor || null, q, sort: mode === 'created' ? 'CREATED_AT' : 'UPDATED_AT' });
    const o = data.orders;
    return { nodes: o.nodes, hasNext: o.pageInfo.hasNextPage, endCursor: o.pageInfo.endCursor };
}
async function readMoreLines(gql, gid, cursor) {
    const out = [];
    let c = cursor;
    for (let i = 0; i < 20 && c; i++) {
        const data = await gql(MORE_LINES_QUERY, { id: gid, cursor: c });
        const li = data.order.lineItems;
        out.push(...li.nodes);
        c = li.pageInfo.hasNextPage ? li.pageInfo.endCursor : null;
    }
    return out;
}
/** all payouts (newest first). Returns { ok, rows, error } and never throws: payouts are optional. */
async function readPayouts(gql) {
    try {
        const rows = [];
        let cursor = null;
        let useFull = true;
        for (let i = 0; i < 40; i++) {
            let data;
            try { data = await gql(useFull ? PAYOUTS_QUERY_FULL : PAYOUTS_QUERY, { cursor }); } catch (e) { if (!useFull || /access denied/i.test(String(e.message))) throw e; useFull = false; data = await gql(PAYOUTS_QUERY, { cursor }); }
            const acct = data && data.shopifyPaymentsAccount;
            if (!acct) return { ok: false, rows, error: 'This store has no Shopify Payments account the app can read.' };
            for (const p of acct.payouts.nodes) {
                const s = p.summary || {};
                const fee = ['chargesFee', 'refundsFee', 'adjustmentsFee'].reduce((t, k) => t + (s[k] ? toCents(s[k].amount) : 0), 0);
                const c = (k) => (s[k] ? centsToStr(toCents(s[k].amount)) : null);
                const row = { shopify_payout_id: gidNum(p.id), payout_date: nyDate(p.issuedAt), status: p.status || null, amount: centsToStr(toCents(p.net && p.net.amount)), fees: s.chargesFee ? centsToStr(fee) : null, synced_at: new Date().toISOString() };
                if (s.chargesGross) Object.assign(row, { charges_gross: c('chargesGross'), charges_fee: c('chargesFee'), refunds_gross: c('refundsFeeGross'), refunds_fee: c('refundsFee'), adjustments_gross: c('adjustmentsGross'), adjustments_fee: c('adjustmentsFee'), advance_gross: c('advanceGross'), advance_fee: c('advanceFees'), reserved_gross: c('reservedFundsGross'), reserved_fee: c('reservedFundsFee'), retried_gross: c('retriedPayoutsGross'), retried_fee: c('retriedPayoutsFee') });
                rows.push(row);
            }
            if (!acct.payouts.pageInfo.hasNextPage) break;
            cursor = acct.payouts.pageInfo.endCursor;
        }
        return { ok: true, rows };
    } catch (e) {
        return { ok: false, rows: [], error: /access denied/i.test(String(e.message)) ? 'Shopify refused the payouts read: ' + ((String(e.message).match(/Required access: ([^"]*?)\./) || [])[1] || 'a Shopify Payments permission is missing') + '. Add the permission read_shopify_payments_accounts (and keep read_shopify_payments_payouts), release a new app version and approve it.' : 'Payouts could not be read: ' + String(e.message).slice(0, 120) };
    }
}

module.exports = { mapOrder, mapLine, testReason, orderRow, refundRow, taxRow, checkScopes, readOrdersPage, readMoreLines, readPayouts, REQUIRED_SCOPES, TEST_NUMBERS, ORDERS_QUERY };
