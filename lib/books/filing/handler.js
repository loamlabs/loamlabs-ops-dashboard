// lib/books/filing/handler.js  the "Filing check" part of /api/books. Reads bank lines, shows findings; Apply goes through the normal line edit (engine.editLines) and writes a books_audit row.
const { runChecks, money, fromSettings } = require('./checks');
const E = require('../bank/engine');
const { toCsv } = require('../util');

const VIEWS = ['filing_check'];
const ACTIONS = ['filing_apply', 'filing_dismiss', 'filing_restore', 'filing_apply_check'];
const KEY = 'filing_dismissed';
const CHECK_NAMES = { A: 'Direction mismatches', B: 'Same vendor, filed different ways', C: 'Flag and category do not agree (or no category)', D: 'Owner transfers and card payments', E: 'Your known answers filed differently', F: 'Possible duplicates', G: 'Big or generic lines', H: 'Still in Review', I: "Jerry's last answers (applied together)" };

/** database bank lines -> the check shape (category by name) */
function normalize(rows, cats) {
    const name = Object.fromEntries((cats || []).map((c) => [c.id, c.name]));
    return rows.map((l) => ({ id: l.id, date: l.posted_date, account: l.account_last4, description: l.description, amount: l.amount, vendor: l.vendor, category: l.category_id ? name[l.category_id] || '' : '', flag: l.flag, status: l.status }));
}
async function loadDismissed(store) { const v = await store.getSetting(KEY, []); return Array.isArray(v) ? v : []; }
async function compute({ bank, store }) {
    const [rows, cats, dismissed] = await Promise.all([bank.loadLines({}), bank.getCategories(), loadDismissed(store)]);
    const lines = normalize(rows, cats);
    // vendor-specific answers are private: they live in the database (books_settings key filing_known), never in the code
    const known = fromSettings(await store.getSetting('filing_known', []));
    // cards paid from an account that is not in the statements: their payments are neutral card payments and are not listed as unpaired
    const outsideRaw = await store.getSetting('filing_outside_cards', []);
    const outsideCards = Array.isArray(outsideRaw) ? outsideRaw.map(String) : [];
    return { lines, cats, dismissed, known, result: runChecks({ lines, dismissed, known, outsideCards }) };
}

async function filingGet({ view, query, bank, filing }) {
    if (!VIEWS.includes(view)) return null;
    const { result, dismissed, known } = await compute({ bank, store: filing });
    if (query.csv) {
        const rows = [];
        for (const c of Object.keys(result.findings)) for (const f of result.findings[c]) rows.push([c, CHECK_NAMES[c], f.date, f.account, f.description, (f.amount / 100).toFixed(2), f.direction, f.filedAs, f.suggest ? f.suggest.flag + (f.suggest.category ? ' / ' + f.suggest.category : '') : '', f.confidence, f.reason, f.ids.length]);
        return { status: 200, csv: toCsv(['check', 'check_name', 'date', 'account_last4', 'description', 'amount', 'direction', 'filed_now', 'suggested', 'sure_or_ask', 'reason', 'lines'], rows), filename: 'books-filing-check.csv' };
    }
    return { status: 200, json: { names: CHECK_NAMES, counts: result.counts, findings: result.findings, totals: result.totals, dismissedCount: dismissed.length, knownLoaded: known.length } };
}

async function filingPost({ action, body, bank, filing, now }) {
    if (!ACTIONS.includes(action)) return null;
    const key = String(body.key || '');
    if (action === 'filing_restore') { await filing.setSetting(KEY, []); await bank.audit({ action: 'filing_restore', target: 'all', detail: {} }); return { status: 200, json: { ok: true } }; }
    if (action === 'filing_apply_check') {
        // one button for a whole check: applies every listed fix marked "sure" (each through the normal line edit), after ONE confirm that shows the count and dollars
        const check = String(body.check || '');
        if (!CHECK_NAMES[check]) return { status: 400, json: { ok: false, error: 'Unknown check.' } };
        const { result, cats } = await compute({ bank, store: filing });
        const list = result.findings[check].filter((f) => f.suggest && f.suggest.flag && f.confidence === 'sure');
        const lines = list.reduce((n, f) => n + f.ids.length, 0), cents = list.reduce((n, f) => n + Math.abs(f.amount), 0);
        if (body.confirm !== true) return { status: 200, json: { ok: true, needsConfirm: true, count: list.length, lines, cents, skippedAsk: result.findings[check].length - list.length } };
        let done = 0;
        for (const f of list) {
            const out = await applyFinding({ f, cats, bank, confirmLinked: body.confirmLinked === true, now });
            if (!out.ok) return { status: out.needsConfirm ? 409 : 400, json: { ok: false, needsConfirm: !!out.needsConfirm, error: `Stopped after ${done} of ${list.length}: ${out.error}`, done } };
            done += 1;
        }
        await bank.audit({ action: 'filing_apply_check', target: check, detail: { applied: done, lines, cents } });
        return { status: 200, json: { ok: true, done, lines, cents } };
    }
    if (!key) return { status: 400, json: { ok: false, error: 'No finding was chosen.' } };
    if (action === 'filing_dismiss') {
        const cur = await loadDismissed(filing);
        if (!cur.includes(key)) await filing.setSetting(KEY, cur.concat(key));
        await bank.audit({ action: 'filing_dismiss', target: key, detail: {} });
        return { status: 200, json: { ok: true } };
    }
    // apply: the server works the finding out again from the database, so a stale or invented key changes nothing
    const { result, cats } = await compute({ bank, store: filing });
    const f = Object.values(result.findings).flat().find((x) => x.key === key);
    if (!f) return { status: 404, json: { ok: false, error: 'That finding is gone (it may already be fixed). Reload the page.' } };
    if (!f.suggest || !f.suggest.flag) return { status: 400, json: { ok: false, error: 'This one has no suggested fix. Change it by hand in All filed lines.' } };
    const out = await applyFinding({ f, cats, bank, confirmLinked: body.confirmLinked === true, now });
    return { status: out.ok ? 200 : out.needsConfirm ? 409 : 400, json: out };
}
/** one finding through the normal line edit; writes the usual edit_bank_line rows and a filing_apply row */
async function applyFinding({ f, cats, bank, confirmLinked, now }) {
    const input = { ids: f.ids, confirmLinked };
    if (f.suggest.flag === 'review') input.sendBack = true;
    else {
        input.flag = f.suggest.flag;
        if (f.suggest.category) { const c = cats.find((x) => x.name === f.suggest.category); if (!c) return { ok: false, error: `The category "${f.suggest.category}" does not exist.` }; input.category_id = c.id; }
        if (f.suggest.vendor) input.vendor = f.suggest.vendor;
        if (f.suggest.note) input.note = f.suggest.note;
    }
    const out = await E.editLines({ store: bank, input, now });
    if (out.ok) await bank.audit({ action: 'filing_apply', target: f.key, detail: { check: f.check, ids: f.ids.slice(0, 40), to: f.suggest, description: f.description.slice(0, 60) } });
    return out;
}
module.exports = { filingGet, filingPost, compute, normalize, VIEWS, ACTIONS, CHECK_NAMES };
