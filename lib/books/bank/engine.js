// lib/books/bank/engine.js
// Statement import, rules, review and editing of filed lines. Everything goes through an injected bank store so it can be tested.
//   preview: parse + check what is new (nothing saved)
//   save: RED (balances do not agree) is refused unless saveAnyway; a file already imported, or lines already there, are skipped and counted
//   review: cards are split by MONEY OUT and MONEY IN; Jerry picks a flag (and category) once; "always" makes a rule for that vendor text and direction
//   edit: any filed line can be changed by hand, one or many; every change writes an audit row; a line is never deleted
//   sales tax: a line flagged sales_tax_payment / sales_tax_refund makes a row in the sales tax payments, linked both ways; un-flagging removes that row
const { centsToStr } = require('../util');
const { categorize, vendorKey, FLAGS, MOVES, TAX_FLAGS, FLAGS_OUT, FLAGS_IN, directionOf, suggest } = require('./rules');

const cents = (l) => Math.round(Number(l.amount) * 100);
const lineRow = (parsed, l, fileId, cat, now) => ({
    account_last4: parsed.accountLast4, posted_date: l.date, description: l.description, amount: centsToStr(l.cents), source_file_id: fileId, dedupe_hash: l.hash,
    category_id: cat.category_id, vendor: cat.vendor, flag: cat.flag, status: cat.status, rule_id: cat.rule_id, note: cat.note, updated_at: now.toISOString(),
});
const totals = (lines) => ({ in: lines.filter((l) => l.cents > 0).reduce((s, l) => s + l.cents, 0), out: lines.filter((l) => l.cents < 0).reduce((s, l) => s + l.cents, 0) });
const public_ = (parsed) => ({ kind: parsed.kind, accountLast4: parsed.accountLast4, periodStart: parsed.periodStart, periodEnd: parsed.periodEnd, opening: parsed.opening, closing: parsed.closing, reconciliation: parsed.reconciliation, fileName: parsed.fileName, lineCount: parsed.lines.length });

async function previewStatement({ store, parsed }) {
    const file = await store.fileByHash(parsed.fileHash);
    const have = await store.existingHashes(parsed.lines.map((l) => l.hash));
    const fresh = parsed.lines.filter((l) => !have.has(l.hash));
    return {
        ok: true, ...public_(parsed), alreadyImported: !!file, newLines: file ? 0 : fresh.length, skippedLines: file ? parsed.lines.length : parsed.lines.length - fresh.length,
        totalIn: totals(parsed.lines).in, totalOut: totals(parsed.lines).out,
        lines: parsed.lines.map((l) => ({ date: l.date, description: l.description, cents: l.cents, duplicate: !!file || have.has(l.hash) })),
    };
}

// ---------- sales tax payment rows ----------
/** make / remove the sales tax payment row for each of these lines so that it matches the line's flag. Returns { created, removed }. */
async function syncTaxLinks({ store, ids }) {
    if (!ids.length) return { created: 0, removed: 0 };
    const lines = await store.loadLinesByIds(ids);
    let created = 0, removed = 0;
    for (const l of lines) {
        const isTax = TAX_FLAGS.includes(l.flag);
        if (isTax && !l.tax_payment_id) {
            const c = cents(l);   // money out is a payment (positive), money in is a refund (negative payment: it raises what is owed)
            const id = await store.createTaxPayment({ paid_date: l.posted_date, period: 'to set', jurisdiction: 'New York', amount: centsToStr(-c), note: String(l.description).slice(0, 190) });
            await store.updateLines([l.id], { tax_payment_id: id });
            created += 1;
        } else if (!isTax && l.tax_payment_id) {
            await store.deleteTaxPayment(l.tax_payment_id);
            await store.updateLines([l.id], { tax_payment_id: null });
            removed += 1;
        }
    }
    return { created, removed };
}

async function saveStatement({ store, parsed, saveAnyway = false, now = new Date() }) {
    const rec = parsed.reconciliation;
    if (await store.fileByHash(parsed.fileHash)) return { ok: true, alreadyImported: true, newLines: 0, skippedLines: parsed.lines.length, message: 'This exact file was imported before. Nothing was added.' };
    if (!rec.ok && !saveAnyway) return { ok: false, red: true, error: 'The balances do not agree (' + rec.note + '), so a line may be missing. Nothing was saved. Choose "save anyway" only if you know why.' };
    const have = await store.existingHashes(parsed.lines.map((l) => l.hash));
    const fresh = parsed.lines.filter((l) => !have.has(l.hash));
    const rules = await store.getRules();
    const accounts = await store.getAccounts();
    const fileId = await store.insertStatementFile({
        account_last4: parsed.accountLast4, file_name: String(parsed.fileName || '').slice(0, 200), file_hash: parsed.fileHash, period_start: parsed.periodStart, period_end: parsed.periodEnd,
        line_count: parsed.lines.length, new_lines: fresh.length, skipped_lines: parsed.lines.length - fresh.length, recon_ok: !!rec.ok, recon_note: rec.ok ? null : String(rec.note).slice(0, 300),
        opening: parsed.opening === null || parsed.opening === undefined ? null : centsToStr(parsed.opening), closing: parsed.closing === null || parsed.closing === undefined ? null : centsToStr(parsed.closing),
    });
    const rows = fresh.map((l) => lineRow(parsed, l, fileId, categorize({ account_last4: parsed.accountLast4, date: l.date, description: l.description, cents: l.cents }, rules, accounts), now));
    const inserted = await store.insertLines(rows);
    await syncTaxLinks({ store, ids: (inserted || []).filter((r) => TAX_FLAGS.includes(r.flag)).map((r) => r.id) });
    const matched = rows.filter((r) => r.status === 'auto').length;
    return { ok: true, fileId, newLines: rows.length, skippedLines: parsed.lines.length - rows.length, matched, inReview: rows.length - matched, savedAnyway: !rec.ok };
}

/** run the rules again over every line that Jerry has not confirmed himself. Returns how many lines changed. */
async function reapplyRules({ store, now = new Date() }) {
    const [rules, accounts, lines] = [await store.getRules(), await store.getAccounts(), await store.loadLines({ unconfirmedOnly: true })];
    const groups = new Map();
    for (const l of lines) {
        const c = categorize({ account_last4: l.account_last4, date: l.posted_date, description: l.description, cents: cents(l) }, rules, accounts);
        if (l.flag === c.flag && l.status === c.status && (l.category_id || null) === (c.category_id || null) && (l.vendor || null) === (c.vendor || null)) continue;
        const k = JSON.stringify([c.flag, c.status, c.category_id, c.vendor, c.rule_id, c.note]);
        (groups.get(k) || groups.set(k, { c, ids: [] }).get(k)).ids.push(l.id);
    }
    let changed = 0; const touched = [];
    for (const { c, ids } of groups.values()) { await store.updateLines(ids, { flag: c.flag, status: c.status, category_id: c.category_id, vendor: c.vendor, rule_id: c.rule_id, note: c.note, updated_at: now.toISOString() }); changed += ids.length; touched.push(...ids); }
    await syncTaxLinks({ store, ids: touched });
    return changed;
}

// ---------- Review: one card per vendor text AND direction ----------
/** the Review queue: lines that still need a decision, grouped by vendor text, with money out and money in in SEPARATE cards */
function buildReview(lines) {
    const g = {};
    for (const l of lines) {
        if (l.status !== 'review') continue;
        const dir = directionOf(cents(l));
        const key = vendorKey(l.description);
        const id = key + '|' + dir;
        const x = g[id] || (g[id] = { id, key, direction: dir, lines: 0, out: 0, outLines: 0, in: 0, inLines: 0, cents: 0, spent: 0, accounts: new Set(), sample: l.description, first: l.posted_date, last: l.posted_date, ids: [], note: l.note || null, suggestion: null });
        const c = cents(l);
        x.lines += 1; x.cents += c; if (c < 0) { x.spent += -c; x.out += -c; x.outLines += 1; } else { x.in += c; x.inLines += 1; }
        x.accounts.add(l.account_last4); x.ids.push(l.id);
        if (l.posted_date < x.first) x.first = l.posted_date; if (l.posted_date > x.last) x.last = l.posted_date; if (l.note && !x.note) x.note = l.note;
        if (!x.suggestion) x.suggestion = suggest({ description: l.description, cents: c, account_last4: l.account_last4 });
    }
    const groups = Object.values(g).map((x) => ({ ...x, accounts: [...x.accounts].sort() })).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
    return {
        groups, lines: groups.reduce((s, x) => s + x.lines, 0), cents: groups.reduce((s, x) => s + x.cents, 0), spent: groups.reduce((s, x) => s + x.spent, 0),
        out: groups.reduce((s, x) => s + x.out, 0), outLines: groups.reduce((s, x) => s + x.outLines, 0), in: groups.reduce((s, x) => s + x.in, 0), inLines: groups.reduce((s, x) => s + x.inLines, 0),
    };
}

const catFor = (cats, flag, given) => {
    let categoryId = given ? Number(given) : null;
    if (categoryId && !cats.find((c) => c.id === categoryId)) return { error: 'That category does not exist.' };
    if (!categoryId && flag === 'cost_of_goods') categoryId = (cats.find((c) => /cost of goods/i.test(c.name)) || {}).id || null;
    if (!categoryId && flag === 'personal') categoryId = (cats.find((c) => /^Personal/i.test(c.name)) || {}).id || null;
    if (!categoryId && flag === 'service_income') categoryId = (cats.find((c) => /^Gross receipts/i.test(c.name)) || {}).id || null;   // Schedule C line 1
    if (!categoryId && flag === 'owner_transfer') categoryId = (cats.find((c) => /^Owner draw/i.test(c.name)) || {}).id || null;
    if (categoryId && (MOVES.includes(flag) && flag !== 'owner_transfer')) categoryId = null;   // moves and tax payments have no Schedule C category
    return { categoryId };
};

/** input { key, direction, lineIds?, category_id, flag, vendor, always } */
async function resolveReview({ store, input, now = new Date() }) {
    const flag = String(input.flag || '');
    if (!FLAGS.includes(flag) || flag === 'review') return { ok: false, error: 'Pick what this is: business, cost of goods, personal, owner transfer, card payment, payout or sales tax.' };
    const dir = input.direction === 'in' || input.direction === 'out' ? input.direction : null;
    if (dir && !(dir === 'out' ? FLAGS_OUT : FLAGS_IN).includes(flag)) return { ok: false, error: dir === 'out' ? 'That choice is for money coming in, but this card is money going out.' : 'That choice is for money going out, but this card is money coming in.' };
    const cats = await store.getCategories();
    const cf = catFor(cats, flag, input.category_id);
    if (cf.error) return { ok: false, error: cf.error };
    const categoryId = cf.categoryId;
    if (flag === 'business' && !categoryId) return { ok: false, error: 'Pick a Schedule C category' + (dir === 'in' ? ' (the refund reduces that category).' : ' for a business expense.') };
    const vendor = String(input.vendor || '').trim().slice(0, 100) || null;
    const key = String(input.key || '').trim();
    const ids = Array.isArray(input.lineIds) ? input.lineIds.map(Number) : null;
    const review = await store.loadLines({ status: 'review' });
    const targets = ids ? review.filter((l) => ids.includes(l.id)) : review.filter((l) => vendorKey(l.description) === key && (!dir || directionOf(cents(l)) === dir));
    if (!targets.length) return { ok: false, error: 'No lines in the queue match that vendor any more.' };
    let ruleId = null;
    if (input.always) {
        if (!key) return { ok: false, error: 'A rule needs the vendor text.' };
        const r = await store.insertRule({ match_text: key, vendor, category_id: categoryId, flag: flag === 'cost_of_goods' ? 'business' : flag, cost_of_goods: flag === 'cost_of_goods', amount_min: null, amount_max: null, account_last4: null, direction: dir, note: null, active: true });
        ruleId = r.id;
    }
    await store.updateLines(targets.map((l) => l.id), { flag, status: 'confirmed', category_id: categoryId, vendor, note: null, rule_id: ruleId, updated_at: now.toISOString() });
    const tax = await syncTaxLinks({ store, ids: targets.map((l) => l.id) });
    let followed = 0;
    if (ruleId) followed = await reapplyRules({ store, now });
    await store.audit({ action: input.always ? 'review_rule' : 'review_lines', target: key || ids.join(','), detail: { flag, direction: dir, category_id: categoryId, vendor, lines: targets.length, ruleId } });
    return { ok: true, updated: targets.length, ruleId, followed, taxPayments: tax.created };
}

// ---------- editing filed lines ----------
const FIELDS = ['flag', 'category_id', 'vendor', 'note', 'status'];
const snap = (l) => ({ flag: l.flag, category_id: l.category_id || null, vendor: l.vendor || null, note: l.note || null, status: l.status });

/** the filed lines (by a rule or by hand), newest first, with the filters of the "All filed lines" page and the totals of the filtered list */
function filterFiled(lines, f = {}) {
    const q = String(f.q || '').trim().toUpperCase();
    const amt = q.replace(/[$,\s]/g, '');
    let list = lines.filter((l) => l.status !== 'review');
    list = list.filter((l) => (!f.account || l.account_last4 === f.account) && (!f.month || String(l.posted_date).slice(0, 7) === f.month) && (!f.flag || l.flag === f.flag) && (!f.category || String(l.category_id) === String(f.category))
        && (!f.dir || f.dir === 'both' || directionOf(cents(l)) === f.dir) && (!f.by || (f.by === 'rule' ? l.status === 'auto' : l.status === 'confirmed'))
        && (!q || String(l.description).toUpperCase().includes(q) || String(l.vendor || '').toUpperCase().includes(q) || String(l.note || '').toUpperCase().includes(q) || (/^-?\d+(\.\d+)?$/.test(amt) && String(l.amount).replace('-', '').startsWith(amt.replace('-', '')))));
    list.sort((a, b) => String(b.posted_date).localeCompare(String(a.posted_date)) || b.id - a.id);
    const t = list.reduce((s, l) => { const c = cents(l); if (c < 0) s.out += -c; else s.in += c; return s; }, { out: 0, in: 0 });
    return { list, totals: { lines: list.length, out: t.out, in: t.in, net: t.in - t.out } };
}

/**
 * Change one or many filed lines by hand. input { ids, flag?, category_id?, vendor?, note?, sendBack?, alsoVendor?, updateRule?, confirmLinked? }
 * Only the fields given are changed. A line is never deleted. Changing the flag of a line tied to a sales tax payment removes that payment row (after a confirmation).
 */
async function editLines({ store, input, now = new Date() }) {
    const ids = (Array.isArray(input.ids) ? input.ids : [input.id]).map(Number).filter(Boolean);
    if (!ids.length) return { ok: false, error: 'No lines were chosen.' };
    const sendBack = input.sendBack === true;
    const patch = {};
    if (sendBack) Object.assign(patch, { flag: 'review', status: 'review', category_id: null });
    else {
        if (input.flag !== undefined && input.flag !== null && input.flag !== '') { if (!FLAGS.includes(input.flag)) return { ok: false, error: 'Pick a flag.' }; patch.flag = input.flag; }
        if (input.category_id !== undefined) patch.category_id = input.category_id ? Number(input.category_id) : null;
        if (input.vendor !== undefined) patch.vendor = String(input.vendor || '').trim().slice(0, 100) || null;
        if (input.note !== undefined) patch.note = String(input.note || '').trim().slice(0, 200) || null;
        if (patch.flag === 'review') { patch.status = 'review'; } else patch.status = 'confirmed';
    }
    if (!Object.keys(patch).length) return { ok: false, error: 'Nothing to change.' };
    if (patch.category_id) { const cats = await store.getCategories(); if (!cats.find((c) => c.id === patch.category_id)) return { ok: false, error: 'That category does not exist.' }; }
    let targets = await store.loadLinesByIds(ids);
    if (!targets.length) return { ok: false, error: 'Those lines were not found.' };
    if (input.alsoVendor === true) {
        const keys = new Set(targets.map((l) => vendorKey(l.description) + '|' + directionOf(cents(l))));
        const all = await store.loadLines({});
        const extra = all.filter((l) => !ids.includes(l.id) && keys.has(vendorKey(l.description) + '|' + directionOf(cents(l))));
        targets = targets.concat(extra);
    }
    if (patch.flag === 'business') for (const l of targets) { const cat = ('category_id' in patch) ? patch.category_id : l.category_id; if (!cat) return { ok: false, error: 'A business line needs a Schedule C category. Pick one.' }; }
    // linked sales tax payment rows
    const willUnlink = targets.filter((l) => l.tax_payment_id && patch.flag !== undefined && !TAX_FLAGS.includes(patch.flag));
    if (willUnlink.length && input.confirmLinked !== true) return { ok: false, needsConfirm: true, error: `${willUnlink.length} of these lines made a sales tax payment row. Changing them removes that row and the Sales tax balance changes. Confirm to go on.`, linked: willUnlink.length };
    const history = [];
    for (const l of targets) {
        const before = snap(l);
        const fields = { ...patch };
        if (fields.flag && fields.flag !== 'review' && patch.category_id === undefined) {
            // a move or a tax payment has no Schedule C category; personal / owner transfer / cost of goods get theirs
            if (fields.flag === 'business') fields.category_id = l.category_id || null;
            else fields.category_id = catFor(await store.getCategories(), fields.flag, null).categoryId ?? null;
        }
        await store.updateLines([l.id], { ...fields, rule_id: patch.flag || sendBack ? null : l.rule_id, updated_at: now.toISOString() });
        const after = { ...before, ...fields };
        history.push({ id: l.id, old: before, new: snap({ ...l, ...after }) });
        await store.audit({ action: 'edit_bank_line', target: String(l.id), detail: { old: before, new: snap({ ...l, ...after }), description: String(l.description).slice(0, 60), sendBack } });
    }
    const tax = await syncTaxLinks({ store, ids: targets.map((l) => l.id) });
    let rules = 0;
    if (input.updateRule === true && !sendBack && patch.flag) {
        const seen = new Set();
        for (const l of targets) {
            const key = vendorKey(l.description), dir = directionOf(cents(l));
            if (seen.has(key + '|' + dir)) continue; seen.add(key + '|' + dir);
            const ruleFields = { vendor: patch.vendor !== undefined ? patch.vendor : l.vendor, category_id: ('category_id' in patch) ? patch.category_id : l.category_id, flag: patch.flag === 'cost_of_goods' ? 'business' : patch.flag, cost_of_goods: patch.flag === 'cost_of_goods' };
            if (l.rule_id) await store.updateRule(l.rule_id, ruleFields); else await store.insertRule({ match_text: key, ...ruleFields, amount_min: null, amount_max: null, account_last4: null, direction: dir, note: null, active: true });
            rules += 1;
        }
        await store.audit({ action: 'edit_rule_from_line', target: [...seen].join(','), detail: { flag: patch.flag, rules } });
    }
    return { ok: true, changed: targets.length, alsoVendor: targets.length - ids.length, taxCreated: tax.created, taxRemoved: tax.removed, rules };
}

/** the old "change one line" call, kept for the older page code: one line, new flag and category, confirmed */
async function setLine({ store, input, now = new Date() }) {
    if (!FLAGS.includes(String(input.flag || ''))) return { ok: false, error: 'Pick a flag.' };
    return editLines({ store, input: { ids: [input.id], flag: input.flag, category_id: input.category_id || null, vendor: input.vendor, note: input.note, confirmLinked: input.confirmLinked }, now });
}

module.exports = { previewStatement, saveStatement, reapplyRules, buildReview, resolveReview, setLine, editLines, filterFiled, syncTaxLinks, MOVES };
