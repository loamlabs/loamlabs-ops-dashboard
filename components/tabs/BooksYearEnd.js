import React, { useState, useEffect } from 'react';
import { Download } from 'lucide-react';

// Books > Year 2026, For my attorney, Year-end pack, and the completeness list at the top. Read only except the typed-in home costs.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const btn = 'px-3 py-1.5 rounded-xl font-black uppercase italic text-[10px] border transition-all bg-white text-zinc-700 border-zinc-300 disabled:opacity-40 inline-flex items-center gap-1';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const tdl = 'px-1.5 py-1.5 text-xs text-left';
const box = 'overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-4';
const h3 = 'text-sm font-black uppercase text-zinc-700 mb-2';
const field = 'px-2 py-1 rounded-lg border border-zinc-300 text-xs';
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DL = ({ onClick, label = 'CSV' }) => <button className={btn} onClick={onClick}><Download size={11} /> {label}</button>;
const Notices = ({ n }) => (
  <div className="mb-4">
    {n.estimated.length > 0 && <div className="mb-2 p-3 rounded-xl text-xs bg-amber-50 text-amber-900 border border-amber-300"><b>Estimated pieces:</b>{n.estimated.map((x, i) => <div key={i}>{x}</div>)}</div>}
    {n.notLoaded.length > 0 && <div className="p-3 rounded-xl text-xs bg-red-50 text-red-900 border border-red-300"><b>Not loaded yet (shown as missing, not guessed):</b>{n.notLoaded.map((x, i) => <div key={i}>{x}</div>)}</div>}
  </div>);

export function Completeness({ call, tick }) {
  const [v, setV] = useState(null); const [open, setOpen] = useState(false);
  useEffect(() => { (async () => { const { ok, data } = await call('view=ye_complete&year=2026'); if (ok) setV(data); })(); }, [tick]); // eslint-disable-line
  if (!v) return null;
  return (
    <div className="mb-4 p-3 rounded-2xl border-2 border-zinc-200 bg-white">
      <button onClick={() => setOpen(!open)} className="text-xs font-black uppercase text-zinc-700 w-full text-left">2026 completeness: {v.done} of {v.total} done {open ? '(hide)' : '(show)'}</button>
      {open && <div className="mt-2 text-xs">{v.items.map((i) => <div key={i.key} className="py-0.5"><span className={i.ok ? 'text-green-700 font-black' : 'text-red-700 font-black'}>{i.ok ? 'DONE' : 'NOT DONE'}</span> {i.label}: <span className="text-zinc-600">{i.detail}</span></div>)}</div>}
    </div>);
}

export function YearPnl({ call, download, tick, setNote }) {
  const [year, setYear] = useState('2026'); const [v, setV] = useState(null); const [home, setHome] = useState(null);
  const load = async () => { const { ok, data } = await call(`view=ye_pnl&year=${year}`); if (ok) { setV(data); setHome(data.home.costs || {}); } else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); };
  useEffect(() => { setV(null); load(); }, [year, tick]); // eslint-disable-line
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const P = v.pnl, rows = [['shopifySales', 'Shopify sales after discounts'], ['shopifyShipping', 'Shopify shipping charged'], ['amazonGross', 'Amazon gross sales'], ['amazonShipping', 'Amazon shipping credits less rebates'], ['serviceIncome', 'Service income'], ['receipts', 'GROSS RECEIPTS', true], ['shopifyReturns', 'Shopify returns'], ['amazonRefunds', 'Amazon refunds'], ['netReceipts', 'Receipts after returns', true], ['cogsShopify', 'Cost of items sold: Shopify'], ['cogsAmazon', 'Cost of items sold: Amazon (estimated)'], ['cogsEstimated', '   of which estimated (all sources)'], ['shopifyFees', 'Shopify Payments fees'], ['amazonFees', 'Amazon fees'], ['amazonAds', 'Amazon advertising'], ['expensesOther', 'Other business expenses']];
  const cols = [...P.months.map((m, i) => ({ k: m.month, label: MONTH[i], r: m })), { k: 'jo', label: 'Jan to Oct', r: P.sub.janOct, b: true }, { k: 'nd', label: 'Nov to Dec', r: P.sub.novDec, b: true }, { k: 'y', label: 'Year', r: P.sub.year, b: true }];
  const catSum = (r, ms) => ms.reduce((a, m) => a + (r.cells[m.month] || 0), 0);
  const saveHome = async () => { const { ok, data } = await call('', { action: 'ye_set_home_costs', year, costs: home }); setNote(ok ? { kind: 'ok', text: 'Home costs saved.' } : { kind: 'bad', text: data.error }); await load(); };
  const [newLabel, setNewLabel] = useState(''); const [newVal, setNewVal] = useState('');
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2"><select value={year} onChange={(e) => setYear(e.target.value)} className={field + ' font-bold'}>{['2026', '2027'].map((y) => <option key={y}>{y}</option>)}</select><DL onClick={() => download(`view=ye_pnl&year=${year}&csv=1`)} label="P&L CSV" /><DL onClick={() => download(`view=ye_pnl&year=${year}&csv=cash`)} label="Cash CSV" /><DL onClick={() => download(`view=ye_pnl&year=${year}&csv=inventory`)} label="Inventory CSV" /></div>
      <Notices n={v.notices} />
      <h3 className={h3}>Monthly profit and loss {year} (COGS method)</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}></th>{cols.map((c) => <th key={c.k} className={th}>{c.label}</th>)}</tr></thead><tbody>
        {rows.map(([f, label, bold]) => <tr key={f} className={'border-t border-zinc-100' + (bold ? ' bg-zinc-50 font-black' : '')}><td className={tdl}>{label}</td>{cols.map((c) => <td key={c.k} className={td + (c.b ? ' font-bold' : '') + (f === 'cogsEstimated' ? ' text-amber-700' : '')}>{c.r[f] ? cents(c.r[f]) : ''}</td>)}</tr>)}
        {P.expenseCategories.map((e) => <tr key={e.category} className="border-t border-zinc-100"><td className={tdl + ' text-zinc-600'}>expense: {e.category}</td>{P.months.map((m) => <td key={m.month} className={td}>{e.cells[m.month] ? cents(e.cells[m.month]) : ''}</td>)}<td className={td + ' font-bold'}>{cents(catSum(e, P.months.slice(0, 10)))}</td><td className={td + ' font-bold'}>{cents(catSum(e, P.months.slice(10)))}</td><td className={td + ' font-bold'}>{cents(e.total)}</td></tr>)}
        <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={tdl}>NET PROFIT (COGS method)</td>{cols.map((c) => <td key={c.k} className={td}>{cents(c.r.profit)}</td>)}</tr></tbody></table></div>
      <div className="text-[11px] text-zinc-500 mb-6">Net profit = gross receipts - returns - cost of items sold - Shopify Payments fees - Amazon fees and ads - other business expenses. Amazon counts only months with Seller Central reports. Tax collected is never income. Estimated costs are marked; owner transfers are never profit.</div>

      <div className="flex items-center gap-2"><h3 className={h3}>Cash view {year} (cross-check, not profit)</h3></div>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Money in</th><th className={th}>Business money out</th><th className={th}>Net</th><th className={th}>Shopify payouts</th><th className={th}>Amazon payouts</th><th className={th}>Service income</th><th className={th}>Owner transfers out (apart)</th></tr></thead><tbody>
        {P.cash.rows.map((r) => <tr key={r.month} className="border-t border-zinc-100"><td className={tdl}>{r.month}</td><td className={td}>{cents(r.in)}</td><td className={td}>{cents(r.out)}</td><td className={td}>{cents(r.net)}</td><td className={td}>{cents(r.payouts)}</td><td className={td}>{r.amazonPayouts ? cents(r.amazonPayouts) : ''}</td><td className={td}>{r.service ? cents(r.service) : ''}</td><td className={td + ' text-zinc-500'}>{r.ownerOut ? cents(r.ownerOut) : ''}</td></tr>)}
        <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={tdl}>Year</td><td className={td}>{cents(P.cash.total.in)}</td><td className={td}>{cents(P.cash.total.out)}</td><td className={td}>{cents(P.cash.total.net)}</td><td className={td}>{cents(P.cash.total.payouts)}</td><td className={td}>{cents(P.cash.total.amazonPayouts)}</td><td className={td}>{cents(P.cash.total.service)}</td><td className={td}>{cents(P.cash.total.ownerOut)}</td></tr></tbody></table></div>
      <div className="text-[11px] text-zinc-500 mb-6">Payouts are already net of Shopify fees. Card payments, personal spending and owner transfers are not counted. December's checking statement is not loaded, so December deposits are missing.</div>

      <h3 className={h3}>Inventory roll {year}: opening {cents(P.inventory.opening)} + cost of goods purchases - cost of items sold</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Opening</th><th className={th}>Purchases</th><th className={th}>Cost of items sold</th><th className={th}>Book ending</th><th className={th + ' text-left'}>Flag</th></tr></thead><tbody>
        {P.inventory.rows.map((r) => <tr key={r.month} className="border-t border-zinc-100"><td className={tdl}>{r.month}</td><td className={td}>{cents(r.opening)}</td><td className={td}>{cents(r.purchases)}</td><td className={td}>{cents(r.sold)}</td><td className={td + ' font-bold'}>{cents(r.ending)}</td><td className={tdl + ' text-red-700 font-bold'}>{r.flags.join('; ')}</td></tr>)}</tbody></table></div>
      <div className="text-[11px] text-zinc-500 mb-6">{P.inventory.confirm} Estimated part of cost of items sold this year: {cents(P.inventory.estimatedSold)}. Amazon purchases show up only after the invoices are loaded.</div>

      <h3 className={h3}>Home share memo (not subtracted from profit)</h3>
      <div className="mb-6 p-3 bg-white rounded-2xl border-2 border-zinc-200 text-xs">
        <div className="mb-2">Home share: <b>{v.home.pct}%</b>. {v.home.typed ? <>Typed-in figure: <b>{cents(Math.round(Number(v.home.typed.amount || 0) * 100))}</b> {v.home.typed.period || ''}.</> : null}</div>
        {Object.entries(home || {}).map(([k, val]) => <div key={k} className="flex gap-2 items-center mb-1"><span className="w-48">{k}</span><input className={field + ' w-24 text-right'} value={val} onChange={(e) => setHome({ ...home, [k]: e.target.value })} /></div>)}
        <div className="flex gap-2 items-center mb-2"><input placeholder="e.g. Property tax" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} className={field + ' w-48'} /><input placeholder="amount" value={newVal} onChange={(e) => setNewVal(e.target.value)} className={field + ' w-24 text-right'} /><button className={btn} disabled={!newLabel || !newVal} onClick={() => { setHome({ ...home, [newLabel]: newVal }); setNewLabel(''); setNewVal(''); }}>Add</button></div>
        <button className={btn} onClick={saveHome}>Save home costs</button>
        <div className="mt-2">Home costs {cents(v.home.costsTotal)} x {v.home.pct}% = memo share <b>{cents(v.home.share)}</b>. {v.home.note}</div>
      </div>
    </div>);
}

export function Attorney({ call, download, tick, setNote }) {
  const [from, setFrom] = useState('2026-11-01'); const [to, setTo] = useState('2026-12-31'); const [v, setV] = useState(null);
  useEffect(() => { setV(null); (async () => { const { ok, data } = await call(`view=ye_attorney&from=${from}&to=${to}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); })(); }, [from, to, tick]); // eslint-disable-line
  const presets = [['Nov 1 to Dec 31, 2026', '2026-11-01', '2026-12-31'], ['Full year 2026', '2026-01-01', '2026-12-31']];
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">{presets.map(([l, a, b]) => <button key={l} className={btn} onClick={() => { setFrom(a); setTo(b); }}>{l}</button>)}
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} /> to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} />
        <DL onClick={() => download(`view=ye_attorney&from=${from}&to=${to}&csv=1`)} /></div>
      {!v ? <div className="text-zinc-400 text-sm font-bold">Loading...</div> : <>
        <Notices n={v.notices} />
        <div className="mb-4 p-4 bg-white rounded-2xl border-2 border-zinc-300"><div className="text-[11px] font-black uppercase text-zinc-500">Profit by the cost-of-goods method, {v.from} to {v.to}</div><div className="text-3xl font-black tabular-nums">{cents(v.profit)}</div>
          <div className="text-[11px] text-zinc-500">Gross receipts {cents(v.receipts.total)} - returns {cents(v.receipts.returns)} - cost of items sold {cents(v.cost.total)} (estimated part {cents(v.cost.estimated)}) - fees {cents(v.fees.shopify + v.fees.amazon + v.fees.ads)} - other business expenses {cents(v.expensesOther)}. This is a record of the books, not tax advice.</div></div>
        <h3 className={h3}>Gross receipts by source</h3>
        <div className={box}><table className="w-full"><tbody>{[['Shopify sales after discounts', v.receipts.shopifySales], ['Shopify shipping charged', v.receipts.shopifyShipping], ['Amazon gross sales', v.receipts.amazonGross], ['Amazon shipping credits less rebates', v.receipts.amazonShipping], ['Service income', v.receipts.serviceIncome], ['Gross receipts', v.receipts.total], ['Returns and refunds', -v.receipts.returns]].map(([l, a]) => <tr key={l} className="border-t border-zinc-100"><td className={tdl}>{l}</td><td className={td}>{cents(a)}</td></tr>)}</tbody></table></div>
        <h3 className={h3}>Costs</h3>
        <div className={box}><table className="w-full"><tbody>{[['Cost of items sold: Shopify', v.cost.shopify], ['Cost of items sold: Amazon (estimated margin)', v.cost.amazon], ['Shopify Payments fees', v.fees.shopify], ['Amazon fees', v.fees.amazon], ['Amazon advertising', v.fees.ads], ...v.expenses.map((e) => ['Expense: ' + e.category, e.total])].map(([l, a]) => <tr key={l} className="border-t border-zinc-100"><td className={tdl}>{l}</td><td className={td}>{cents(a)}</td></tr>)}</tbody></table></div>
        <h3 className={h3}>Cash view beneath it (cross-check)</h3>
        <div className="mb-4 p-3 bg-white rounded-2xl border-2 border-zinc-200 text-xs">Money in {cents(v.cash.in)} (Shopify payouts {cents(v.cash.payouts)}, Amazon payouts {cents(v.cash.amazonPayouts)}, service income {cents(v.cash.service)}) vs business money out {cents(v.cash.out)} = {cents(v.cash.net)}. Owner transfers out {cents(v.cash.ownerOut)} are shown apart and never counted as profit.</div>
        <h3 className={h3}>Home share memo</h3>
        <div className="mb-4 p-3 bg-white rounded-2xl border-2 border-zinc-200 text-xs">{v.home.typed ? <>Typed-in home share for the period: <b>{cents(Math.round(Number(v.home.typed.amount || 0) * 100))}</b> {v.home.typed.period || ''}. </> : 'None typed in. '}Memo only; not subtracted.</div>
        <h3 className={h3}>The lines behind the costs ({v.lines.length})</h3>
        <div className={box} style={{ maxHeight: 420 }}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th + ' text-left'}>Acct</th><th className={th + ' text-left'}>Vendor / description</th><th className={th + ' text-left'}>Category</th><th className={th + ' text-left'}>Group</th><th className={th}>Amount</th></tr></thead><tbody>
          {v.lines.map((l) => <tr key={l.id} className="border-t border-zinc-100"><td className={tdl}>{l.date}</td><td className={tdl}>{l.account}</td><td className={tdl}>{l.vendor || l.description}</td><td className={tdl}>{l.category}</td><td className={tdl}>{l.group}</td><td className={td}>{cents(l.amount)}</td></tr>)}</tbody></table></div>
        <div className="text-[11px] text-zinc-500">Each line above is in All filed lines (search by date and amount). Cost of items sold comes from the order lines, not the bank.</div></>}
    </div>);
}

export function YearPack({ call, download, tick, setNote }) {
  const [year, setYear] = useState('2026'); const [v, setV] = useState(null);
  useEffect(() => { setV(null); (async () => { const { ok, data } = await call(`view=ye_pack&year=${year}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); })(); }, [year, tick]); // eslint-disable-line
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const P = v.pack;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2"><select value={year} onChange={(e) => setYear(e.target.value)} className={field + ' font-bold'}>{['2026', '2027'].map((y) => <option key={y}>{y}</option>)}</select>
        <DL onClick={() => download(`view=ye_pack&year=${year}&csv=schedulec`)} label="Schedule C CSV" /><DL onClick={() => download(`view=ye_pack&year=${year}&csv=equipment`)} label="Equipment CSV" /><DL onClick={() => download(`view=ye_pack&year=${year}&csv=receipts`)} label="Receipt index CSV" /><DL onClick={() => download(`view=ye_pack&year=${year}&csv=personal`)} label="Personal lines CSV" /></div>
      <Notices n={v.notices} />
      <h3 className={h3}>Schedule C line totals {year} (for the accountant; nothing is filed or sent)</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Line</th><th className={th + ' text-left'}>What</th><th className={th}>Amount</th></tr></thead><tbody>
        {P.lines.map((l, i) => <tr key={i} className="border-t border-zinc-100"><td className={tdl}>{l.line}</td><td className={tdl}>{l.name}{l.note ? <div className="text-[10px] text-zinc-500">{l.note}</div> : null}</td><td className={td}>{cents(l.amount)}</td></tr>)}
        <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={tdl}></td><td className={tdl}>Net profit</td><td className={td}>{cents(P.netProfit)}</td></tr></tbody></table></div>
      <div className="text-xs mb-4 p-3 bg-white rounded-2xl border-2 border-zinc-200">Cost of goods sold (Part III): opening inventory {cents(P.partIII.opening)} + purchases {cents(P.partIII.purchases)} - book ending inventory {cents(P.partIII.ending)} = <b>{cents(P.partIII.costOfGoodsSold)}</b>, of which {cents(P.partIII.estimated)} is estimated. Home share memo (not subtracted): {cents(v.home.share)}.</div>
      <h3 className={h3}>Equipment register ({v.equipment.length})</h3>
      <div className={box}><table className="w-full"><tbody>{v.equipment.length === 0 && <tr><td className="p-3 text-xs text-zinc-400 font-bold">Empty: no Amazon purchase invoices are loaded yet.</td></tr>}{v.equipment.map((e, i) => <tr key={i} className="border-t border-zinc-100"><td className={tdl}>{e.date}</td><td className={tdl}>{e.name}</td><td className={td}>{cents(e.total)}</td></tr>)}</tbody></table></div>
      <div className="text-xs mb-2">Receipt index: {v.receiptsCount.statements} statement files and {v.receiptsCount.orders} order invoices (CSV lists file names only). Lines marked personal, for reference only: {v.personalCount} lines, {cents(v.personalTotal)} (CSV).</div>
    </div>);
}
