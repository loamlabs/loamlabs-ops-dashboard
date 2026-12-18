// lib/berd-decision.js
// The Berd decision of a hub: custom.berd_compatible (blank, ok, inserts, no, check) and custom.berd_note ("<code>: free text", Jerry only), PRODUCT level.
// The builder and the order read these two fields in Shopify, so SHOPIFY IS THE ONLY SOURCE OF TRUTH. The Component library (hubs.json) shows only the DECISION as a mirror
// (hubs.json is served to customers by the calculator API: the note and the reason never go into it).
//   edit = read the current values (Shopify, call 1) -> log old values (GitHub) -> metafieldsSet (call 2) -> read back (call 3) -> then the library save of ONE hub's rows.
//   Nothing here talks to Supabase. The network and the log are injected so tests use fakes.
const BERD_KEY = 'Metafield: custom.berd_compatible [single_line_text_field]';   // the library column (product-level naming, as the other hub fields)
const DECISIONS = ['ok', 'inserts', 'no', 'check'];
const CODES = ['inline-bolt', 'radial-only', 'system-hub', 'dynamo-motor', 'paired-spokes', 'inserts-only', 'other'];
const CODE_LABELS = {
    'inline-bolt': 'Rotor bolt in line with a spoke hole', 'radial-only': 'Laces radial only', 'system-hub': 'System hub (I9 System and similar)',
    'dynamo-motor': 'Dynamo or hub-drive motor', 'paired-spokes': 'Paired spokes', 'inserts-only': 'Works only with Berd inserts', other: 'Other',
};
const NOTE_MAX = 250;   // a Shopify single line text value is at most 255 characters

const str = (v) => (v === undefined || v === null ? '' : String(v)).trim();
const clean = (s) => str(s).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ');

/** "<code>: free text" -> { code, text }. No colon, or a code that is not on the list, reads as "other" with the whole note as text. */
function parseNote(note) {
    const n = clean(note);
    if (!n) return { code: '', text: '' };
    const m = n.match(/^([a-z]+(?:-[a-z]+)*)(?::\s*(.*))?$/);
    if (m && CODES.includes(m[1])) return { code: m[1], text: str(m[2]) };
    return { code: 'other', text: n };
}
/** { code, text } -> the note value; a code alone is fine; text alone becomes "other: text"; nothing -> '' */
function composeNote(code, text) {
    const c = str(code).toLowerCase(), t = clean(text);
    if (!c && !t) return '';
    const cc = CODES.includes(c) ? c : 'other';
    return t ? `${cc}: ${t}` : cc;
}
/** @returns {{ok:true, decision:string, note:string}|{ok:false, error:string}} decision '' = clear the flag (and the note) */
function validateInput({ decision, code, text, rawNote } = {}) {
    const d = str(decision).toLowerCase();
    if (d !== '' && !DECISIONS.includes(d)) return { ok: false, error: `The decision must be blank, ${DECISIONS.join(', ')} (not "${str(decision)}").` };
    if (str(code) !== '' && !CODES.includes(str(code).toLowerCase())) return { ok: false, error: `Unknown reason code "${str(code)}". Use ${CODES.join(', ')}.` };
    const note = d === '' ? '' : (rawNote !== undefined ? clean(rawNote) : composeNote(code, text));
    if (note.length > NOTE_MAX) return { ok: false, error: `The note is ${note.length} characters; at most ${NOTE_MAX}.` };
    return { ok: true, decision: d, note };
}

/** what to write, from the current Shopify state: { set:[{key,value}], del:[key], unchanged } */
function buildPlan(current, want) {
    const curDecision = str(current && current.decision).toLowerCase(), curNote = str(current && current.note);
    const set = [], del = [];
    if (want.decision === '') { if (curDecision !== '') del.push('berd_compatible'); if (curNote !== '') del.push('berd_note'); }
    else {
        if (curDecision !== want.decision) set.push({ key: 'berd_compatible', value: want.decision });
        if (want.note === '') { if (curNote !== '') del.push('berd_note'); } else if (curNote !== want.note) set.push({ key: 'berd_note', value: want.note });
    }
    return { set, del, unchanged: set.length === 0 && del.length === 0 };
}

/** variants that carry their own berd_compatible: the builder reads the variant FIRST, so a hub-level edit would not apply to them */
const variantOverrides = (variants, decision) => (variants || []).filter((v) => str(v && v.value) !== '' && str(v.value).toLowerCase() !== decision).map((v) => ({ id: v.id, title: v.title, value: str(v.value) }));

/** rows of one product in a library list */
const rowsOfProduct = (rows, productId) => (rows || []).filter((r) => r && String(r.shopify_product_id || '') === String(productId));
/** the same list with the decision key set (or removed when blank) on that product's rows only; returns { rows, changed } */
function applyDecisionToRows(rows, productId, decision) {
    let changed = 0;
    const next = (rows || []).map((r) => {
        if (!r || String(r.shopify_product_id || '') !== String(productId)) return r;
        const cur = str(r[BERD_KEY]);
        if (cur === decision) return r;
        changed++;
        const { [BERD_KEY]: _drop, ...rest } = r;
        return decision === '' ? rest : { ...rest, [BERD_KEY]: decision };
    });
    return { rows: next, changed };
}

/**
 * One edit. All outside work is injected:
 *   shopify: { read(productId) -> { found, isHub, title, decision, note, variants:[{id,title,value}], moreVariants }, set(productId, [{key,value}]), del(productId, [key]) }
 *   log:     { append(entry) }  (called BEFORE any write; if it throws nothing is written)
 *   library: { save(productId, decision) -> { saved, skipped?, sha?, error? } }  (called only after Shopify is written and read back)
 * @returns {Promise<object>} { ok, ... } never throws
 */
async function executeEdit({ productId, input, enabled, shopify, log, library, kind = 'edit', now = () => new Date().toISOString(), title = '' }) {
    const v = validateInput(input);
    if (!v.ok) return { ok: false, error: v.error };
    try {
        const cur = await shopify.read(productId);
        if (!cur.found) return { ok: false, error: 'Shopify has no product with this id.' };
        if (!cur.isHub) return { ok: false, error: 'This product is not tagged as a hub.' };
        if (cur.moreVariants) return { ok: false, error: 'This hub has more than 250 variants; the check for variant values cannot be completed, nothing was written.' };
        const over = variantOverrides(cur.variants, v.decision);
        if (over.length) return { ok: false, error: `${over.length} variant(s) of this hub carry their own Berd value (${over.slice(0, 3).map((o) => `${o.title}: ${o.value}`).join('; ')}). The builder reads the variant first, so the hub-level edit would not apply to them. Clear those variant values first. Nothing was written.`, overrides: over };
        const plan = buildPlan(cur, v);
        const preview = { productId, title: cur.title, from: { decision: cur.decision, note: cur.note }, to: { decision: v.decision, note: v.note }, plan };
        if (!enabled) return { ok: false, switchedOff: true, error: 'Writing Berd decisions is switched off on the server (BERD_WRITE_ENABLED). Preview only; nothing was written.', preview };
        if (plan.unchanged) {
            const lib = library ? await library.save(productId, v.decision, cur.title) : { saved: false, skipped: true };
            return { ok: true, unchanged: true, preview, library: lib, shopifyCalls: 1 };
        }
        await log.append({ at: now(), kind, productId: String(productId), title: title || cur.title, old: { decision: cur.decision, note: cur.note }, new: { decision: v.decision, note: v.note } });
        let calls = 1;
        if (plan.set.length) { await shopify.set(productId, plan.set); calls++; }
        if (plan.del.length) { await shopify.del(productId, plan.del); calls++; }
        const back = await shopify.read(productId); calls++;
        if (str(back.decision).toLowerCase() !== v.decision || str(back.note) !== v.note) return { ok: false, error: `Shopify did not read back as written (decision "${str(back.decision)}", note "${str(back.note)}"). The log has the old values. Check the hub in Shopify.`, preview, shopifyCalls: calls };
        const lib = library ? await library.save(productId, v.decision, cur.title) : { saved: false, skipped: true };
        return { ok: true, preview, library: lib, shopifyCalls: calls };
    } catch (e) {
        return { ok: false, error: String(e && e.message || e).slice(0, 200) };
    }
}

/** undo = the same edit with the old values of the newest logged edit for this product that is not itself an undo */
function planUndo(logList, productId) {
    const entry = [...(logList || [])].reverse().find((e) => String(e.productId) === String(productId) && e.kind !== 'undo');
    if (!entry) return null;
    return { input: { decision: str(entry.old && entry.old.decision).toLowerCase(), rawNote: str(entry.old && entry.old.note) }, entry };
}

module.exports = { BERD_KEY, DECISIONS, CODES, CODE_LABELS, NOTE_MAX, parseNote, composeNote, validateInput, buildPlan, variantOverrides, rowsOfProduct, applyDecisionToRows, executeEdit, planUndo };
