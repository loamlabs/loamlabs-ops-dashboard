// Run with: npm test
// Nov 28 naming rule: wheel build titles have no "LoamLabs", handles no "loamlabs-". The 16 masters made before keep the old naming until renamed: both namings must be recognised as
// existing, and rule names keep "LoamLabs " (the order engine reads the rim colour as the end of the rule name).
const test = require('node:test');
const assert = require('node:assert/strict');
const { planHubChoice } = require('../lib/signature-build/hub/plan');
const { hubChoiceNames, ruleNameFor, findExistingMaster, hubChoiceBuildKey } = require('../lib/signature-build/hub/naming');
const { buildSharedRecipe } = require('../lib/signature-build/hub/components');
const { derive } = require('../lib/signature-build/naming');
const { makeHubWorld, makeLengthsCsv, makeHubStore, makeDb } = require('./helpers/hub-fakes');

const run = async (masters) => {
    const w = makeHubWorld();
    const plan = await planHubChoice({ store: makeHubStore(w, masters ? { masters } : {}), db: makeDb(), config: w.config(), lengthsCsv: makeLengthsCsv(w) });
    return { w, plan };
};
const dup = (plan) => plan.blockers.filter((b) => b.code === 'DUPLICATE_BUILD');

test('a new hub-choice master is named without LoamLabs: title and handle (example)', async () => {
    const { plan } = await run();
    assert.equal(plan.ok, true);
    assert.equal(plan.product.title, 'Reserve 30|DH Mullet Wheelset | Custom-built MTB/Gravel Wheels');
    assert.equal(plan.product.handle, 'reserve-30-dh-mullet-wheelset');
    assert.equal(/loamlabs/i.test(plan.product.title) || /loamlabs/i.test(plan.product.handle), false);
    const n = hubChoiceNames('LoamLabs Reserve 30|DH Mullet');   // a typed "LoamLabs " prefix is still stripped
    assert.equal(n.title, 'Reserve 30|DH Mullet Wheelset | Custom-built MTB/Gravel Wheels'); assert.equal(n.handle, 'reserve-30-dh-mullet-wheelset');
    assert.equal(n.legacyHandle, 'loamlabs-reserve-30-dh-mullet-wheelset'); assert.equal(n.legacyTitle, 'LoamLabs Reserve 30|DH Mullet Wheelset | Custom-built MTB/Gravel Wheels');
});

test('what stays unchanged: vendor, product type, tag, template, and every rule name still starts with "LoamLabs "', async () => {
    const { plan } = await run();
    assert.equal(plan.product.vendor, 'LoamLabs'); assert.equal(plan.product.productType, 'LoamLabs Preconfigured Wheelset');
    assert.deepEqual(plan.product.tags, ['loamlabs-build']); assert.equal(plan.product.templateSuffix, 'loamlabs-build');
    const names = plan.rules[0].newRules.map((r) => r.name);
    assert.ok(names.length > 0 && names.every((x) => x.startsWith('LoamLabs Reserve 30|DH Mullet + ')), names[0]);
    for (const v of plan.variants) assert.ok(JSON.parse(v.metafields.find((m) => m.key === 'build_variant_recipe').value).ruleName.startsWith('LoamLabs '));
    assert.equal(ruleNameFor('LoamLabs Reserve 30|DH', 'Industry Nine Hydra2', { key: 'A', front: '15x110', rear: '12x148' }).startsWith('LoamLabs Reserve 30|DH + Industry Nine Hydra2'), true);
});

test('an existing master is found in the new naming, in the old naming, or by its title alone', async () => {
    assert.equal(dup((await run([{ handle: 'reserve-30-dh-mullet-wheelset', title: 'x' }])).plan).length, 1, 'renamed master (new handle)');
    assert.equal(dup((await run([{ handle: 'loamlabs-reserve-30-dh-mullet-wheelset', title: 'x' }])).plan).length, 1, 'master with the old handle');
    assert.equal(dup((await run([{ handle: 'something-else', title: 'Reserve 30|DH Mullet Wheelset | Custom-built MTB/Gravel Wheels' }])).plan).length, 1, 'same title, new form');
    assert.equal(dup((await run([{ handle: 'something-else', title: 'LoamLabs Reserve 30|DH Mullet Wheelset | Custom-built MTB/Gravel Wheels' }])).plan).length, 1, 'same title, old form');
    assert.equal(dup((await run([{ handle: 'reserve-30-dh-wheelset', title: 'Reserve 30|DH 29" Wheelset | Custom-built MTB/Gravel Wheels' }])).plan).length, 0, 'a different master is no duplicate');
});

test('an existing master is found by its build recipe whatever its name (same rims, spokes, nipples, sizes, style)', async () => {
    const w = makeHubWorld();
    const shared = buildSharedRecipe(w.config());
    const odd = { handle: 'my-own-name', title: 'Totally different title', recipeRaw: JSON.stringify(shared) };
    const { plan } = await run([odd]);
    const d = dup(plan);
    assert.equal(d.length, 1); assert.match(d[0].message, /Totally different title/); assert.match(d[0].message, /same rims, spokes, nipples, sizes and style/);
    // other rims: not a duplicate
    const other = JSON.parse(JSON.stringify(shared)); other.parts.frontRim = '123456789';
    assert.equal(dup((await run([{ handle: 'a', title: 'a', recipeRaw: JSON.stringify(other) }])).plan).length, 0);
    // a SINGLE-build master (it names a hub) on the same rims is no hub-choice duplicate
    const single = JSON.parse(JSON.stringify(shared)); single.parts.frontHub = '999'; single.parts.rearHub = '998';
    assert.equal(dup((await run([{ handle: 'b', title: 'b', recipeRaw: JSON.stringify(single) }])).plan).length, 0);
    // unreadable recipe: ignored
    assert.equal(dup((await run([{ handle: 'c', title: 'c', recipeRaw: 'not json' }])).plan).length, 0);
});

test('findExistingMaster and hubChoiceBuildKey on their own', () => {
    const names = hubChoiceNames('Reserve 30|DH');
    const shared = { ridingStyle: 'mtb', specs: { frontWheelSize: '29"', rearWheelSize: '29"' }, parts: { frontRim: '1', rearRim: '2', frontSpokes: '3', rearSpokes: '3', frontNipples: '4', rearNipples: '4' } };
    assert.equal(findExistingMaster([], names, shared), null); assert.equal(findExistingMaster(undefined, names, shared), null);
    assert.equal(findExistingMaster([{ handle: 'LoamLabs-Reserve-30-DH-Wheelset', title: '' }], names, shared).why, 'same handle');
    assert.equal(hubChoiceBuildKey({ parts: { frontHub: '1', frontRim: '1', rearRim: '2' } }), null);
    assert.equal(hubChoiceBuildKey(null), null);
    assert.equal(hubChoiceBuildKey(shared), hubChoiceBuildKey(JSON.parse(JSON.stringify(shared))));
});

test('the older single-build tool: new names without LoamLabs, rule name unchanged, the legacy handle kept to recognise old masters', () => {
    const d = derive('LoamLabs Reserve 30|HD + Onyx Vesper');
    assert.equal(d.title, 'Reserve 30|HD + Onyx Vesper Wheelset | Custom-built MTB/Gravel Wheels');
    assert.equal(d.handle, 'reserve-30-hd-onyx-vesper-wheelset'); assert.equal(d.legacyHandle, 'loamlabs-reserve-30-hd-onyx-vesper-wheelset');
    assert.equal(d.ruleName, 'LoamLabs Reserve 30|HD + Onyx Vesper');
});
