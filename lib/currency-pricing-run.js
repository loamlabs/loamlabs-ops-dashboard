// lib/currency-pricing-run.js
// Currency Pricing actions, shared by /api/currency-pricing and the daily job (plain CommonJS, runs under plain node).
// Everything outside comes in as a parameter: store (lib/currency-pricing-store.js), gql (Shopify), fetchFn (rates), sendEmail, now.
// The ONLY store write is in approve() and undo(): variant price, nothing else, and both refuse inside the blocked store-write windows.

const P = require('./currency-pricing');
const R = require('./currency-rates');
const { readProduct, writePrices } = require('./currency-pricing-shopify');
const { approveAllButtonHtml } = require('./approvals');

const LOG_CAP = 3000, BATCH_CAP = 200;
const money = (n) => '$' + Number(n).toFixed(2);
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** the rate to use today for a currency: { ok, rate, date } or { ok:false, reason } */
function currentRate(history, currency, today) {
    const date = R.latestDate(history);
    if (!date) return { ok: false, reason: 'no exchange rate has been read yet' };
    if (!P.rateIsFresh(date, today)) return { ok: false, date, reason: `the newest exchange rate is from ${date}, more than ${P.MAX_RATE_AGE_DAYS} days old` };
    const rate = R.usdPer(currency, history[date]);
    if (!(rate > 0)) return { ok: false, date, reason: `the rate source has no ${currency} rate` };
    return { ok: true, rate: Math.round(rate * 100000) / 100000, date };
}

async function addProduct({ store, gql, input, now = new Date() }) {
    const id = P.parseProductId(input);
    if (!id) return { ok: false, error: 'That is not a product ID. Paste the number, the gid, or the admin link of the product.' };
    const config = await store.get('config');
    if (config.products[id]) return { ok: false, error: 'This product is already on the page.' };
    const product = await readProduct(gql, id);
    if (!product) return { ok: false, error: `Shopify has no product with the ID ${id}.` };
    config.products[id] = { title: product.title, vendor: product.vendor, active: false, settings: P.normalizeSettings({}), costs: {}, addedAt: now.toISOString() };
    await store.set('config', config);
    return { ok: true, productId: id, title: product.title, variants: product.variants.length };
}

/** patch = { active?, settings?, costs? { variantId: number|'' }, costAll? number } ; a cost of '' or 0 removes it */
async function saveProduct({ store, gql, productId, patch }) {
    const config = await store.get('config');
    const p = config.products[productId];
    if (!p) return { ok: false, error: 'This product is not on the page.' };
    if (patch.settings) p.settings = P.normalizeSettings({ ...p.settings, ...patch.settings });
    if (patch.costAll !== undefined && patch.costAll !== null && patch.costAll !== '') {
        const c = Number(patch.costAll);
        if (!(c > 0)) return { ok: false, error: 'The cost must be a number above 0.' };
        const product = await readProduct(gql, productId);
        if (!product) return { ok: false, error: 'Shopify no longer has this product.' };
        p.costs = Object.fromEntries(product.variants.map((v) => [v.id, c]));
    }
    if (patch.costs && typeof patch.costs === 'object') {
        for (const [vid, raw] of Object.entries(patch.costs)) { const c = Number(raw); if (c > 0) p.costs[vid] = c; else delete p.costs[vid]; }
    }
    if (patch.active !== undefined) {
        if (patch.active && Object.keys(p.costs).length === 0) return { ok: false, error: 'Enter the vendor cost first; a product without a cost cannot be activated.' };
        p.active = !!patch.active;
    }
    await store.set('config', config);
    return { ok: true };
}

async function removeProduct({ store, productId }) {
    const config = await store.get('config');
    if (!config.products[productId]) return { ok: false, error: 'This product is not on the page.' };
    delete config.products[productId];
    await store.set('config', config);
    const state = await store.get('state');
    delete state.proposals[productId]; delete state.lowDays[productId]; delete state.flags[productId]; if (state.held) delete state.held[productId]; if (state.ignores) delete state.ignores[productId]; if (state.rows) delete state.rows[productId];
    await store.set('state', state);
    return { ok: true };
}

/**
 * The daily check (also the page's "Check now"). Reads rates and store prices, refreshes proposals. Writes NOTHING to Shopify.
 * @param {object} p  sendEmail(subject, html) or null: with null no email is sent and nothing is marked as emailed
 */
async function runCheck({ store, gql, fetchFn, now = new Date(), sendEmail = null, approveLink = null }) {
    const today = P.easternDate(now);
    const config = await store.get('config');
    const state = await store.get('state');
    state.rows = state.rows || {};
    state.held = state.held || {};
    state.ignores = state.ignores || {};
    const refreshed = await R.refreshRates(fetchFn, await store.get('rates'));
    if (refreshed.ok) await store.set('rates', refreshed.history);
    const history = refreshed.history;
    const summary = { today, rateDate: R.latestDate(history), rateProblem: null, products: 0, proposals: 0, changed: 0, flags: 0, emailed: false, errors: [] };

    for (const [pid, p] of Object.entries(config.products)) {
        const rate = currentRate(history, p.settings.currency, today);
        if (!rate.ok) {
            // an old or missing rate: no proposals, existing ones are left as they are, the hold counter neither grows nor resets
            summary.rateProblem = rate.reason + (refreshed.ok ? '' : ` (the rate source could not be read: ${refreshed.error})`);
            state.rows[pid] = { ...(state.rows[pid] || {}), problem: rate.reason };
            continue;
        }
        let product;
        try { product = await readProduct(gql, pid); } catch (e) { summary.errors.push(`${p.title}: ${String(e.message).slice(0, 100)}`); continue; }
        if (!product) { summary.errors.push(`${p.title}: Shopify no longer has this product`); state.rows[pid] = { problem: 'Shopify no longer has this product' }; continue; }
        p.title = product.title; p.vendor = product.vendor;
        const d = P.decideProduct({ settings: p.settings, costs: p.costs, variants: product.variants, rate: rate.rate, today, lowDays: p.active ? state.lowDays[pid] : {} });
        const compareAt = product.variants.filter((v) => v.compareAt !== null).map((v) => ({ variantId: v.id, title: v.title, compareAt: v.compareAt }));
        state.rows[pid] = { at: now.toISOString(), rate: rate.rate, rateDate: rate.date, status: product.status, rows: d.rows, compareAt, wouldPropose: d.items.length };
        summary.products++;
        if (!p.active) { delete state.proposals[pid]; delete state.lowDays[pid]; delete state.flags[pid]; delete state.held[pid]; continue; }   // paused: shown on the page, never proposed
        state.lowDays[pid] = d.lowDays;
        const old = state.proposals[pid];
        // LOWER prices wait out a hold before they are proposed (and so before any email): raises go straight through.
        const { items: proposed, held } = P.applyLowerHold({ items: d.items, prevHeld: state.held[pid], oldProposal: old, today, holdDays: p.settings.holdDays, lowDays: d.lowDays });
        if (Object.keys(held).length) state.held[pid] = held; else delete state.held[pid];
        // IGNORE (30 day snooze): only a raise with the margin under the red-flag line comes through while it lasts; an old ignore is closed and logged
        let ig = state.ignores[pid];
        if (ig && !P.ignoreActive(ig, today)) { logIgnore(state, now, { action: 'expired', productId: pid, title: p.title, until: ig.until }); delete state.ignores[pid]; ig = null; }
        const f = P.filterIgnored({ items: proposed, ignore: ig, today, flagMarginPct: p.settings.flagMarginPct });
        d.items = f.items;
        // the red flag of an ignored product stays quiet too, unless something broke through
        if (d.flags.length && (!ig || f.broke)) { state.flags[pid] = d.flags; summary.flags += d.flags.length; } else delete state.flags[pid];
        if (d.items.length === 0) { delete state.proposals[pid]; continue; }
        const key = P.proposalKey(d.items);
        const same = old && old.key === key;
        state.proposals[pid] = { key, title: product.title, items: d.items, rate: rate.rate, rateDate: rate.date, currency: p.settings.currency, createdAt: same ? old.createdAt : now.toISOString(), updatedAt: now.toISOString(), emailedKey: old ? old.emailedKey : null, ...(f.broke ? { breaksIgnore: true, flagMarginPct: p.settings.flagMarginPct } : {}) };
        summary.proposals++;
        if (!same) summary.changed++;
    }
    for (const pid of Object.keys(state.ignores)) if (!config.products[pid]) delete state.ignores[pid];   // a removed product has no ignore
    state.lastCheck = now.toISOString();
    state.rateProblem = summary.rateProblem;
    await store.set('config', config);

    // one email a day at most, only for a proposal not mailed yet (new or changed) or a red flag
    const unmailed = Object.values(state.proposals).filter((pr) => pr.emailedKey !== pr.key);
    const flagged = Object.entries(state.flags);
    if (sendEmail && state.lastEmailDate !== today && (unmailed.length > 0 || flagged.length > 0)) {
        try {
            let url = null, ignoreUrl = null;
            const linkItems = Object.entries(state.proposals).map(([id, pr]) => ({ id, s: pr.key }));
            if (approveLink && linkItems.length) {
                try { url = await approveLink(linkItems, 'currency'); } catch (e) { summary.errors.push('approve link not made: ' + String(e.message).slice(0, 80)); }
                try { ignoreUrl = await approveLink(linkItems, 'currency-ignore'); } catch (e) { summary.errors.push('ignore link not made: ' + String(e.message).slice(0, 80)); }
            }
            await sendEmail(emailSubject(state), emailHtml(state, config, now, url, ignoreUrl));
            Object.values(state.proposals).forEach((pr) => { pr.emailedKey = pr.key; });
            state.lastEmailDate = today;
            summary.emailed = true;
        } catch (e) { summary.errors.push('email not sent: ' + String(e.message).slice(0, 100)); }
    }
    await store.set('state', state);
    return summary;
}

function groupItems(items) {
    const g = new Map();
    for (const i of items) { const k = `${i.old}|${i.new}`; const x = g.get(k) || { old: i.old, new: i.new, n: 0, marginOld: i.marginOld, marginNew: i.marginNew, direction: i.direction }; x.n++; g.set(k, x); }
    return [...g.values()];
}
function emailSubject(state) {
    const n = Object.keys(state.proposals).length, f = Object.values(state.flags).reduce((s, a) => s + a.length, 0);
    return `Currency Pricing: ${n} product${n === 1 ? '' : 's'} with a price proposal${f ? `, ${f} variant${f === 1 ? '' : 's'} under the margin floor` : ''}`;
}
/** "3 ignored until Jan 30. See Currency Pricing to undo." for the products ignored right now (earliest end date), or null */
function ignoredLine(state, today) {
    const act = Object.values(state.ignores || {}).filter((i) => P.ignoreActive(i, today));
    if (!act.length) return null;
    const first = act.map((i) => i.until).sort()[0];
    const [y, m, d] = first.split('-').map(Number);
    const label = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(y, m - 1, d)));
    return `${act.length} ignored until ${label}. See Currency Pricing to undo.`;
}
function emailHtml(state, config, now, approveUrl = null, ignoreUrl = null) {
    const parts = [`<div style="font-family:sans-serif;color:#222"><h2>Currency Pricing</h2><p>Checked ${esc(P.easternStamp(now))} Eastern. Nothing was changed in the store. Open the dashboard, Currency Pricing, to approve.</p>`];
    const props = Object.values(state.proposals);
    if (props.length) {
        parts.push('<h3>Price proposals</h3><ul>');
        for (const pr of props) for (const g of groupItems(pr.items)) parts.push(`<li><b>${esc(pr.title)}</b>: ${g.n} variant${g.n === 1 ? '' : 's'} ${g.direction === 'lower' ? 'LOWER' : 'raise'} ${money(g.old)} to <b>${money(g.new)}</b> (margin ${g.marginOld}% to ${g.marginNew}%; 1 ${esc(pr.currency)} = $${pr.rate}, rate of ${esc(pr.rateDate)})${pr.emailedKey === pr.key ? '' : ' <i>new or changed</i>'}${pr.breaksIgnore ? ` <i>breaks through the ignore: margin under ${esc(pr.flagMarginPct)}%</i>` : ''}</li>`);
        parts.push('</ul>');
        if (approveUrl) parts.push(approveAllButtonHtml(approveUrl, props.length, ignoreUrl));
    }
    const flags = Object.entries(state.flags);
    if (flags.length) {
        parts.push('<h3 style="color:#b00020">Margin under the floor at today\'s store price</h3><ul>');
        for (const [pid, list] of flags) { const worst = Math.min(...list.map((f) => f.margin)); parts.push(`<li style="color:#b00020"><b>${esc((config.products[pid] || {}).title || pid)}</b>: ${list.length} variant${list.length === 1 ? '' : 's'}, lowest margin ${worst}%</li>`); }
        parts.push('</ul>');
    }
    const ig = ignoredLine(state, P.easternDate(now));
    if (ig) parts.push(`<p style="font-size:12px;color:#666">${esc(ig)}</p>`);
    parts.push('</div>');
    return parts.join('');
}

/**
 * Approve the pending proposal of one product: writes the new PRICE of its variants (compare-at is never sent), reads back, logs, keeps an undo record.
 * dryRun: every check is made and the answer lists what WOULD be written; nothing is written or logged.
 */
async function approve({ store, gql, productId, now = new Date(), dryRun = false, how = 'dashboard' }) {
    const w = P.blockedWindow(now);
    if (w.blocked && !dryRun) return { ok: false, blocked: true, error: `Store writes are blocked right now: ${w.label} Eastern. Nothing was changed. Try again after the window.` };
    const state = await store.get('state');
    const pr = state.proposals[productId];
    if (!pr) return { ok: false, error: 'There is no pending proposal for this product. Press Check now.' };
    const product = await readProduct(gql, productId);
    if (!product) return { ok: false, error: 'Shopify no longer has this product.' };
    const byId = new Map(product.variants.map((v) => [v.id, v]));
    const moved = pr.items.filter((i) => !byId.has(i.variantId) || Math.abs(byId.get(i.variantId).price - i.old) >= 0.005);
    if (moved.length) return { ok: false, error: `The store price of ${moved.length} variant${moved.length === 1 ? '' : 's'} changed since this proposal was made. Nothing was written. Press Check now and look again.` };
    const changes = pr.items.map((i) => ({ variantId: i.variantId, price: i.new }));
    const compareAt = pr.items.filter((i) => byId.get(i.variantId).compareAt !== null).length;
    const base = { productId, title: product.title, count: changes.length, compareAtLeftAlone: compareAt, wouldBeBlocked: w.blocked ? w.label : null };
    if (dryRun) return { ok: true, dryRun: true, ...base, changes: pr.items.map((i) => ({ variantId: i.variantId, title: i.title, old: i.old, new: i.new })) };

    const res = await writePrices(gql, productId, changes);
    const done = new Set(res.written.map((x) => x.variantId));
    const items = pr.items.filter((i) => done.has(i.variantId));
    if (items.length) {
        const batchId = `${productId}-${now.getTime()}`;
        const log = await store.get('log');
        for (const i of items) log.push({ at: now.toISOString(), batchId, action: 'approve', how, productId, title: product.title, variantId: i.variantId, variant: i.title, old: i.old, new: i.new, rate: pr.rate, rateDate: pr.rateDate, currency: pr.currency, marginOld: i.marginOld, marginNew: i.marginNew });
        await store.set('log', log.slice(-LOG_CAP));
        state.batches = [...(state.batches || []), { batchId, productId, title: product.title, at: now.toISOString(), rate: pr.rate, rateDate: pr.rateDate, currency: pr.currency, undone: false, items: items.map((i) => ({ variantId: i.variantId, title: i.title, old: i.old, new: i.new, marginOld: i.marginOld, marginNew: i.marginNew })) }].slice(-BATCH_CAP);
    }
    if (res.ok) { delete state.proposals[productId]; delete state.lowDays[productId]; delete state.flags[productId]; }
    await store.set('state', state);
    return res.ok ? { ok: true, ...base, written: items.length } : { ok: false, ...base, written: items.length, error: `Shopify refused or did not confirm the write: ${res.errors.join('; ').slice(0, 200)}. ${items.length} of ${changes.length} prices were written and logged; press Check now.` };
}

/** Undo the newest approved change of one product: puts the previous price back on every variant that still has the price we wrote. */
async function undo({ store, gql, productId, now = new Date(), dryRun = false }) {
    const w = P.blockedWindow(now);
    if (w.blocked && !dryRun) return { ok: false, blocked: true, error: `Store writes are blocked right now: ${w.label} Eastern. Nothing was changed. Try again after the window.` };
    const state = await store.get('state');
    const batch = [...(state.batches || [])].reverse().find((b) => b.productId === productId && !b.undone);
    if (!batch) return { ok: false, error: 'There is no approved change to undo for this product.' };
    const product = await readProduct(gql, productId);
    if (!product) return { ok: false, error: 'Shopify no longer has this product.' };
    const byId = new Map(product.variants.map((v) => [v.id, v]));
    const can = batch.items.filter((i) => byId.has(i.variantId) && Math.abs(byId.get(i.variantId).price - i.new) < 0.005);
    const skipped = batch.items.length - can.length;
    if (can.length === 0) return { ok: false, error: 'None of the variants still has the price that was written, so nothing was put back.' };
    if (dryRun) return { ok: true, dryRun: true, productId, title: product.title, count: can.length, skipped, changes: can.map((i) => ({ variantId: i.variantId, title: i.title, old: i.new, new: i.old })) };

    const res = await writePrices(gql, productId, can.map((i) => ({ variantId: i.variantId, price: i.old })));
    const done = new Set(res.written.map((x) => x.variantId));
    const items = can.filter((i) => done.has(i.variantId));
    if (items.length) {
        const log = await store.get('log');
        for (const i of items) log.push({ at: now.toISOString(), batchId: batch.batchId, action: 'undo', productId, title: product.title, variantId: i.variantId, variant: i.title, old: i.new, new: i.old, rate: batch.rate, rateDate: batch.rateDate, currency: batch.currency, marginOld: i.marginNew, marginNew: i.marginOld });
        await store.set('log', log.slice(-LOG_CAP));
        batch.undone = true; batch.undoneAt = now.toISOString();
        state.batches = state.batches.map((b) => (b.batchId === batch.batchId ? batch : b));
        await store.set('state', state);
    }
    return res.ok ? { ok: true, productId, title: product.title, restored: items.length, skipped } : { ok: false, restored: items.length, skipped, error: `Shopify refused or did not confirm the write: ${res.errors.join('; ').slice(0, 200)}.` };
}

const IGNORE_LOG_CAP = 200;
function logIgnore(state, now, entry) { state.ignoreLog = [...(state.ignoreLog || []), { at: now.toISOString(), ...entry }].slice(-IGNORE_LOG_CAP); }

/**
 * IGNORE the pending proposal of one product: the store price stays, and no proposal comes for IGNORE_DAYS days (a raise that leaves the margin under the red-flag line still does).
 * Records when, which product, the ignored prices, the margins and the end date in the dashboard's own storage. Never calls Shopify, so it is allowed in every window.
 */
async function ignoreProduct({ store, productId, now = new Date(), how = 'dashboard', who = 'Jerry' }) {
    const state = await store.get('state');
    const pr = (state.proposals || {})[productId];
    if (!pr) return { ok: false, error: 'There is no pending proposal for this product. Press Check now.' };
    const today = P.easternDate(now);
    const until = P.addDays(today, P.IGNORE_DAYS);
    state.ignores = state.ignores || {};
    state.ignores[productId] = { at: now.toISOString(), until, title: pr.title, how, who, key: pr.key, rate: pr.rate, rateDate: pr.rateDate, currency: pr.currency, items: pr.items.map((i) => ({ variantId: i.variantId, title: i.title, old: i.old, new: i.new, direction: i.direction, marginOld: i.marginOld, marginNew: i.marginNew })) };
    logIgnore(state, now, { action: 'ignore', how, productId, title: pr.title, until, count: pr.items.length });
    delete state.proposals[productId];
    await store.set('state', state);
    return { ok: true, productId, title: pr.title, until, count: pr.items.length };
}

/** take the ignore off one product; its next check proposes again if the price still differs */
async function unignoreProduct({ store, productId, now = new Date() }) {
    const state = await store.get('state');
    const ig = (state.ignores || {})[productId];
    if (!ig) return { ok: false, error: 'This product is not ignored.' };
    delete state.ignores[productId];
    logIgnore(state, now, { action: 'undo', productId, title: ig.title, until: ig.until });
    await store.set('state', state);
    return { ok: true, productId, title: ig.title };
}

/** held LOWER prices for the page: { productId: { title, holdDays, items: [{ variantId, title, old, new, since, day }] } } (day N of holdDays) */
function heldView(state, config, today) {
    const out = {};
    for (const [pid, h] of Object.entries(state.held || {})) {
        const holdDays = ((config.products[pid] || {}).settings || {}).holdDays || P.DEFAULT_SETTINGS.holdDays;
        const items = Object.entries(h).map(([variantId, e]) => ({ variantId, title: e.item.title, old: e.item.old, new: e.item.new, since: e.since, day: Math.min(holdDays, P.daysBetween(e.since, today) + 1), released: P.daysBetween(e.since, today) >= holdDays })).filter((i) => !i.released);
        if (items.length) out[pid] = { title: (config.products[pid] || {}).title || pid, holdDays, items };
    }
    return out;
}

/** everything the page shows, in one object (no Shopify call) */
async function getView({ store, now = new Date() }) {
    const [config, rates, state, log] = [await store.get('config'), await store.get('rates'), await store.get('state'), await store.get('log')];
    const today = P.easternDate(now);
    const rateDate = R.latestDate(rates);
    const usedCurrencies = [...new Set(Object.values(config.products).map((p) => p.settings.currency))];
    const w = P.blockedWindow(now);
    return {
        missingTable: !!store.missingTable,
        defaults: P.DEFAULT_SETTINGS, rules: Object.fromEntries(Object.entries(P.RULES).map(([k, v]) => [k, v.label])),
        currencies: R.currenciesOf(rates),
        rate: { date: rateDate, fresh: rateDate ? P.rateIsFresh(rateDate, today) : false, maxAgeDays: P.MAX_RATE_AGE_DAYS, today, perCurrency: Object.fromEntries(usedCurrencies.map((c) => [c, rateDate ? R.usdPer(c, rates[rateDate]) : null])), history: Object.keys(rates).sort().slice(-30).map((d) => ({ date: d, ...Object.fromEntries(usedCurrencies.map((c) => [c, R.usdPer(c, rates[d])])) })) },
        products: config.products,
        ignores: Object.fromEntries(Object.entries(state.ignores || {}).filter(([, i]) => P.ignoreActive(i, today)).map(([pid, i]) => [pid, { title: i.title, at: i.at, until: i.until, count: (i.items || []).length, items: i.items || [] }])), proposals: state.proposals, held: heldView(state, config, today), flags: state.flags, rows: state.rows || {}, lowDays: state.lowDays,
        lastCheck: state.lastCheck, rateProblem: state.rateProblem || null,
        undoable: Object.fromEntries(Object.keys(config.products).map((pid) => { const b = [...(state.batches || [])].reverse().find((x) => x.productId === pid && !x.undone); return [pid, b ? { at: b.at, count: b.items.length, from: b.items[0].new, to: b.items[0].old } : null]; })),
        log: log.slice(-200).reverse(),
        window: { blocked: w.blocked, label: w.label, now: P.easternStamp(now) },
    };
}

module.exports = { currentRate, addProduct, saveProduct, removeProduct, runCheck, approve, undo, ignoreProduct, unignoreProduct, ignoredLine, getView, emailSubject, emailHtml, groupItems };
