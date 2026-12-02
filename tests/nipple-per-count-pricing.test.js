// Run with: npm test   (no network)
// NIPPLE-PER-COUNT: the dashboard's hub-choice and Signature prices read the nipple variant's unit price. A flat per-wheel variant ($19.99 / $25.99) prices exactly as before; a per-nipple
// variant (unit price below $2.00: $0.63 Brass, $0.82 Aluminum) is priced at the wheel's hole count, discounted per unit like the spokes. Both models work NOW, so the code is safe before the switch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { variantPrice, discountedUnit, perSpokeWheel, isPerNipplePrice, NIPPLE_PER_COUNT_MAX_UNIT } = require('../lib/signature-build/hub/pricing');
const { planHubChoice } = require('../lib/signature-build/hub/plan');
const { planBuild } = require('../lib/signature-build/plan');
const { driftReport, snapshotMaster } = require('../lib/signature-build/drift');
const { makeHubWorld, makeLengthsCsv, makeHubStore, makeDb } = require('./helpers/hub-fakes');
const sig = require('./helpers/signature-fakes');

const round2 = (n) => Math.round(n * 100) / 100;
const base = { frontRim: 649, rearRim: 649, frontHub: 240, rearHub: 510, spokes: 54.99, hubVendor: 'Industry Nine', rimVendor: 'Reserve', override: null };

test('unit price test: below $2.00 is per nipple (the same test the order engine uses); the flat prices are not', () => {
    assert.equal(NIPPLE_PER_COUNT_MAX_UNIT, 2);
    for (const p of [0.63, 0.82, 1.99]) assert.equal(isPerNipplePrice(p), true, String(p));
    for (const p of [19.99, 25.99, 2, 0, -1, null, undefined, NaN]) assert.equal(isPerNipplePrice(p), false, String(p));
});

test('FLAT model (today): variantPrice is byte-identical to the old formula, with or without the new field absent', () => {
    const p = { ...base, nipples: 19.99 };
    const old = round2(2 * discountedUnit(649) + discountedUnit(240) + discountedUnit(510) + 2 * discountedUnit(54.99) + 2 * discountedUnit(19.99) + 2 * discountedUnit(50));
    assert.equal(old, 2068.2);
    const r = variantPrice(p);
    assert.equal(r.builderPrice, old); assert.equal(r.perNipple, undefined);
    assert.equal(r.listTotal, round2(649 + 649 + 240 + 510 + 2 * 54.99 + 2 * 19.99 + 2 * 50));
    assert.equal(variantPrice({ ...p, nipples: 25.99 }).builderPrice, round2(old - 2 * 18 + 2 * discountedUnit(25.99)));
    // a zero or missing per-nipple price falls back to the flat per-wheel price
    assert.equal(variantPrice({ ...p, perNipple: { price: 0, frontCount: 32, rearCount: 32 } }).builderPrice, old);
});

test('PER-NIPPLE model: nipples = price x each wheel\'s count, discounted per unit (floor of 10% per nipple): Brass $0.63 -> $0.57, Aluminum $0.82 -> $0.74', () => {
    assert.equal(discountedUnit(0.63), 0.57); assert.equal(discountedUnit(0.82), 0.74);
    assert.deepEqual(perSpokeWheel(0.63, 32), { list: 20.16, discounted: 18.24 });
    const flat = variantPrice({ ...base, nipples: 19.99 });
    const brass = variantPrice({ ...base, nipples: 0.63, perNipple: { price: 0.63, frontCount: 32, rearCount: 32 } });
    // the plan's number for a 32h/32h Brass master: +$0.48 (2 wheels x +$0.24); list +$0.34 x 2
    assert.equal(round2(brass.builderPrice - flat.builderPrice), 0.48);
    assert.equal(brass.builderPrice, 2068.68);
    assert.deepEqual(brass.perNipple.front, { list: 20.16, discounted: 18.24 });
    assert.equal(brass.listTotal, round2(649 + 649 + 240 + 510 + 2 * 54.99 + 2 * 20.16 + 2 * 50));
    // 24h: Brass 24 x $0.57 = 13.68 against 18.00 flat
    const b24 = variantPrice({ ...base, nipples: 0.63, perNipple: { price: 0.63, frontCount: 24, rearCount: 24 } });
    assert.equal(round2(flat.builderPrice - b24.builderPrice), round2(2 * (18 - 13.68)));
    // different front and rear counts, Aluminum
    const al = variantPrice({ ...base, nipples: 0.82, perNipple: { price: 0.82, frontCount: 28, rearCount: 32 } });
    assert.equal(round2(al.perNipple.front.discounted + al.perNipple.rear.discounted), round2((28 + 32) * 0.74));
    // the override still wins and the builder number is still reported
    const ov = variantPrice({ ...base, nipples: 0.63, perNipple: { price: 0.63, frontCount: 32, rearCount: 32 }, override: 2000 });
    assert.equal(ov.price, 2000); assert.equal(ov.builderPrice, 2068.68);
});

test('PER-SPOKE and PER-NIPPLE together (the state after both releases): spokes and nipples each price x count, discounted per unit', () => {
    const p = { ...base, spokes: 0, nipples: 0.63, perSpoke: { price: 1.72, frontCount: 32, rearCount: 32 }, perNipple: { price: 0.63, frontCount: 32, rearCount: 32 } };
    const r = variantPrice(p);
    const expect = round2(2 * discountedUnit(649) + discountedUnit(240) + discountedUnit(510) + 2 * round2(32 * 1.55) + 2 * round2(32 * 0.57) + 2 * discountedUnit(50));
    assert.equal(r.builderPrice, expect);
});

/* ------------------------------------------------------------------ hub-choice plan */
const hubPlan = async (mutate) => {
    const w = makeHubWorld();
    if (mutate) mutate(w);
    return planHubChoice({ store: makeHubStore(w, {}), db: makeDb(), config: w.config(), lengthsCsv: makeLengthsCsv(w) });
};
const asPerNipple = (w) => { w.nip.price = 0.63; w.nip.cost = 0.21; };

test('hub-choice plan: the flat nipple variant prices exactly as before (2068.20, no nipple note); the per-nipple variant prices at the wheel count and says so', async () => {
    const old = await hubPlan();
    assert.equal(old.ok, true); assert.equal(Number(old.variants[0].price), 2068.2);
    assert.equal(old.notes.some((n) => /priced per nipple/.test(n)), false);
    const per = await hubPlan(asPerNipple);
    assert.equal(per.ok, true, JSON.stringify(per.blockers));
    assert.equal(Number(per.variants[0].price), 2068.68);
    assert.ok(per.notes.some((n) => /priced per nipple \(\$0\.63 each\).*32 nipples/.test(n)), JSON.stringify(per.notes));
    assert.equal(Number(per.matrix[0].price), 2068.68);
});

test('hub-choice plan: per-spoke AND per-nipple variants together', async () => {
    const both = await hubPlan((w) => { asPerNipple(w); w.builder.title = 'Black / Each'; w.builder.price = 1.72; w.builder.cost = 0.6; w.builder.selectedOptions = [{ name: 'Color', value: 'Black' }, { name: 'Length', value: 'Each' }]; });
    assert.equal(both.ok, true, JSON.stringify(both.blockers));
    assert.equal(Number(both.variants[0].price), 2068.88);   // 2068.4 (per-spoke) + 0.48 (per-nipple)
});

/* ------------------------------------------------------------------ single Signature master plan */
test('Signature plan: a per-nipple variant counts price x the rim hole count in the parts sum and cost; the flat variant is unchanged', async () => {
    const make = (per) => {
        const world = sig.makeWorld();
        const recipe = world.recipe();
        delete recipe.spokeLengths;
        if (per) { const nv = world.P[500].variants[0]; nv.price = 0.63; nv.cost = 0.21; }
        return { store: sig.makeStore(world, {}), db: sig.makeDb(), recipe };
    };
    const old = make(false), per = make(true);
    const oldPlan = await planBuild({ store: old.store, db: old.db, recipe: old.recipe, overrides: {} });
    const perPlan = await planBuild({ store: per.store, db: per.db, recipe: per.recipe, overrides: {} });
    assert.deepEqual(oldPlan.blockers, []); assert.deepEqual(perPlan.blockers, []);
    const line = (plan, role) => plan.parts.find((l) => l.role === role);
    assert.equal(line(oldPlan, 'frontNipples').price, 19.99);
    assert.equal(line(oldPlan, 'frontNipples').label.includes(' x '), false);
    assert.equal(line(perPlan, 'frontNipples').price, round2(0.63 * 28));        // the world's rims are 28h
    assert.equal(line(perPlan, 'rearNipples').price, round2(0.63 * 28));
    assert.equal(line(perPlan, 'frontNipples').cost, round2(0.21 * 28));
    assert.ok(line(perPlan, 'frontNipples').label.endsWith(' x 28'));
    assert.equal(perPlan.partsSum, round2(oldPlan.partsSum - 2 * 19.99 + 2 * round2(0.63 * 28)));
});

/* ------------------------------------------------------------------ drift report across the switch */
const comps = JSON.stringify({ v: 1, components: [{ role: 'front_rim', variants: ['1'] }, { role: 'rear_rim', variants: ['1'] }, { role: 'front_hub', variants: ['10'] }, { role: 'rear_hub', variants: ['20'] }, { role: 'nipples', variants: ['40'] }] });
const P = (price, title) => ({ found: true, quantity: 0, policy: 'CONTINUE', price, label: `${title} (Black)` });
const states = (nip) => new Map(Object.entries({ 1: P(649, 'Reserve Rim'), 10: P(240, 'Front Hub'), 20: P(510, 'Rear Hub'), 40: P(nip, 'Sapim Brass Nipples') }));
const master = (i) => ({ variantId: String(100 + i), productId: 'P1', productTitle: 'Hub choice', title: `Hub choice ${i}`, quantity: 0, policy: 'CONTINUE', tracked: true, price: 2000 + i, componentsRaw: comps, guardOff: false });

test('drift: the nipple price moving from per wheel to per nipple is ONE line "now priced per nipple, new price by hand"; no absurd 90% x 2 estimate; an ordinary nipple price move still reports as before', () => {
    const ms = [master(0), master(1), master(2)];
    const basis = new Map(ms.map((m) => [m.variantId, snapshotMaster(m, states(19.99))]));
    const sw = driftReport(ms, states(0.63), basis);
    assert.equal(sw.lines.length, 1);
    assert.match(sw.lines[0], /Sapim Brass Nipples is now priced per nipple \(\$19\.99 to \$0\.63\): 3 builds need a new price written by hand/);
    assert.equal(sw.rows.length, 0);
    assert.notEqual(sw.signature, driftReport(ms, states(19.99), basis).signature);
    // an ordinary move on the flat model is reported as it always was (two wheels, 90%)
    const flat = driftReport(ms, states(21.99), basis);
    assert.match(flat.lines[0], /Sapim Brass Nipples \(Black\) rose|Sapim Brass Nipples rose from \$19\.99 to \$21\.99: 3 builds should move about \$\+3\.60 each \(90% of the change, two wheels\)/);
    // after Accept (basis taken at the per-nipple price) a per-nipple price move is a normal move
    const basis2 = new Map(ms.map((m) => [m.variantId, snapshotMaster(m, states(0.63))]));
    assert.equal(driftReport(ms, states(0.63), basis2).lines.length, 0);
});
