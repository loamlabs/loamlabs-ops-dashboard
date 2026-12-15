// lib/signature-build/hub/naming.js
// Titles, handles, SEO and rule names for hub-choice products (contract section A.1). Pure.
const { slugify, stable } = require('../util');
const { FORBIDDEN, stripMaterial, seoTitleFor: seoFor } = require('../naming');
const { TITLE_SUFFIX, spacingName } = require('./constants');

const SEO_MIN = 47, SEO_MAX = 59;

/**
 * SEO title: the contract pattern first, then shorter ones until it is 47 to 59 characters (Mullet names are too long for the first pattern:
 * "Reserve 30|DH Mullet 6-Bolt Wheelset, Choose Your Hub | LoamLabs" is 64). Jerry can edit it on the plan page.
 */
function seoTitleFor(name) {
    // the last three are only for the longer names that carry a material word ("Reserve 30|DH Carbon Mullet"): the word stays, the rest gets shorter
    const r = seoFor(name, ['6-Bolt Wheelset, Choose Your Hub | LoamLabs', '6-Bolt Wheelset, Choose Hub | LoamLabs', '6-Bolt Wheelset | LoamLabs', '6-Bolt Wheels | LoamLabs', 'Wheelset | LoamLabs', '| LoamLabs']);
    return { ...r, tried: [] };
}

// Jerry's naming rule (Nov 28): wheel build titles have no "LoamLabs" and handles no "loamlabs-". Unchanged: vendor, product type, the tag loamlabs-build, the collection loamlabs-signature-builds
// and the RULE names ("LoamLabs <name> + <hub> <spacing>": the order engine matches a rim colour as the end of that name). The 16 masters made before Nov 28 had the old naming;
// `legacyTitle` and `legacyHandle` are kept ONLY to recognise them.
const stripBrand = (t) => String(t || '').trim().replace(/^LoamLabs\s+/i, '');
const stripHandleBrand = (h) => String(h || '').trim().toLowerCase().replace(/^loamlabs-/, '');

/**
 * @param {string} name short name, e.g. "Reserve 30|DH Carbon Mullet" (with the rim's material word)
 * @param {{base?: string}} o  base = the name before the material word was added (the catalogue name); the address is made from it, so it does not change
 */
function hubChoiceNames(name, { base } = {}) {
    const clean = String(name || '').trim().replace(/^LoamLabs\s+/i, '');
    const baseName = base !== undefined ? String(base).trim().replace(/^LoamLabs\s+/i, '') : stripMaterial(clean);
    const seo = seoTitleFor(clean);
    return {
        name: clean,
        baseName,
        title: `${clean} ${TITLE_SUFFIX}`,
        baseTitle: `${baseName} ${TITLE_SUFFIX}`,
        handle: `${slugify(baseName)}-wheelset`,
        legacyTitle: `LoamLabs ${clean} ${TITLE_SUFFIX}`,
        legacyHandle: `loamlabs-${slugify(baseName)}-wheelset`,
        seoTitle: seo.title, seoTitleInRange: seo.inRange,
        forbidden: FORBIDDEN.test(clean),
    };
}

/** Unique, readable rule name, equal to ruleName in build_variant_recipe: "LoamLabs Reserve 30|DH Mullet + Industry Nine Hydra2 15x110/12x157". */
const ruleNameFor = (name, hubModel, spacing) => `LoamLabs ${String(name).trim().replace(/^LoamLabs\s+/i, '')} + ${hubModel} ${spacingName(spacing)}`;

/** 120 to 140 characters: the full hub list when it fits, then shorter wordings. */
function seoDescriptionFor({ use, rim, hubs }) {
    const n = hubs.length;
    const head = `Hand-built ${use} 6-Bolt wheelset: ${rim} rims, `;
    const tail = ' Built by LoamLabs.';
    const candidates = [
        `${head}choose your hub (${hubs.join(', ')}), Sapim Race spokes.${tail}`,
        `${head}choose from ${n} hubs including ${hubs.slice(0, 2).join(' and ')}, with Sapim Race spokes.${tail}`,
        `${head}choose from ${n} hubs, with Sapim Race spokes.${tail}`,
        `${head}choose from ${n} hubs and Sapim Race spokes, built to order.${tail}`,
    ];
    return candidates.find((t) => t.length >= 120 && t.length <= 140) || candidates.reduce((best, t) => (Math.abs(t.length - 130) < Math.abs(best.length - 130) ? t : best), candidates[0]);
}

/** The rims, spokes, nipples, sizes and style of a hub-choice build: the same rims and parts in two products means the same product. null for a master that names a hub (single builds). */
function hubChoiceBuildKey(recipe) {
    if (!recipe || typeof recipe !== 'object' || !recipe.parts || recipe.parts.frontHub || recipe.parts.rearHub) return null;
    const p = recipe.parts, sp = recipe.specs || {};
    if (!p.frontRim || !p.rearRim) return null;
    return stable({ rims: [String(p.frontRim), String(p.rearRim)], spokes: [String(p.frontSpokes), String(p.rearSpokes)], nipples: [String(p.frontNipples), String(p.rearNipples)], sizes: [sp.frontWheelSize, sp.rearWheelSize], style: recipe.ridingStyle });
}

/**
 * The existing master (new or old naming) this build would duplicate, or null. Found by: the handle in the new OR the old "loamlabs-" form, the same title with or without "LoamLabs ",
 * or the same hub-choice recipe (same rims, spokes, nipples, sizes and style). Never by the exact new handle alone, so a renamed master is not missed.
 * @param {{handle?:string,title?:string,recipeRaw?:string}[]} masters  @param {object} names  from hubChoiceNames  @param {object} sharedRecipe  buildSharedRecipe(config)
 * @returns {{master:object, why:string}|null}
 */
function findExistingMaster(masters, names, sharedRecipe) {
    const wantKey = hubChoiceBuildKey(sharedRecipe);
    for (const m of masters || []) {
        if (stripHandleBrand(m.handle) === stripHandleBrand(names.handle)) return { master: m, why: 'same handle' };
        const mt = stripBrand(m.title).toLowerCase();
        if (mt === stripBrand(names.title).toLowerCase() || (names.baseTitle && mt === stripBrand(names.baseTitle).toLowerCase())) return { master: m, why: 'same title' };   // with or without the material word
        if (wantKey) { let r = null; try { r = JSON.parse(m.recipeRaw || 'null'); } catch (e) { /* not JSON */ } if (hubChoiceBuildKey(r) === wantKey) return { master: m, why: 'same rims, spokes, nipples, sizes and style' }; }
    }
    return null;
}

module.exports = { findExistingMaster, hubChoiceBuildKey, stripBrand, stripHandleBrand, hubChoiceNames, ruleNameFor, seoTitleFor, seoDescriptionFor, SEO_MIN, SEO_MAX };
