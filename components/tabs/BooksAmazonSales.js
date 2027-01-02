import React, { useState, useEffect, useRef } from 'react';
import { Download } from 'lucide-react';

// Books > Amazon sales: Jerry's own Amazon seller sales. Upload the Seller Central Transaction CSVs (several at once). No buyer data is stored.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const field = 'px-2 py-1 rounded-lg border border-zinc-300 text-xs';
const box = 'overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-4';
const h3 = 'text-sm font-black uppercase text-zinc-700 mb-2';
const b64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); });
const DL = ({ onClick }) => <button onClick={onClick} className={`${btn} bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1`}><Download size={11} /> CSV</button>;

export default function AmazonSales({ call, download, tick, setNote, onChange }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [v, setV] = useState(null);
  const [previews, setPreviews] = useState([]);
  const [busy, setBusy] = useState(false);
  const [costs, setCosts] = useState({});
  const input = useRef(null);
  const [marg, setMarg] = useState('');
  const saveMargin = async () => { const { ok, data } = await call('', { action: 'amzs_set_margin', value: marg }); setNote(ok ? { kind: 'ok', text: `Amazon margin set to ${data.pct}%. ${data.recosted} lines re-estimated.` } : { kind: 'bad', text: data.error }); setMarg(''); await load(); };
  const load = async () => { const { ok, data } = await call(`view=amzs_overview&year=${year}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); };
  useEffect(() => { setV(null); load(); }, [year, tick]); // eslint-disable-line

  const pick = async (files) => {
    setBusy(true); const out = [];
    for (const f of files) {
      const dataBase64 = await b64(f);
      const { ok, data } = await call('', { action: 'amzs_preview', fileName: f.name, dataBase64 });
      out.push({ name: f.name, dataBase64, ok, data });
    }
    setPreviews(out); setBusy(false);
  };
  const save = async (p, saveAnyway) => {
    setBusy(true);
    const { ok, data } = await call('', { action: 'amzs_save', fileName: p.name, dataBase64: p.dataBase64, saveAnyway: !!saveAnyway });
    setBusy(false);
    setNote(ok ? { kind: 'ok', text: data.alreadyImported ? data.message : `${p.name}: saved ${data.newRows} new rows, ${data.skippedRows} already there.` } : { kind: 'bad', text: data.error || 'Not saved.' });
    if (ok) { setPreviews((x) => x.filter((y) => y !== p)); await load(); if (onChange) onChange(); }
  };
  const matchSkus = async () => { setBusy(true); const { ok, data } = await call('', { action: 'amzs_match_skus' }); setBusy(false); setNote(ok ? { kind: 'ok', text: `Looked up ${data.looked} SKUs in Shopify (${data.remaining} left). ${data.recosted} lines got a cost.` } : { kind: 'bad', text: data.error || 'Failed.' }); await load(); };
  const setCost = async (s) => { const val = costs[s.sku]; const { ok, data } = await call('', { action: 'amzs_sku_cost', sku: s.sku, method: 'per_unit', value: val }); setNote(ok ? { kind: 'ok', text: `Saved a cost rule for ${s.sku}; ${data.updated} lines updated.` } : { kind: 'bad', text: data.error }); await load(); };

  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const M = v.monthly, T = M.totals, R = v.recon;
  const est = M.months.some((m) => m.source === 'estimate');
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className={field + ' font-bold'}>{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <DL onClick={() => download(`view=amzs_overview&year=${year}&csv=monthly`)} />
        <button disabled={busy} onClick={() => input.current.click()} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Upload Seller Central reports</button>
        <input ref={input} type="file" multiple accept=".csv,text/csv" className="hidden" onChange={(e) => { pick([...e.target.files]); e.target.value = ''; }} />
        <button disabled={busy} onClick={matchSkus} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Look up SKUs in Shopify</button>
        <DL onClick={() => download(`view=amzs_lines&year=${year}&csv=1`)} />
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3 text-[12px] text-zinc-600">Amazon fallback margin: <b>{v.margin.pct}%</b> {v.margin.own ? '' : '(same as the Shopify fallback margin)'} <input value={marg} onChange={(e) => setMarg(e.target.value)} placeholder={String(v.margin.pct)} className={field + ' w-16 text-right'} /> %<button disabled={!marg} onClick={saveMargin} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Save margin</button> Cost of an Amazon sale = sales price x (1 - margin), marked estimated, unless a rule or a real Shopify cost exists.</div>
      <div className="text-[11px] text-zinc-500 mb-3">In Seller Central: Reports, Payments, Date Range Reports, Transaction view, download the CSV (one month at a time is safest). The file is read here and not kept; only the order number, date, SKU, title, quantity and amounts are stored, never the buyer.</div>

      {previews.map((p) => (
        <div key={p.name} className={`mb-3 p-3 rounded-xl border text-xs ${p.ok && p.data.check.ok ? 'bg-green-50 border-green-300' : 'bg-amber-50 border-amber-300'}`}>
          <b>{p.name}</b>
          {!p.ok ? <div className="text-red-800 font-bold">{p.data.error}</div> : <>
            <div>{p.data.periodStart} to {p.data.periodEnd}: {p.data.rows} rows ({p.data.newRows} new, {p.data.skippedRows} already saved). {p.data.sales} sales, {p.data.refunds} refunds, {p.data.fees} fee rows, {p.data.transfers} payouts. Check: <b>{p.data.check.note}</b></div>
            <div>Columns found: {p.data.columnsFound.join(', ')}.{p.data.columnsNotFound.length > 0 && <> Not found (read as zero): {p.data.columnsNotFound.join(', ')}.</>}</div>
            {p.data.unknownTypes.length > 0 && <div className="text-amber-800 font-bold">Row types I do not know (kept as "other", not counted as sales): {p.data.unknownTypes.join(', ')}</div>}
            {p.data.problems.map((x, i) => <div key={i} className="text-red-800">{x}</div>)}
            <div className="mt-2 flex gap-2">
              <button disabled={busy || p.data.alreadyImported} onClick={() => save(p, false)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>{p.data.alreadyImported ? 'Already imported' : 'Save'}</button>
              {!p.data.check.ok && <button disabled={busy} onClick={() => { if (window.confirm('The file does not add up. Save it anyway?')) save(p, true); }} className={`${btn} bg-white text-red-800 border-red-300`}>Save anyway</button>}
              <button onClick={() => setPreviews((x) => x.filter((y) => y !== p))} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Skip</button>
            </div></>}
        </div>))}

      {est && <div className="mb-3 p-3 rounded-xl text-[12px] bg-amber-50 text-amber-900 border border-amber-300">Amazon payouts (net of Amazon fees, estimate): months marked "estimate" come only from deposits filed as Amazon sales payout in Review. Upload the Seller Central reports to get real sales, fees and refunds. Once a month has reports, its deposits only reconcile and are never counted twice.</div>}

      <h3 className={h3}>Amazon by month {year}</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Units</th><th className={th}>Gross sales</th><th className={th}>Shipping credits</th><th className={th}>Promo rebates</th><th className={th}>Refunds</th><th className={th}>Selling + FBA + other fees</th><th className={th}>Advertising</th><th className={th}>Tax Amazon collected (not income)</th><th className={th}>Cost of goods</th><th className={th}>Gross profit</th><th className={th}>Deposits (estimate)</th></tr></thead>
        <tbody>{M.months.length === 0 && <tr><td colSpan={12} className="p-4 text-sm text-zinc-400 font-bold">Nothing yet.</td></tr>}
          {M.months.map((r) => <tr key={r.month} className="border-t border-zinc-100"><td className={td + ' text-left'}>{r.month}{r.source === 'estimate' ? ' (estimate)' : ''}</td><td className={td}>{r.units || ''}</td><td className={td}>{r.source === 'reports' ? cents(r.gross) : ''}</td><td className={td}>{r.source === 'reports' ? cents(r.shipping) : ''}</td><td className={td}>{r.source === 'reports' ? cents(r.rebates) : ''}</td><td className={td}>{r.source === 'reports' ? cents(r.refunds) : ''}</td><td className={td}>{r.source === 'reports' ? cents(r.feesTotal) : ''}</td><td className={td}>{r.source === 'reports' ? cents(r.advertising) : ''}</td><td className={td + ' text-zinc-400'}>{r.source === 'reports' ? cents(r.tax) : ''}</td><td className={td + (r.estLines ? ' text-amber-700 font-bold' : '')}>{r.source === 'reports' ? cents(r.cogs) : ''}{r.estLines ? ` (${r.estLines} guessed)` : ''}</td><td className={td}>{r.source === 'reports' ? cents(r.profit) : ''}</td><td className={td}>{r.depositsEstimate ? cents(r.depositsEstimate) : ''}</td></tr>)}
          <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={td + ' text-left'}>{year} total</td><td className={td}>{T.units || ''}</td><td className={td}>{cents(T.gross)}</td><td className={td}>{cents(T.shipping)}</td><td className={td}>{cents(T.rebates)}</td><td className={td}>{cents(T.refunds)}</td><td className={td}>{cents(T.feesTotal)}</td><td className={td}>{cents(T.advertising)}</td><td className={td}>{cents(T.tax)}</td><td className={td}>{cents(T.cogs)}</td><td className={td}>{cents(T.profit)}</td><td className={td}>{cents(T.depositsEstimate)}</td></tr></tbody></table></div>

      <div className="flex items-center gap-2"><h3 className={h3}>Payouts in the reports next to the Amazon deposits in checking</h3><DL onClick={() => download(`view=amzs_overview&year=${year}&csv=recon`)} /></div>
      <div className="text-[11px] text-zinc-500 mb-2">Matched by amount, with the deposit 0 to 10 days after the report's payout date. Lines in the two lists below need a look.{v.lastCheckingDate ? ` Checking statements run to ${v.lastCheckingDate}.` : ''}</div>
      <div className="text-xs mb-2">Payouts in reports {cents(R.totals.payouts)} · deposits in checking {cents(R.totals.deposits)} · matched {cents(R.totals.matched)} ({R.matched.length} pairs)</div>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>In the reports, no deposit found</th><th className={th}>Date</th><th className={th}>Amount</th></tr></thead><tbody>
        {R.unmatchedPayouts.length === 0 && <tr><td colSpan={3} className="p-3 text-xs text-zinc-400 font-bold">None.</td></tr>}
        {R.unmatchedPayouts.map((p, i) => <tr key={i} className="border-t border-zinc-100"><td className={td + ' text-left'}>{p.note}</td><td className={td}>{p.date}</td><td className={td}>{cents(p.cents)}</td></tr>)}</tbody></table></div>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Deposit in checking, no report payout</th><th className={th}>Date</th><th className={th}>Amount</th></tr></thead><tbody>
        {R.unmatchedDeposits.length === 0 && <tr><td colSpan={3} className="p-3 text-xs text-zinc-400 font-bold">None.</td></tr>}
        {R.unmatchedDeposits.map((d) => <tr key={d.id} className="border-t border-zinc-100"><td className={td + ' text-left'}>{d.description}</td><td className={td}>{d.date}</td><td className={td}>{cents(d.cents)}</td></tr>)}</tbody></table></div>

      <div className="flex items-center gap-2"><h3 className={h3}>Estimated cost, by SKU ({v.skus.length} SKUs, {cents(v.skus.reduce((a, x) => a + x.estimatedCost, 0))} estimated cost)</h3><DL onClick={() => download(`view=amzs_overview&year=${year}&csv=skus`)} /></div>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>SKU</th><th className={th + ' text-left'}>Title</th><th className={th}>Lines</th><th className={th}>Units</th><th className={th}>Sales</th><th className={th + ' text-left'}>Why</th><th className={th}>Estimated cost</th><th className={th}>Real unit cost</th><th className={th}></th></tr></thead><tbody>
        {v.skus.length === 0 && <tr><td colSpan={9} className="p-3 text-xs text-zinc-400 font-bold">No estimated lines.</td></tr>}
        {v.skus.map((s) => <tr key={(s.sku || '') + s.title} className="border-t border-zinc-100"><td className={td + ' text-left'}>{s.sku || '(none)'}</td><td className={td + ' text-left'}>{s.title.slice(0, 50)}</td><td className={td}>{s.lines}</td><td className={td}>{s.units}</td><td className={td}>{cents(s.sales)}</td><td className={td + ' text-left'}>{s.reason}</td><td className={td}>{cents(s.estimatedCost)}</td><td className={td}>{s.sku && <input value={costs[s.sku] || ''} onChange={(e) => setCosts({ ...costs, [s.sku]: e.target.value })} className={field + ' w-20 text-right'} />}</td><td className={td}>{s.sku && <button disabled={!costs[s.sku]} onClick={() => setCost(s)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Save</button>}</td></tr>)}</tbody></table></div>

      {v.scheduleC && <>
        <h3 className={h3}>Year-end lines (Schedule C) for the accountant</h3>
        <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>Line</th><th className={th}>Shopify</th><th className={th}>Amazon</th><th className={th}>Total</th></tr></thead><tbody>
          <tr className="border-t border-zinc-100"><td className={td + ' text-left'}>Line 1 gross receipts (sales + shipping credits)</td><td className={td}>{cents(v.scheduleC.line1.shopify)}</td><td className={td}>{cents(v.scheduleC.line1.amazon)}</td><td className={td + ' font-bold'}>{cents(v.scheduleC.line1.total)}</td></tr>
          <tr className="border-t border-zinc-100"><td className={td + ' text-left'}>Line 1 of it: service income (not Shopify or Amazon sales)</td><td className={td}></td><td className={td}></td><td className={td}>{cents(v.scheduleC.line1.service)}</td></tr>
          <tr className="border-t border-zinc-100"><td className={td + ' text-left'}>Line 2 returns and allowances</td><td className={td}>{cents(v.scheduleC.line2.shopify)}</td><td className={td}>{cents(v.scheduleC.line2.amazon)}</td><td className={td + ' font-bold'}>{cents(v.scheduleC.line2.total)}</td></tr>
          <tr className="border-t border-zinc-100"><td className={td + ' text-left'}>Commissions and fees (Shopify Payments fees and Amazon's fees)</td><td className={td}>{cents(v.scheduleC.commissionsAndFees.shopify)}</td><td className={td}>{cents(v.scheduleC.commissionsAndFees.amazon)}</td><td className={td + ' font-bold'}>{cents(v.scheduleC.commissionsAndFees.total)}</td></tr>
          <tr className="border-t border-zinc-100"><td className={td + ' text-left'}>Advertising (Amazon ads)</td><td className={td}></td><td className={td}>{cents(v.scheduleC.advertising.amazon)}</td><td className={td}></td></tr>
          <tr className="border-t border-zinc-100"><td className={td + ' text-left text-zinc-400'}>Tax Amazon collected (left out of income)</td><td className={td}></td><td className={td + ' text-zinc-400'}>{cents(v.scheduleC.taxExcluded.amazon)}</td><td className={td}></td></tr></tbody></table></div>
        <div className="text-[11px] text-zinc-500 mb-4">Tell the accountant: service income {cents(v.scheduleC.accountant.serviceIncome)}, Shopify Payments fees {cents(v.scheduleC.accountant.shopifyFees)}, Amazon gross receipts {cents(v.scheduleC.accountant.amazonGrossReceipts)}, Amazon fees and ads {cents(v.scheduleC.accountant.amazonFees)}, Amazon refunds {cents(v.scheduleC.accountant.amazonRefunds)}. Amazon collected and pays the sales tax itself (marketplace facilitator), so it is not income and is not on your sales tax return.</div></>}

      <h3 className={h3}>Files loaded</h3>
      <div className={box}><table className="w-full"><thead><tr><th className={th + ' text-left'}>File</th><th className={th}>From</th><th className={th}>To</th><th className={th}>Rows</th><th className={th}>New</th><th className={th + ' text-left'}>Check</th></tr></thead><tbody>
        {v.files.length === 0 && <tr><td colSpan={6} className="p-3 text-xs text-zinc-400 font-bold">No reports loaded yet.</td></tr>}
        {v.files.map((f) => <tr key={f.id} className="border-t border-zinc-100"><td className={td + ' text-left'}>{f.file_name}</td><td className={td}>{f.period_start}</td><td className={td}>{f.period_end}</td><td className={td}>{f.row_count}</td><td className={td}>{f.new_rows}</td><td className={td + ' text-left'}>{f.check_ok ? 'added up' : f.check_note}</td></tr>)}</tbody></table></div>
    </div>
  );
}
