// Run with: npm test
// HOPE-DRAFT-REPOINT (Dec 4): the hub-choice data names the ACTIVE Hope masters, never the 3 old DRAFT products (or their variants), so the drafts can be deleted.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { configsFromCatalogue } = require('../lib/signature-build/hub/catalogue');

const D = path.join(__dirname, '..', 'data', 'hub-choice');
const DRAFT_PRODUCTS = ['9716618035507', '9716636909875', '9716637303091'];
const FRONT = '9716618166579', REAR = '9716636614963';
const cat = JSON.parse(fs.readFileSync(path.join(D, 'hub_choice_catalogue.json'), 'utf8'));

test('no hub-choice file names a Hope draft product or one of its 32h draft variants', () => {
  const draftVariants = ['51798709993779', '51798710124851', '51798710223155', '51798710354227', '51798710485299', '51798710583603', '51798715138355', '51798715171123', '51798715203891', '51798715236659', '51798715269427', '51798715302195', '51798715728179', '51798715760947', '51798715793715', '51798715826483', '51798715859251', '51798715892019'];
  for (const f of fs.readdirSync(D)) {
    const t = fs.readFileSync(path.join(D, f), 'utf8');
    for (const id of [...DRAFT_PRODUCTS, ...draftVariants]) assert.ok(!t.includes(id), `${f} still names ${id}`);
  }
});

test('Hope spacings A, B, C use the two active masters; the 32h rows sit on the master keys with their hub spacing', () => {
  const s = cat.hubs.hope.spacings;
  assert.deepEqual([s.A.frontProduct, s.A.rearProduct, s.B.frontProduct, s.B.rearProduct, s.C.frontProduct, s.C.rearProduct], [FRONT, REAR, FRONT, REAR, FRONT, REAR]);
  assert.deepEqual([s.A.defaultVariant, s.B.defaultVariant, s.C.defaultVariant], [{ front: '68000235716915', rear: '68000237322547' }, { front: '68000235716915', rear: '68000237715763' }, { front: '51798711206195', rear: '68000237715763' }]);
  for (const id of DRAFT_PRODUCTS) assert.equal(cat.hubProducts[id], undefined);
  assert.deepEqual(cat.hubProducts[REAR].variants.map((v) => v[2]), [...Array(6).fill('12x148mm (Boost)'), ...Array(6).fill('12x157mm (SuperBoost)')]);
  assert.equal(cat.hubProducts[FRONT].variants.filter((v) => v[2] === '15x110mm').length, 6);
});

test('the four setup files are still exactly what the tool generates from the catalogue', () => {
  const { configs, problems } = configsFromCatalogue(cat);
  assert.deepEqual(problems, []);
  const FILE = { 'Reserve 30|DH Mullet': 'setup_reserve-30-dh-mullet.json', 'Reserve 30|DH': 'setup_reserve-30-dh.json', 'DT Swiss FR 571 Mullet': 'setup_dt-swiss-fr-571-mullet.json', 'DT Swiss FR 571': 'setup_dt-swiss-fr-571.json' };
  for (const c of configs) {
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(D, FILE[c.name]), 'utf8')), c, c.name);
    const hope = c.hubs.find((h) => h.model === 'Hope Pro 5');
    assert.deepEqual(hope.frontProducts, { '15x110': FRONT, '20x110': FRONT }); assert.deepEqual(hope.rearProducts, { '12x148': REAR, '12x157': REAR });
  }
});
