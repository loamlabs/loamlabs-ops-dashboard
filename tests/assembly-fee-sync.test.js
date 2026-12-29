// The dashboard's assembly fee table against a fixed copy of the theme's four new hub lines (theme branch assembly-fees, ASSEMBLY-FEES, Dec 29).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ASSEMBLY } = require('../lib/signature-build/hub/constants');
const { assemblyPerWheel, variantPrice } = require('../lib/signature-build/hub/pricing');

// Fixed copy of the theme lines (keys lower-case store vendor strings, value = fee per wheel).
const THEME_NEW = { 'e*thirteen': 70, 'phil wood': 70, project321: 70, 'wolf tooth components': 70 };
// Fees that must NOT change (ERASE $80, Industry Nine $40, We Are One rim $40).
const THEME_UNCHANGED_HUB = { 'erase components': 80, 'industry nine': 40 };

test('the four vendors are in the hub table at $70 with the theme keys', () => {
    for (const [k, v] of Object.entries(THEME_NEW)) assert.equal(ASSEMBLY.hub[k], v, k);
});
test('ERASE, Industry Nine and the We Are One rim did not change', () => {
    for (const [k, v] of Object.entries(THEME_UNCHANGED_HUB)) assert.equal(ASSEMBLY.hub[k], v, k);
    assert.equal(ASSEMBLY.rim['we are one'], 40);
});
test('lookup is case-insensitive; RESERVE EXCEPTION: Reserve + Project321 / e*thirteen keeps $50, every other rim goes to $70', () => {
    assert.equal(assemblyPerWheel('e*thirteen', 'DT Swiss').fee, 70);     // was the $60 default
    assert.equal(assemblyPerWheel('Project321', 'DT Swiss').fee, 70);
    assert.equal(assemblyPerWheel('Project321', 'Reserve').fee, 50);      // exception: Reserve masters do not change
    assert.equal(assemblyPerWheel('e*thirteen', 'RESERVE').fee, 50);
    assert.equal(assemblyPerWheel('Project321', 'We Are One').fee, 70);
    assert.equal(assemblyPerWheel('PHIL WOOD', 'dt swiss').fee, 70);
    assert.equal(assemblyPerWheel('Phil Wood', 'Reserve').fee, 70);       // Phil Wood and Wolf Tooth: $70 with every rim
    assert.equal(assemblyPerWheel('Wolf Tooth Components', 'Reserve').fee, 70);
    assert.equal(assemblyPerWheel('Industry Nine', 'Reserve').fee, 50);   // unchanged
    assert.equal(assemblyPerWheel('Onyx Racing', 'DT Swiss').fee, 80);    // unchanged
    assert.equal(assemblyPerWheel('Unknown', 'DT Swiss').fee, 60);        // default unchanged
});
test('a NOBL rim ($80) still beats a $70 hub', () => assert.equal(assemblyPerWheel('Project321', 'NOBL').fee, 80));
test('the variant price moves by exactly the discounted fee difference, two wheels', () => {
    const base = { frontRim: 300, rearRim: 300, frontHub: 200, rearHub: 300, spokes: 100, nipples: 20, rimVendor: 'DT Swiss' };
    const oldT = { ...ASSEMBLY, hub: Object.fromEntries(Object.entries(ASSEMBLY.hub).filter(([k]) => !(k in THEME_NEW))) };
    const o = variantPrice({ ...base, hubVendor: 'Project321', table: oldT });
    const n = variantPrice({ ...base, hubVendor: 'Project321', table: ASSEMBLY });
    assert.equal(Math.round((n.builderPrice - o.builderPrice) * 100) / 100, 18);   // 2 x (63.00 - 54.00)
    for (const hub of ['Project321', 'e*thirteen']) {                              // Reserve masters: no change at all
        const r = { ...base, hubVendor: hub, rimVendor: 'Reserve' };
        assert.equal(variantPrice({ ...r, table: ASSEMBLY }).builderPrice, variantPrice({ ...r, table: oldT }).builderPrice);
    }
});
