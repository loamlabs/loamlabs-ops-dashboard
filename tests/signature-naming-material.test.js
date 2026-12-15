// New Signature sets name the rim's material (Carbon / Alloy), taken from the rim product's tag. The web address and the rule name stay as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../lib/signature-build/naming');
const H = require('../lib/signature-build/hub/naming');
const { makeWorld, makeStore, makeDb, I } = require('./helpers/signature-fakes');
const { makeHubWorld, makeLengthsCsv, makeHubStore } = require('./helpers/hub-fakes');
const { planBuild } = require('../lib/signature-build/plan');
const { planHubChoice } = require('../lib/signature-build/hub/plan');

const CARBON = ['component:rim', 'carbonrim', 'frontrim', 'rearrim'], ALLOY = ['component:rim', 'aluminumrim', 'frontrim', 'rearrim'];
const codes = (list) => list.map((x) => x.code);

test('the material comes from the tag, never from a guess: carbonrim, aluminumrim, or nothing', () => {
  assert.equal(N.materialOf(CARBON), 'Carbon');
  assert.equal(N.materialOf(['AluminumRim']), 'Alloy');
  assert.equal(N.materialOf(['component:rim']), '');
  assert.equal(N.materialOf(['carbonrim', 'aluminumrim']), '', 'both tags: not a guess');
  assert.equal(N.materialOf(undefined), '');
  assert.equal(N.pairMaterial(CARBON, CARBON).material, 'Carbon');
  assert.match(N.pairMaterial(CARBON, ALLOY).why, /front rim is Carbon and the rear rim is Alloy/);
  assert.match(N.pairMaterial([], []).why, /neither the carbonrim nor the aluminumrim tag/);
});

test('the word goes right after the model, before Mullet / MX, "AL" gives way to "Alloy", and it comes out again for the address', () => {
  assert.equal(N.withMaterial('Reserve 30|DH Mullet', 'Carbon'), 'Reserve 30|DH Carbon Mullet');
  assert.equal(N.withMaterial('DT Swiss FR 571 Mullet', 'Alloy'), 'DT Swiss FR 571 Alloy Mullet');
  assert.equal(N.withMaterial('Reserve 30|HD MX', 'Carbon'), 'Reserve 30|HD Carbon MX');
  assert.equal(N.withMaterial('Reserve 30|HD AL', 'Alloy'), 'Reserve 30|HD Alloy');
  assert.equal(N.withMaterial('Reserve 30|DH', ''), 'Reserve 30|DH');
  assert.equal(N.withMaterial('Reserve 30|DH Carbon', 'Carbon'), 'Reserve 30|DH Carbon', 'never twice');
  assert.equal(N.stripMaterial('Reserve 30|HD Carbon MX + Chris King Boost'), 'Reserve 30|HD MX + Chris King Boost');
  assert.equal(N.stripMaterial('Reserve 30|XC SL + Hope Carbon Hub'), 'Reserve 30|XC SL + Hope Carbon Hub', 'only the rim part is looked at');
});

// real rim and hub product titles and tags (read from the store on Dec 15 2026), before and after
const classic = (front, rear, hub, tags = [CARBON, CARBON]) => {
  const p = N.proposeName({ frontRimTitle: front, rearRimTitle: rear, frontHubTitle: hub, spokeTitle: 'Sapim Race Spokes - J-Bend', frontRimTags: tags[0], rearRimTags: tags[1] });
  return { p, d: N.derive(p.name, { base: p.base }) };
};
const SUFFIX = ' Wheelset | Custom-built MTB/Gravel Wheels';

test('examples: Carbon and Alloy sets, hand-picked: the title has the word, the address and the rule name do not change', () => {
  let { p, d } = classic('Reserve 30|HD Carbon Rim', 'Reserve 30|HD Carbon Rim', 'Chris King Boost Front Hub - Centerlock');
  assert.equal(d.title, 'Reserve 30|HD Carbon + Chris King Boost' + SUFFIX);
  assert.equal(d.handle, 'reserve-30-hd-chris-king-boost-wheelset');
  assert.equal(d.ruleName, 'LoamLabs Reserve 30|HD + Chris King Boost');
  assert.equal(d.seoTitle, 'Reserve 30|HD Carbon + Chris King Boost Wheelset | LoamLabs');
  assert.ok(d.seoTitle.length <= 59);
  ({ p, d } = classic('Reserve 30|HD AL Alloy Rim', 'Reserve 30|HD AL Alloy Rim', 'Industry Nine Hydra2 Front Hub - 6-Bolt', [ALLOY, ALLOY]));
  assert.equal(d.title, 'Reserve 30|HD Alloy + Industry Nine Hydra2' + SUFFIX, '"Alloy", not "AL"');
  assert.equal(d.handle, 'reserve-30-hd-al-industry-nine-hydra2-wheelset', 'the old address keeps the AL that tells it from the Carbon set');
  assert.equal(d.ruleName, 'LoamLabs Reserve 30|HD AL + Industry Nine Hydra2');
  assert.ok(d.seoTitle.includes('Alloy') && d.seoTitle.length <= 59, d.seoTitle);
  ({ d } = classic('Reserve 30|SL AL Alloy Rim', 'Reserve 30|SL AL Alloy Rim', 'Chris King R45D Front Hub - Centerlock', [ALLOY, ALLOY]));
  assert.equal(d.title, 'Reserve 30|SL Alloy + Chris King R45D' + SUFFIX);
});

test('examples: a 700c road pair of two rim products, and an XC set', () => {
  const { p, d } = classic('Reserve 42 SL 700c Turbulent Aero Carbon Rim', 'Reserve 49 SL 700c Turbulent Aero Carbon Rim', 'Chris King R45D Front Hub - Centerlock');
  assert.equal(d.title, 'Reserve 42 SL 700c Turbulent Aero / Reserve 49 SL 700c Turbulent Aero Carbon + Chris King R45D' + SUFFIX);
  assert.equal(d.handle, 'reserve-42-sl-700c-turbulent-aero-reserve-49-sl-700c-turbulent-aero-chris-king-r45d-wheelset');
  assert.equal(p.warnings.length, 1, 'the old "check the wording" line stays');
  assert.equal(classic('Reserve 30|XC SL Carbon Rim', 'Reserve 30|XC SL Carbon Rim', 'DT Swiss 350 Classic Flange Front Hub - 6-Bolt 2021+').d.title, 'Reserve 30|XC SL Carbon + DT Swiss 350 Classic Flange' + SUFFIX);
});

test('examples: choose-your-hub sets, Mullet first', () => {
  const mk = (catalogue, tags) => { const m = N.pairMaterial(tags, tags).material; return { shown: N.withMaterial(catalogue, m), n: H.hubChoiceNames(N.withMaterial(catalogue, m), { base: catalogue }) }; };
  let r = mk('Reserve 30|DH Mullet', CARBON);
  assert.equal(r.n.title, 'Reserve 30|DH Carbon Mullet' + SUFFIX);
  assert.equal(r.n.handle, 'reserve-30-dh-mullet-wheelset');
  assert.equal(r.n.seoTitle, 'Reserve 30|DH Carbon Mullet 6-Bolt Wheelset | LoamLabs');
  r = mk('DT Swiss FR 571 Mullet', ALLOY);
  assert.equal(r.n.title, 'DT Swiss FR 571 Alloy Mullet' + SUFFIX);
  assert.equal(r.n.handle, 'dt-swiss-fr-571-mullet-wheelset');
  r = mk('Reserve 30|DH', CARBON);
  assert.equal(r.n.title, 'Reserve 30|DH Carbon' + SUFFIX);
  assert.equal(r.n.seoTitle.length <= 59 && r.n.seoTitle.includes('Carbon'), true, r.n.seoTitle);
  // a name with no material word is made exactly as before
  assert.equal(H.hubChoiceNames('Reserve 30|DH Mullet').seoTitle, 'Reserve 30|DH Mullet 6-Bolt Wheelset, Choose Hub | LoamLabs');
});

test('the SEO title keeps the material word and shortens the rest to fit 47 to 59 characters when it can', () => {
  for (const name of ['Reserve 30|HD Alloy + Industry Nine Hydra2', 'Reserve 30|SL Alloy + Chris King R45D', 'Reserve 30|HD Carbon + Chris King Boost']) {
    const s = N.seoTitleFor(name);
    assert.equal(s.inRange, true, name); assert.ok(s.title.includes(name.split(' + ')[0].split(' ').pop()) && s.title.length >= 47 && s.title.length <= 59, s.title);
  }
});

const tagRim = (world, tags, title) => {
  world.P[100].tags = tags; if (title) world.P[100].title = title;
  world.P[100].variants.forEach((v) => { world.V[v.id].productTags = tags; if (title) world.V[v.id].productTitle = title; });
};
const planOf = (world, storeOpts, overrides = {}) => planBuild({ store: makeStore(world, storeOpts), db: makeDb(), recipe: world.recipe(), overrides });

test('plan (hand-picked): the preview, the product, the address and the rule use the name as described', async () => {
  const w = makeWorld(); tagRim(w, CARBON);
  const plan = await planOf(w);
  assert.equal(plan.name, 'Reserve 30|HD Carbon + Onyx Vesper');
  assert.equal(plan.product.title, 'Reserve 30|HD Carbon + Onyx Vesper' + SUFFIX);
  assert.equal(plan.product.handle, 'reserve-30-hd-onyx-vesper-wheelset');
  assert.equal(plan.product.seo.title, 'Reserve 30|HD Carbon + Onyx Vesper Wheelset | LoamLabs');
  assert.equal(plan.rules[0].newRule.name, 'LoamLabs Reserve 30|HD + Onyx Vesper');
  assert.ok(!codes(plan.warnings).includes('MATERIAL_UNKNOWN'));
  // the page sends the proposed name back with every preview: nothing changes
  const again = await planOf(w, {}, { name: plan.name });
  assert.equal(again.product.handle, plan.product.handle); assert.equal(again.rules[0].newRule.name, plan.rules[0].newRule.name);
  // a name Jerry changed is his; the address is made from it without the material word
  const edited = await planOf(w, {}, { name: 'Reserve 30|HD Carbon + Onyx Vesper Trail' });
  assert.equal(edited.product.title, 'Reserve 30|HD Carbon + Onyx Vesper Trail' + SUFFIX);
  assert.equal(edited.product.handle, 'reserve-30-hd-onyx-vesper-trail-wheelset');
  // an Alloy rim whose product says "AL": the title says Alloy, the address keeps "al"
  const a = makeWorld(); tagRim(a, ALLOY, 'Reserve 30|HD AL Alloy Rim');
  const ap = await planOf(a);
  assert.equal(ap.name, 'Reserve 30|HD Alloy + Onyx Vesper'); assert.equal(ap.product.handle, 'reserve-30-hd-al-onyx-vesper-wheelset'); assert.equal(ap.rules[0].newRule.name, 'LoamLabs Reserve 30|HD AL + Onyx Vesper');
});

test('plan (hand-picked): a rim with no material tag gets no guessed word and a clear warning', async () => {
  const w = makeWorld(); tagRim(w, ['component:rim']);
  const plan = await planOf(w);
  assert.equal(plan.name, 'Reserve 30|HD Carbon + Onyx Vesper'.replace(' Carbon', ''), 'the name is as it was before');
  const m = plan.warnings.find((x) => x.code === 'MATERIAL_UNKNOWN');
  assert.ok(m && /^Material unknown for this rim: set it before publishing/.test(m.message), JSON.stringify(plan.warnings));
  assert.deepEqual(plan.blockers, [], 'a warning, not a blocker');
  // Jerry types the word himself: the warning goes
  assert.ok(!codes((await planOf(w, {}, { name: 'Reserve 30|HD Carbon + Onyx Vesper' })).warnings).includes('MATERIAL_UNKNOWN'));
  // two tags that disagree are not a guess either
  const both = makeWorld(); tagRim(both, ['component:rim', 'carbonrim', 'aluminumrim']);
  assert.ok(codes((await planOf(both)).warnings).includes('MATERIAL_UNKNOWN'));
});

test('plan (hand-picked): a duplicate is found as before, by its address, its rule name and its parts, whether or not the rim is tagged', async () => {
  for (const tags of [CARBON, ['component:rim']]) {
    const w = makeWorld(); tagRim(w, tags);
    for (const handle of ['reserve-30-hd-onyx-vesper-wheelset', 'loamlabs-reserve-30-hd-onyx-vesper-wheelset']) {
      const p = await planOf(w, { masters: [{ productGid: 'g', handle, title: 'Reserve 30|HD Carbon + Onyx Vesper' + SUFFIX, recipeRaw: '{}' }] });
      assert.ok(codes(p.blockers).includes('DUPLICATE_BUILD'), handle);
    }
    const byParts = await planOf(w, { masters: [{ productGid: 'g', handle: 'other', title: 'Other', recipeRaw: JSON.stringify({ parts: w.recipe().parts }) }] });
    assert.ok(codes(byParts.blockers).includes('DUPLICATE_BUILD'));
    const w2 = makeWorld({ rimRules: JSON.stringify([{ name: 'LoamLabs Reserve 30|HD + Onyx Vesper' }]) }); tagRim(w2, tags);
    assert.ok(codes((await planOf(w2)).blockers).includes('RULE_NAME_EXISTS'), 'the rule name has no material word');
  }
});

test('plan (choose your hub): the title has the word, the address, rule names and duplicate check do not change', async () => {
  const w = makeHubWorld(); w.P[100].tags = CARBON;
  const mk = (world, opts, overrides) => planHubChoice({ store: makeHubStore(world, opts), db: makeDb(), config: world.config(), lengthsCsv: makeLengthsCsv(world), overrides });
  const plan = await mk(w);
  assert.equal(plan.name, 'Reserve 30|DH Carbon Mullet');
  assert.equal(plan.product.title, 'Reserve 30|DH Carbon Mullet' + SUFFIX);
  assert.equal(plan.product.handle, 'reserve-30-dh-mullet-wheelset');
  assert.equal(plan.product.seo.title, 'Reserve 30|DH Carbon Mullet 6-Bolt Wheelset | LoamLabs');
  assert.ok(plan.rules[0].newRules.every((r) => r.name.startsWith('LoamLabs Reserve 30|DH Mullet + ')));
  assert.ok(!codes(plan.warnings).includes('MATERIAL_UNKNOWN'));
  assert.equal((await mk(w, {}, { name: plan.name })).product.handle, 'reserve-30-dh-mullet-wheelset');
  // masters found by handle (old or new) or by title (renamed or not)
  for (const m of [{ handle: 'reserve-30-dh-mullet-wheelset', title: 'x' }, { handle: 'loamlabs-reserve-30-dh-mullet-wheelset', title: 'x' }, { handle: 'y', title: 'Reserve 30|DH Carbon Mullet' + SUFFIX }, { handle: 'y', title: 'Reserve 30|DH Mullet' + SUFFIX }]) {
    assert.ok(codes((await mk(w, { masters: [m] })).blockers).includes('DUPLICATE_BUILD'), JSON.stringify(m));
  }
  // untagged rim: as before, plus the warning
  const u = makeHubWorld(); const up = await mk(u);
  assert.equal(up.name, 'Reserve 30|DH Mullet');
  assert.match(up.warnings.find((x) => x.code === 'MATERIAL_UNKNOWN').message, /^Material unknown for this rim: set it before publishing/);
});

test('planning renames nothing: no write reaches the store', async () => {
  const w = makeWorld(); tagRim(w, CARBON);
  const store = makeStore(w);
  await planBuild({ store, db: makeDb(), recipe: w.recipe(), overrides: {} });
  assert.deepEqual(store.writes, []);
  const h = makeHubWorld(); h.P[100].tags = CARBON; const hs = makeHubStore(h);
  await planHubChoice({ store: hs, db: makeDb(), config: h.config(), lengthsCsv: makeLengthsCsv(h) });
  assert.deepEqual(hs.writes, []);
});
