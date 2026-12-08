// Made-up two-wheel System sheet (fake order number, no customer data) and an I9 list with customer spare spokes.
const { systemSheet, twoWheelList } = require('./order-list-fixtures');

// the fields a sheet saved while the removed guide was live may still carry (placeholder text): the page must ignore them
const LEFTOVER_HEADING = 'LEFTOVER HEADING';
const leftover = (position) => ({ title: 'LEFTOVER TITLE ' + position, side: position === 'front' ? 'rotor' : 'drive', lines: ['LEFTOVER LINE ' + position] });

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
const twoWheelSheet = ({ leftoverGuide = false } = {}) => {
  const wheels = [wheel('front', 'rotor'), wheel('rear', 'drive')];
  if (leftoverGuide) wheels.forEach((w) => { w.guide = leftover(w.position); });
  return { ...systemSheet(), orderNumber: '12350', orderName: '#12350', wheels, ...(leftoverGuide ? { guideHeading: LEFTOVER_HEADING } : {}) };
};
// an I9 list with spare spokes the customer added: 2 Bronze on a dealer-list row, 3 Red on a row of its own
const sparesList = () => {
  const l = twoWheelList(); const S = l.sections;
  const e = S.dealerSpokes.sides[0].entries; e[1] = { ...e[1], qty: e[1].qty + 2, customerSpares: 2 };
  S.dealerSpokes.sides[1].entries.push({ color: 'Red', n: 0, spare: 0, qty: 3, customerSpares: 3 });
  const a = S.dealerSpokes.sides[0].entries[0]; S.dealerSpokes.sides[0].entries[0] = { ...a, qty: a.qty + 1, customerSpares: 1 };
  return l;
};

module.exports = { twoWheelSheet, sparesList };
