// lib/signature-build/naming.js
// Proposes the master's name from the part products. Jerry edits the short name on the plan page before confirming.
const { slugify } = require('./util');

const TITLE_SUFFIX = 'Wheelset | Custom-built MTB/Gravel Wheels';
const FORBIDDEN = /we\s*are\s*one|\bwao\b/i;   // never in a master's name
const SEO_MIN = 47, SEO_MAX = 59;

// ---- the rim's material in the name (Dec 15 2026): "Reserve 30|HD Carbon + Chris King Boost", "DT Swiss FR 571 Alloy Mullet".
// The word comes from the rim product's own tag, never from a guess. The WEB ADDRESS and the RULE NAME are made from the name WITHOUT the word
// (the "base name"), exactly as before, so a duplicate is still found by its address and its rule name.
const MATERIAL_BY_TAG = { carbonrim: 'Carbon', aluminumrim: 'Alloy' };
const MATERIAL_WORD = /\s+(Carbon|Alloy|Aluminum|Aluminium)(?=\s|$)/i;
const hasMaterialWord = (name) => MATERIAL_WORD.test(String(name || ''));

/** 'Carbon' or 'Alloy' from a rim product's tags (carbonrim / aluminumrim); '' when it has neither, or both */
function materialOf(tags) {
    const found = new Set((Array.isArray(tags) ? tags : []).map((t) => MATERIAL_BY_TAG[String(t).trim().toLowerCase()]).filter(Boolean));
    return found.size === 1 ? [...found][0] : '';
}

/** one material for the pair of rims: both the same, else '' (with the reason when a word is missing) */
function pairMaterial(frontTags, rearTags) {
    const f = materialOf(frontTags), r = materialOf(rearTags);
    if (f && f === r) return { material: f, why: '' };
    if (f && r) return { material: '', why: `the front rim is ${f} and the rear rim is ${r}` };
    return { material: '', why: 'the rim product has neither the carbonrim nor the aluminumrim tag' };
}

/** "Reserve 30|HD AL" -> "Reserve 30|HD" before the word Alloy (the word replaces "AL") */
const noAl = (model) => String(model || '').replace(/\s+AL$/i, '');

/** the name with the material word right after the model, before a trailing "Mullet" / "MX": "DT Swiss FR 571 Mullet" -> "DT Swiss FR 571 Alloy Mullet" */
function withMaterial(name, material) {
    const n = String(name || '').trim();
    if (!material || hasMaterialWord(n)) return n;
    const m = /^(.*?)(\s+(?:Mullet|MX)\b.*)?$/i.exec(n);
    return `${material === 'Alloy' ? noAl(m[1]) : m[1]} ${material}${m[2] || ''}`;
}

/** the name without its material word (the word is looked for in the rim part, before " + ") */
function stripMaterial(name) {
    const n = String(name || '').trim(), i = n.indexOf(' + ');
    return (i < 0 ? n : n.slice(0, i)).replace(MATERIAL_WORD, '') + (i < 0 ? '' : n.slice(i));
}

/** SEO title: the usual pattern first; when it is not 47 to 59 characters a shorter wording that is, the material word always kept */
function seoTitleFor(name, patterns = ['Wheelset | LoamLabs', 'Wheels | LoamLabs', '| LoamLabs']) {
    const candidates = patterns.map((p) => `${name} ${p}`);
    const hit = candidates.find((t) => t.length >= SEO_MIN && t.length <= SEO_MAX);
    return { title: hit || candidates[0], inRange: !!hit };
}

function rimModel(title) {
    return String(title || '').replace(/\s+(Carbon|Alloy|Aluminum|Aluminium)?\s*Rims?\b.*$/i, '').trim();
}

function hubModel(title) {
    return String(title || '').replace(/\s+(Front|Rear)?\s*Hub\b.*$/i, '').replace(/\s+-\s+.*$/, '').trim();
}

/**
 * @param {object} p { frontRimTitle, rearRimTitle, frontHubTitle, spokeTitle, frontRimTags, rearRimTags }
 * @returns {{ name: string, base: string, material: string, materialWhy: string, warnings: string[] }}
 *   name = with the rim's material word; base = the name as it was made before the word was added (address and rule name come from it)
 */
function proposeName(p) {
    const warnings = [];
    const fr = rimModel(p.frontRimTitle), rr = rimModel(p.rearRimTitle);
    let rim = fr, rimShown = fr;
    if (fr !== rr) { rim = `${fr} / ${rr}`; rimShown = rim; warnings.push('Front and rear rims are different models: check the name wording (for example "40/44").'); }
    let hub = hubModel(p.frontHubTitle);
    if (/berd/i.test(p.spokeTitle || '') && !/berd/i.test(hub)) hub += ' Berd';
    const { material, why } = pairMaterial(p.frontRimTags, p.rearRimTags);
    if (material === 'Alloy') rimShown = fr !== rr ? `${noAl(fr)} / ${noAl(rr)}` : noAl(fr);
    return { name: `${material ? rimShown + ' ' + material : rimShown} + ${hub}`, base: `${rim} + ${hub}`, material, materialWhy: why, warnings };
}

/**
 * Everything derived from the short name. `base` = the name before the material word was added; given when the name is the tool's own proposal,
 * else it is the name with its material word taken out.
 */
function derive(name, { base } = {}) {
    const clean = String(name).trim().replace(/^LoamLabs\s+/i, '');
    const baseName = base !== undefined ? String(base).trim().replace(/^LoamLabs\s+/i, '') : stripMaterial(clean);
    const seo = seoTitleFor(clean);
    return {
        name: clean,
        baseName,
        title: `${clean} ${TITLE_SUFFIX}`,                    // Nov 28: no "LoamLabs" in the title or handle (the rule name below keeps it)
        handle: `${slugify(baseName)}-wheelset`,               // address and rule name: from the name without the material word, as before
        legacyHandle: `loamlabs-${slugify(baseName)}-wheelset`,  // only to recognise masters made before the rename
        ruleName: `LoamLabs ${baseName}`,
        seoTitle: seo.title, seoTitleInRange: seo.inRange,
        forbidden: FORBIDDEN.test(clean),
    };
}

const USE_WORD = { mtb: 'MTB', gravelroad: 'gravel', hybrid: 'hybrid' };

function seoDescription({ use, rim, hub, spoke }) {
    return `Hand-built ${use} wheelset: ${rim}, ${hub}, ${spoke}. Built in our shop by LoamLabs.`;
}

module.exports = { proposeName, derive, rimModel, hubModel, seoDescription, USE_WORD, FORBIDDEN, TITLE_SUFFIX, materialOf, pairMaterial, withMaterial, stripMaterial, hasMaterialWord, seoTitleFor, SEO_MIN, SEO_MAX };
