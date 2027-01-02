import React, { useState, useEffect } from 'react';
import { Download } from 'lucide-react';

// Books > Vendor check: sales, cost of items sold (real vs estimated) and purchases filed as cost of goods, by vendor. Read only.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const btn = 'px-3 py-1.5 rounded-xl font-black uppercase italic text-[10px] border bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const tdl = 'px-1.5 py-1.5 text-xs text-left';
const box = 'overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-4';
const h3 = 'text-sm font-black uppercase text-zinc-700 mb-2';

export default function VendorCheck({ call, download, tick, setNote }) {
  const [v, setV] = useState(null); const [half, setHalf] = useState('year');
  useEffect(() => { (async () => { const { ok, data } = await call('view=vendor_check&year=2026'); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); })(); }, [tick]); // eslint-disable-line
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const f = (r, k) => (half === 'year' ? r[k] : r[k + (half === 'jo' ? 'JO' : 'ND')]);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">{[['year', 'Year'], ['jo', 'Jan to Oct'], ['nd', 'Nov to Dec']].map(([k, l]) => <button key={k} onClick={() => setHalf(k)} className={`${btn} ${half === k ? '!bg-zinc-900 !text-white' : ''}`}>{l}</button>)}
        <button className={btn} onClick={() => download('view=vendor_check&year=2026&csv=1')}><Download size={11} /> Vendors CSV</button><button className={btn} onClick={() => download('view=vendor_check&year=2026&csv=misfiled')}><Download size={11} /> Other lines CSV</button></div>
      {v.aliasesLoaded === 0 && <div className="mb-3 p-3 rounded-xl text-xs bg-amber-50 text-amber-900 border border-amber-300">No vendor name answers are loaded yet (run the private vendor SQL). Purchases are matched only when the bank name contains the Shopify vendor name.</div>}
      <h3 className={h3}>By vendor {half === 'year' ? '2026' : half === 'jo' ? 'Jan to Oct' : 'Nov to Dec'}: gap = cost of items sold minus purchases filed as cost of goods</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Vendor</th><th className={th}>Sales after discounts</th><th className={th}>Cost of items sold</th><th className={th}>Estimated part</th><th className={th}>Est. %</th><th className={th}>Cost % of sales</th><th className={th}>Purchases (cost of goods)</th><th className={th}>Purchases / cost</th><th className={th}>Gap</th></tr></thead><tbody>
        {v.rows.map((r) => { const cost = f(r, 'cost'), est = f(r, 'est'), sales = f(r, 'sales'), pu = f(r, 'purchases'); return <tr key={r.vendor} className="border-t border-zinc-100"><td className={tdl}>{r.vendor}</td><td className={td}>{cents(sales)}</td><td className={td}>{cents(cost)}</td><td className={td + (est ? ' text-amber-700' : '')}>{est ? cents(est) : ''}</td><td className={td}>{cost ? Math.round(est / cost * 100) + '%' : ''}</td><td className={td}>{sales ? Math.round(cost / sales * 100) + '%' : ''}</td><td className={td}>{pu ? cents(pu) : ''}</td><td className={td}>{cost && pu ? (pu / cost).toFixed(2) : ''}</td><td className={td + ' font-bold'}>{cents(cost - pu)}</td></tr>; })}
        <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={tdl}>Vendors total</td><td className={td}>{cents(v.totals.sales)}</td><td className={td}>{cents(v.totals.cost)}</td><td className={td}>{cents(v.totals.est)}</td><td className={td}></td><td className={td}></td><td className={td}>{cents(v.totals.purchases)}</td><td className={td}></td><td className={td}>{cents(v.totals.gap)}</td></tr></tbody></table></div>
      <h3 className={h3}>Suppliers not tied to one vendor (distributors and others), purchases filed as cost of goods</h3>
      <div className={box}><table className="w-full"><tbody>{v.distributors.map((d) => <tr key={d.name} className="border-t border-zinc-100"><td className={tdl}>{d.name}</td><td className={td}>{d.purchaseLines} lines</td><td className={td}>{cents(f(d, 'purchases'))}</td></tr>)}</tbody></table></div>
      <div className="text-xs mb-4 p-3 bg-white rounded-2xl border-2 border-zinc-200">Vendors with no purchases of their own: cost of items sold {cents(v.pool.cost)} (estimated {cents(v.pool.est)}) against {cents(v.pool.distributorPurchases)} bought from distributors.</div>
      <h3 className={h3}>Money-out lines for these vendors filed as something other than cost of goods ({v.misfiledCount})</h3>
      <div className={box} style={{ maxHeight: 320 }}><table className="w-full"><tbody>{v.misfiled.length === 0 && <tr><td className="p-3 text-xs text-zinc-400 font-bold">None.</td></tr>}{v.misfiled.map((m) => <tr key={m.id} className="border-t border-zinc-100"><td className={tdl}>{m.date}</td><td className={tdl}>{m.account}</td><td className={tdl}>{m.vendor}</td><td className={tdl}>{m.description}</td><td className={td}>{cents(m.amount)}</td><td className={tdl}>{m.filedAs}</td></tr>)}</tbody></table></div>
      <h3 className={h3}>Top estimated products (cost of items sold that is a fallback margin)</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Vendor / product / variant</th><th className={th}>Units</th><th className={th}>Revenue</th><th className={th}>Estimated cost</th><th className={th}>Margin used</th></tr></thead><tbody>
        {v.topEstimated.map((p, i) => <tr key={i} className="border-t border-zinc-100"><td className={tdl}>{p.vendor} | {p.product} | {p.variant}</td><td className={td}>{p.units}</td><td className={td}>{cents(p.revenue)}</td><td className={td}>{cents(p.estCost)}</td><td className={td}>{p.revenue ? Math.round((1 - p.cost / p.revenue) * 100) + '%' : ''}</td></tr>)}</tbody></table></div>
      <div className="text-[11px] text-zinc-500">Nothing here changes a cost or a filed line. Returns and refunds of purchases are netted inside the purchase figure.</div>
    </div>);
}
