// lib/books/bank/engine.js
// Statement import, rules and review. Everything goes through an injected bank store so it can be tested.
//   preview: parse + check what is new (nothing saved)
//   save: RED (balances do not agree) is refused unless saveAnyway; a file already imported, or lines already there, are skipped and counted
//   review: Jerry picks category + flag for a vendor once; "always" makes a rule and every matching line (past and future) follows it
const { centsToStr } = require('../util');
const { categorize, vendorKey, FLAGS, MOVES } = require('./rules');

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
    await store.insertLines(rows);
    const matched = rows.filter((r) => r.status === 'auto').length;
    return { ok: true, fileId, newLines: rows.length, skippedLines: parsed.lines.length - rows.length, matched, inReview: rows.length - matched, savedAnyway: !rec.ok };
}

/** run the rules again over every line that Jerry has not confirmed himself. Returns how many lines changed. */
async function reapplyRules({ store, now = new Date() }) {
    const [rules, accounts, lines] = [await store.getRules(), await store.getAccounts(), await store.loadLines({ unconfirmedOnly: true })];
    const groups = new Map();
    for (const l of lines) {
        const c = categorize({ account_last4: l.account_last4, date: l.posted_date, description: l.description, cents: Math.round(Number(l.amount) * 100) }, rules, accounts);
        if (l.flag === c.flag && l.status === c.status && (l.category_id || null) === (c.category_id || null) && (l.vendor || null) === (c.vendor || null)) continue;
        const k = JSON.stringify([c.flag, c.status, c.category_id, c.vendor, c.rule_id, c.note]);
        (groups.get(k) || groups.set(k, { c, ids: [] }).get(k)).ids.push(l.id);
    }
    let changed = 0;
    for (const { c, ids } of groups.values()) { await store.updateLines(ids, { flag: c.flag, status: c.status, category_id: c.category_id, vendor: c.vendor, rule_id: c.rule_id, note: c.note, updated_at: now.toISOString() }); changed += ids.length; }
    return changed;
}

/** the Review queue: lines that still need a decision, grouped by vendor text */
function buildReview(lines) {
    const g = {};
    for (const l of lines) {
        if (l.status !== 'review') continue;
        const key = vendorKey(l.description);
        const x = g[key] || (g[key] = { key, lines: 0, cents: 0, spent: 0, accounts: new Set(), sample: l.description, first: l.posted_date, last: l.posted_date, ids: [], note: l.note || null });
        x.lines += 1; const c = Math.round(Number(l.amount) * 100); x.cents += c; if (c < 0) x.spent += -c; x.accounts.add(l.account_last4); x.ids.push(l.id);
        if (l.posted_date < x.first) x.first = l.posted_date; if (l.posted_date > x.last) x.last = l.posted_date; if (l.note && !x.note) x.note = l.note;
    }
    const groups = Object.values(g).map((x) => ({ ...x, accounts: [...x.accounts].sort() })).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
    return { groups, lines: groups.reduce((s, x) => s + x.lines, 0), cents: groups.reduce((s, x) => s + x.cents, 0), spent: groups.reduce((s, x) => s + x.spent, 0) };
}

/** input { key | lineIds, category_id, flag, vendor, always } */
async function resolveReview({ store, input, now = new Date() }) {
    const flag = String(input.flag || '');
    if (!FLAGS.includes(flag) || flag === 'review') return { ok: false, error: 'Pick what this is: business, cost of goods, personal, owner transfer, card payment or payout.' };
    const cats = await store.getCategories();
    let categoryId = input.category_id ? Number(input.category_id) : null;
    if (categoryId && !cats.find((c) => c.id === categoryId)) return { ok: false, error: 'That category does not exist.' };
    if (!categoryId && flag === 'cost_of_goods') categoryId = (cats.find((c) => /cost of goods/i.test(c.name)) || {}).id || null;
    if (!categoryId && flag === 'personal') categoryId = (cats.find((c) => /^Personal/i.test(c.name)) || {}).id || null;
    if (!categoryId && flag === 'owner_transfer') categoryId = (cats.find((c) => /^Owner draw/i.test(c.name)) || {}).id || null;
    if (flag === 'business' && !categoryId) return { ok: false, error: 'Pick a Schedule C category for a business expense.' };
    const vendor = String(input.vendor || '').trim().slice(0, 100) || null;
    const key = String(input.key || '').trim();
    let ids = Array.isArray(input.lineIds) ? input.lineIds.map(Number) : null;
    const review = (await store.loadLines({ status: 'review' }));
    const targets = ids ? review.filter((l) => ids.includes(l.id)) : review.filter((l) => vendorKey(l.description) === key);
    if (!targets.length) return { ok: false, error: 'No lines in the queue match that vendor any more.' };
    let ruleId = null;
    if (input.always) {
        if (!key) return { ok: false, error: 'A rule needs the vendor text.' };
        const r = await store.insertRule({ match_text: key, vendor, category_id: categoryId, flag: flag === 'cost_of_goods' ? 'business' : flag, cost_of_goods: flag === 'cost_of_goods', amount_min: null, amount_max: null, account_last4: null, note: null, active: true });
        ruleId = r.id;
    }
    await store.updateLines(targets.map((l) => l.id), { flag, status: 'confirmed', category_id: categoryId, vendor, note: null, rule_id: ruleId, updated_at: now.toISOString() });
    let followed = 0;
    if (ruleId) followed = await reapplyRules({ store, now });
    await store.audit({ action: input.always ? 'review_rule' : 'review_lines', target: key || ids.join(','), detail: { flag, category_id: categoryId, vendor, lines: targets.length, ruleId } });
    return { ok: true, updated: targets.length, ruleId, followed };
}

/** change one line by hand (category / flag / vendor / note): it becomes confirmed and no rule touches it again */
async function setLine({ store, input, now = new Date() }) {
    const flag = String(input.flag || '');
    if (!FLAGS.includes(flag)) return { ok: false, error: 'Pick a flag.' };
    await store.updateLines([Number(input.id)], { flag, status: flag === 'review' ? 'review' : 'confirmed', category_id: input.category_id ? Number(input.category_id) : null, vendor: String(input.vendor || '').trim().slice(0, 100) || null, note: String(input.note || '').trim().slice(0, 200) || null, updated_at: now.toISOString() });
    await store.audit({ action: 'set_bank_line', target: String(input.id), detail: { flag, category_id: input.category_id || null } });
    return { ok: true };
}

module.exports = { previewStatement, saveStatement, reapplyRules, buildReview, resolveReview, setLine, MOVES };
