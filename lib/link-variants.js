// lib/link-variants.js
// The matching behind the Component Library's "Link Variants" button (PURE, safe in the browser, unit tested).
// It was inline in pages/index.js. Spokes and nipples match exactly as before.
// Rims: the size and the hole count are also read from the row's own "Size" and "Spoke Count" options (today's rows keep them
// there and the grid reader finds neither), the size is compared with the variant's size option and the count with its count
// option (digits of one were compared with any option, so a 20" rim "matched" a 20h count), and a match whose ERD is more
// than 2 mm away from the row's is shown as "needs a look" and never linked.
// Hubs: a product can hold the same spoke count under two or three spacings, so a hub row that carries a spacing
// now only matches a store variant with that spacing. Nothing about a maker, a model or a part number is written here.

// the same clean-up the matcher has always used
const norm = (val) => String(val || '').toLowerCase().replace(/["'\\]/g, '').trim();
// spacing text: the same clean-up, plus runs of spaces count as one
const normSpacing = (val) => norm(val).replace(/\s+/g, ' ');
const digits = (val) => norm(val).replace(/\D/g, '');

const SPACING_ROW_KEYS = ['hub_spacing', 'Variant Metafield: custom.wheel_spec_hub_spacing [single_line_text_field]', 'wheel_spec_hub_spacing'];
const isSpacingOption = (name) => norm(name).includes('spacing');
const isColorOption = (name) => /colou?r/.test(norm(name));

/** the value of the row's own option whose NAME passes the test (rows hold "Option1 Name" / "Option1 Value", older rows "Option 1 Name") */
function rowOption(row, nameTest) {
    if (!row) return '';
    for (const i of [1, 2, 3]) {
        const name = row['Option' + i + ' Name'] !== undefined ? row['Option' + i + ' Name'] : row['Option ' + i + ' Name'];
        const value = row['Option' + i + ' Value'] !== undefined ? row['Option' + i + ' Value'] : row['Option ' + i + ' Value'];
        if (name && nameTest(String(name)) && value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
    }
    return '';
}
const isCountOption = (name) => /spoke count|hole count/.test(norm(name));
const isSizeOption = (name) => /(^|\s)size$/.test(norm(name));
const firstNumber = (val) => { const m = /\d+/.exec(norm(val)); return m ? m[0] : ''; };

/** the size and the hole count of a rim row: the two names the matcher has always asked the grid for, else the row's own options */
function rimRowSize(row, get) { return norm(get(row, 'Rim Size')) || norm(rowOption(row, isSizeOption)); }
function rimRowHoles(row, get) { return norm(get(row, 'Hole Count')) || norm(rowOption(row, isCountOption)); }

/** the variant's values to compare one row value with: its own option of that kind when it has one, else every option (as before) */
function variantValues(variant, nameTest) {
    const own = Object.entries(variant.options || {}).filter(([name]) => nameTest(name)).map(([, value]) => norm(value));
    return own.length ? own : Object.values(variant.options || {}).map(norm);
}
/** 3 = same text, 2 = same digits, 1 = same leading number (a store count "24h 2:1" for a row "24h"), 0 = no match */
function fitRank(rowValue, variantVals, allowLeading) {
    if (variantVals.some((v) => v === rowValue)) return 3;
    const d = rowValue.replace(/\D/g, '');
    if (d && variantVals.some((v) => v.replace(/\D/g, '') === d)) return 2;
    if (allowLeading && firstNumber(rowValue) && variantVals.some((v) => firstNumber(v) === firstNumber(rowValue))) return 1;
    return 0;
}

/** the spacing a library row carries ('' when it has none) */
function rowSpacing(row) {
    if (!row) return '';
    for (const k of SPACING_ROW_KEYS) { const v = row[k]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim(); }
    return rowOption(row, isSpacingOption);
}

/**
 * the spoke count of a hub row, digits only. First the two names the matcher has always asked the grid for; when both come back
 * blank (today's rows keep the count as the value of their "Spoke Count" option, which the grid reader does not find), the row's own option.
 */
function hubRowHoles(row, get) {
    return digits(get(row, 'Hole Count') || get(row, 'Spoke Count')) || digits(rowOption(row, isCountOption));
}

/** the spacing of a store variant: its spacing option, else custom.wheel_spec_hub_spacing ('' when it has none) */
function variantSpacing(variant) {
    if (!variant) return '';
    for (const [name, value] of Object.entries(variant.options || {})) if (isSpacingOption(name) && String(value || '').trim() !== '') return String(value).trim();
    const mf = (variant.metafields || []).find((m) => m && m.key === 'wheel_spec_hub_spacing' && String(m.value || '').trim() !== '');
    return mf ? String(mf.value).trim() : '';
}

/** how many different spacings the product's variants carry */
function productSpacingCount(variants) {
    return new Set((variants || []).map((v) => normSpacing(variantSpacing(v))).filter(Boolean)).size;
}

/** true when the variants differ in nothing but colour (colour has always been ignored by the matcher) */
function differOnlyInColor(variants) {
    const rest = (v) => JSON.stringify(Object.entries(v.options || {}).filter(([name]) => !isColorOption(name)).map(([name, value]) => [norm(name), norm(value)]).sort());
    return new Set(variants.map(rest)).size === 1;
}

/**
 * Proposals for the rows of ONE product.
 * @param {object} p
 * @param {'rims'|'hubs'|'spokes'|'nipples'} p.tab
 * @param {object[]} p.components   the library rows to link (all of this product)
 * @param {object[]} p.variants     the product's store variants: { id, full_id, title, options:{name:value}, metafields:[{key,value}] }
 * @param {string}   p.productTitle
 * @param {(row:object, key:string)=>any} p.get   the grid's value reader (getComponentValue)
 * @returns {object[]} one entry per row that matched or needs a look:
 *   { rid, title, productTitle, variantTitle, newVariantId, fullGid, _hasSpecMismatch, matchLabel }
 *   or, when more than one variant fits and the matcher must not choose:
 *   { rid, title, productTitle, needsLook:true, reason, candidates:[{id,title}], matchLabel }
 */
function proposeLinksForProduct({ tab, components, variants, productTitle, get }) {
    const proposals = [];
    const pool = [...(variants || [])];                       // a variant is offered to one row only
    const manySpacings = tab === 'hubs' && productSpacingCount(variants) > 1;

    for (const comp of components || []) {
        const compTitle = get(comp, 'Title') || comp.Title || 'Unnamed';
        let wantSpacing = '';
        let holesText = '';
        const rimRank = new Map();                            // variant -> how well its count fits (rims only)

        const techCandidates = pool.filter((v) => {
            const vOpts = Object.values(v.options || {}).map(norm);
            if (tab === 'rims') {
                const cSize = rimRowSize(comp, get);
                const cHoles = rimRowHoles(comp, get);
                if (!cSize || !digits(cHoles)) return false;
                const sizeFit = fitRank(cSize, variantValues(v, isSizeOption), false);
                const holeFit = fitRank(cHoles, variantValues(v, isCountOption), true);
                if (!sizeFit || !holeFit) return false;
                rimRank.set(v, holeFit);
                return true;
            }
            if (tab === 'hubs') {
                const cHoles = hubRowHoles(comp, get);
                if (!cHoles) return false;
                holesText = cHoles;
                return vOpts.some((vo) => vo.replace(/\D/g, '') === cHoles);
            }
            if (tab === 'spokes') return vOpts.some((vo) => vo === '-');
            if (tab === 'nipples') return true;
            return false;
        });

        let candidates = techCandidates;
        if (tab === 'rims' && candidates.length > 1) {        // an exact count beats a looser one; store order decides among equals, as before
            const best = Math.max(...candidates.map((v) => rimRank.get(v)));
            candidates = candidates.filter((v) => rimRank.get(v) === best);
        }
        let spacingUsed = false;
        if (tab === 'hubs' && manySpacings) {
            wantSpacing = rowSpacing(comp);
            if (wantSpacing) {
                spacingUsed = true;
                candidates = techCandidates.filter((v) => normSpacing(variantSpacing(v)) === normSpacing(wantSpacing));
            }
        }
        if (candidates.length === 0) continue;

        const label = (v) => [holesText ? holesText + 'h' : '', tab === 'hubs' ? (v ? variantSpacing(v) : wantSpacing) : ''].filter(Boolean).join(', ');

        // After the spacing, more than one variant may still fit. Colour has always been ignored (first colour wins);
        // any other difference is not for the matcher to decide.
        if (spacingUsed && candidates.length > 1 && !differOnlyInColor(candidates)) {
            proposals.push({
                rid: comp._rid || comp.id, title: compTitle, productTitle, needsLook: true,
                reason: `${candidates.length} variants fit this row`,
                candidates: candidates.map((v) => ({ id: v.id, title: v.title })),
                matchLabel: label(null),
            });
            continue;                                         // nothing is taken from the pool, nothing is linked
        }

        const match = candidates[0];
        let hasSpecMismatch = false;
        if (tab === 'rims') {
            const shopErd = (match.metafields || []).find((m) => m.key === 'rim_erd');
            const gridErd = get(comp, 'Rim Erd');
            if (shopErd && shopErd.value && gridErd) {
                const diff = Math.abs(parseFloat(shopErd.value) - parseFloat(gridErd));
                if (diff > 2) hasSpecMismatch = true;
            }
            if (hasSpecMismatch) {                            // right size and count on paper, but not the same rim: a person decides
                proposals.push({
                    rid: comp._rid || comp.id, title: compTitle, productTitle, needsLook: true,
                    reason: `ERD differs by more than 2 mm (row ${gridErd}, store ${shopErd.value})`,
                    candidates: [{ id: match.id, title: match.title }], matchLabel: '', _hasSpecMismatch: true,
                });
                continue;                                     // not linked, and the variant stays free for another row
            }
        }
        proposals.push({
            rid: comp._rid || comp.id, title: compTitle, productTitle,
            variantTitle: match.title, newVariantId: match.id, fullGid: match.full_id,
            _hasSpecMismatch: hasSpecMismatch, matchLabel: label(match),
        });
        const poolIdx = pool.indexOf(match);
        if (poolIdx !== -1) pool.splice(poolIdx, 1);
    }
    return proposals;
}

module.exports = { proposeLinksForProduct, rimRowSize, rimRowHoles, hubRowHoles, rowSpacing, variantSpacing, productSpacingCount, normSpacing };
