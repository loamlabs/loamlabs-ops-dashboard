// Made-up System sheets (fake order number, no customer data) for the I9 build guide. The guide texts are the real output of Backend 1's _lib/system-build-guide.js
// (spoke-automation main bcb6e91) for a Hydra2 32h front and rear and a Solix 24h rear.
const { systemSheet, twoWheelList } = require('./order-list-fixtures');

const HEADING = "I9 BUILD GUIDE (from I9's service sheet and lacing guide; internal)";
const FRONT = { title: 'FRONT  Hydra2 32h', side: 'rotor', lines: [
  'Tension: set the ROTOR side: 108-132 kgf (target average 120). Standard spoke: DT 3.39-3.56, Park 32-33.',
  "Drive side follows from dish. Do not exceed the rim maker's maximum.",
  'True: lateral ±0.25 mm, radial ±0.25 mm, dish ±0.25 mm.',
  'Lacing (32h): boiled linseed oil on the spokes. Check rim drilling orientation. I9 logo on the hub toward the valve hole.',
  'Start with the rotor side (the 292 mm spokes). Inboard / outboard pattern on both sides.'] };
const REAR = { title: 'REAR  Hydra2 32h', side: 'drive', lines: [
  'Tension: set the DRIVE side: 108-132 kgf (target average 120). Standard spoke: DT 3.39-3.56, Park 32-33.',
  "Rotor side follows from dish. Do not exceed the rim maker's maximum.",
  'The rotor side is DH Gauge: I9 gives no target for that side.',
  'True: lateral ±0.25 mm, radial ±0.25 mm, dish ±0.25 mm.',
  'Lacing (32h): boiled linseed oil on the spokes. Check rim drilling orientation. I9 logo on the hub toward the valve hole.',
  'Start with the drive side (the 290 mm spokes). Inboard / outboard pattern on both sides.',
  'Hub shell: single dot = 148 Boost.'] };
const SOLIX = { title: 'REAR  Solix 24h', side: 'drive', lines: [
  'Tension: set the DRIVE side (16 spokes): 108-132 kgf (target average 120). Standard spoke: DT 3.39-3.56, Park 32-33.',
  "Rotor side follows from dish. Do not exceed the rim maker's maximum.",
  'The 8-spoke rotor side can read higher than this side: normal on a 2:1 wheel, do not bring it down to match.',
  'True: lateral ±0.25 mm, radial ±0.25 mm, dish ±0.25 mm.',
  'Lacing (24h, 2:1): boiled linseed oil on the spokes. Check rim drilling orientation. I9 logo on the hub toward the valve hole.',
  "Match the rim's high spoke count mark to the 16-spoke side. Begin with the two holes either side of the valve; drop spokes in pairs, skipping every other hole.",
  'Inboard / outboard pattern. 8-spoke side: same procedure, moving from inboard to outboard.'] };

const COLORS = ['Black', 'Bronze'];
function wheel(position, high) {
  const low = high === 'rotor' ? 'drive' : 'rotor';
  const spokes = Array.from({ length: 32 }, (_, i) => ({ number: i + 1, text: String(i + 1), side: i % 2 ? low : high, k: i, color: COLORS[(i >> 1) % 2], high: !(i % 2) }));
  const lists = { drive: spokes.filter((s) => s.side === 'drive').map(({ number, text, color }) => ({ number, text, color })), rotor: spokes.filter((s) => s.side === 'rotor').map(({ number, text, color }) => ({ number, text, color })) };
  const label = position === 'front' ? 'Front' : 'Rear';
  return {
    position, label, hubModel: 'Hydra2', hubTitle: `Industry Nine Hydra2 SYSTEM ${label} Hub - 6-Bolt`, hubVariantTitle: position === 'front' ? '32h / Black / 15x110mm' : '32h / Black / 12x148mm',
    rimTitle: 'We Are One TRIAD Carbon Rim (Enduro) - 29", 32h', spokeCountLabel: '32h', total: 32, ratio: '1:1', hubColor: 'Black', freehub: position === 'rear' ? 'XD' : null, highSide: high, lowSide: low,
    sides: { drive: { count: 16, lengthMm: position === 'front' ? 294 : 290, counts: [{ color: 'Black', n: 8 }, { color: 'Bronze', n: 8 }] }, rotor: { count: 16, lengthMm: 292, counts: [{ color: 'Black', n: 8 }, { color: 'Bronze', n: 8 }] } },
    lengths: { status: 'calculated', text: `Spoke lengths (System): Left/Rotor 292 mm, Right/Drive ${position === 'front' ? 294 : 290} mm`, sourceText: 'Source: I9 System chart', caveat: null },
    counts: [], isMultiColor: true, spokes, lists, supplied: null, warnings: [],
    images: [{ wheel: position, view: 'all', caption: `${label} wheel, all spokes` }, { wheel: position, view: 'high', caption: `${label} wheel, high-tension side` }, { wheel: position, view: 'low', caption: `${label} wheel, low-tension side` }],
  };
}
// two wheels as they come once Backend 1 sends the guide; withGuide(false) = the same sheet as today
const twoWheelGuideSheet = ({ guide = true } = {}) => {
  const wheels = [wheel('front', 'rotor'), wheel('rear', 'drive')];
  if (guide) { wheels[0].guide = JSON.parse(JSON.stringify(FRONT)); wheels[1].guide = JSON.parse(JSON.stringify(REAR)); }
  return { ...systemSheet(), orderNumber: '12350', orderName: '#12350', wheels, ...(guide ? { guideHeading: HEADING } : {}) };
};
// an I9 list with spare spokes the customer added: 2 Bronze on a dealer-list row, 3 Red on a row of its own
const sparesList = () => {
  const l = twoWheelList(); const S = l.sections;
  const e = S.dealerSpokes.sides[0].entries; e[1] = { ...e[1], qty: e[1].qty + 2, customerSpares: 2 };
  S.dealerSpokes.sides[1].entries.push({ color: 'Red', n: 0, spare: 0, qty: 3, customerSpares: 3 });
  const a = S.dealerSpokes.sides[0].entries[0]; S.dealerSpokes.sides[0].entries[0] = { ...a, qty: a.qty + 1, customerSpares: 1 };
  return l;
};

module.exports = { HEADING, FRONT, REAR, SOLIX, twoWheelGuideSheet, sparesList };
