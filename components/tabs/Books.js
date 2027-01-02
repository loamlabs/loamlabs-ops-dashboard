import React, { useState, useEffect, useCallback, useRef } from 'react';
import { RefreshCcw, AlertTriangle, Download } from 'lucide-react';
import AmazonSales from './BooksAmazonSales';
import FilingCheck from './BooksFilingCheck';
import Income from './BooksIncome';
import VendorCheck from './BooksVendorCheck';
import { YearPnl, Attorney, YearPack, Completeness } from './BooksYearEnd';
import { Statements, Review, BankLines, Spending, FiledLines } from './BooksBank';
import { AmazonPage, EquipmentPage, PaidOutsidePage } from './BooksAmazon';

// Books tab (job 1): Sales and Margin by month, the "No cost / check" queue, the sales tax ledger, and the orders left out.
// Everything is read from the server (/api/books). Shopify is read only. No customer names, emails, phones or addresses exist in this data.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const numMoney = (s) => cents(Math.round(Number(s || 0) * 100));
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).replace(' AM', ' am').replace(' PM', ' pm') : 'never');
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
// Tables use the whole width: tight cell padding, 12px numbers that never wrap, header text that may wrap onto two lines. Only a window under about 1100px gets a scroll bar.
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const tdWrap = 'px-1.5 py-1.5 text-xs text-left align-top';   // free text (jurisdictions, reasons) may wrap
const SUBS = [['sales', 'Sales and Margin'], ['queue', 'No cost / check'], ['tax', 'Sales tax'], ['types', 'Report types'], ['stm', 'Statements'], ['review', 'Review'], ['filed', 'All filed lines'], ['bank', 'Bank lines'], ['spend', 'Spending'], ['filing', 'Filing check'], ['yearpnl', 'Year 2026'], ['attorney', 'For my attorney'], ['pack', 'Year-end pack'], ['vendor', 'Vendor check'], ['amazon', 'Amazon'], ['amzs', 'Amazon sales'], ['equip', 'Equipment'], ['paidout', 'Paid outside'], ['tests', 'Left out']];

export default function Books({ getAuth }) {
  const [sub, setSub] = useState('sales');
  const [status, setStatus] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);

  const call = useCallback(async (qs, body) => {
    const res = await fetch('/api/books' + (qs ? '?' + qs : ''), body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': getAuth() }, body: JSON.stringify(body) }
      : { headers: { 'x-dashboard-auth': getAuth() } });
    const data = await res.json().catch(() => ({ error: 'The server sent no readable answer.' }));
    return { ok: res.ok, data };
  }, [getAuth]);

  const download = useCallback(async (qs) => {
    const res = await fetch('/api/books?' + qs, { headers: { 'x-dashboard-auth': getAuth() } });
    if (!res.ok) { setNote({ kind: 'bad', text: 'The file could not be made.' }); return; }
    const blob = await res.blob();
    const name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name ? name[1] : 'books.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, [getAuth]);

  const loadStatus = useCallback(async () => { const { ok, data } = await call('view=status'); if (ok) setStatus(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call]);
  useEffect(() => { loadStatus(); }, [loadStatus, tick]);

  const syncNow = async (again) => {
    setBusy('sync'); setNote(null);
    try {
      if (again === 'all') { const r = await call('', { action: 'resync_all' }); if (!r.data.ok) { setNote({ kind: 'bad', text: r.data.error || 'Could not start.' }); return; } }
      let total = 0;
      for (let i = 0; i < 40; i++) {
        const { data } = await call('', { action: 'sync' });
        if (!data.ok) { setNote({ kind: 'bad', text: data.error || 'The sync did not work.' }); break; }
        total += data.orders || 0;
        if (data.done) { setNote({ kind: 'ok', text: `Synced. ${total} order${total === 1 ? '' : 's'} read.${(data.warnings || []).length ? ' ' + data.warnings.join(' ') : ''}` }); break; }
      }
    } finally { setBusy(''); setTick((t) => t + 1); }
  };

  const st = status && status.state ? status.state : {};
  const missing = st.missingScopes || [];
  return (
    <div className="w-full">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-2xl font-black uppercase italic text-zinc-900 mr-4">Books</h2>
        {SUBS.map(([k, label]) => <button key={k} onClick={() => setSub(k)} className={`${btn} ${sub === k ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-700 border-zinc-300'}`}>{label}</button>)}
        <div className="flex-grow" />
        <div className="text-[11px] text-zinc-500 text-right">Last synced: <b>{when(st.lastOkAt)}</b></div>
        <button disabled={!!busy} onClick={() => syncNow()} className={`${btn} bg-white text-zinc-800 border-zinc-300 flex items-center gap-2`}><RefreshCcw size={12} className={busy === 'sync' ? 'animate-spin' : ''} /> Sync now</button>
        <button disabled={!!busy} title="Reads every order from 1 Jan 2026 again. Costs you typed or that are already frozen do not change." onClick={() => { if (window.confirm('Read every order again from 1 Jan 2026? Costs already set stay as they are.')) syncNow('all'); }} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Re-read all orders</button>
      </div>
      <Completeness call={call} tick={tick} />
      {note && <div className={`mb-4 p-3 rounded-xl text-sm font-bold ${note.kind === 'ok' ? 'bg-green-50 text-green-900 border border-green-300' : 'bg-red-50 text-red-900 border border-red-300'}`}>{note.text}</div>}
      {st.lastError && <div className="mb-4 p-3 rounded-xl text-sm font-bold bg-red-50 text-red-900 border border-red-300 flex gap-2"><AlertTriangle size={16} className="shrink-0 mt-0.5" /><span>Last sync problem ({when(st.lastErrorAt)}): {st.lastError}</span></div>}
      {missing.length > 0 && !st.lastError && <div className="mb-4 p-3 rounded-xl text-[12px] bg-amber-50 text-amber-900 border border-amber-300">The Shopify app still lacks: {missing.map((m) => `${m.handle} (${m.why})`).join('; ')}.</div>}
      {status && status.quiet && <div className="mb-4 p-3 rounded-xl text-[12px] bg-zinc-100 text-zinc-700">It is between 8:50 and 9:20 am, so Sync now waits until after 9:20 (the Vendor Watcher runs then).</div>}
      {sub === 'sales' && <Sales call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'queue' && <Queue call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'tax' && <Tax call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'types' && <ReportTypes call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'stm' && <Statements call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'review' && <Review call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} onGoto={setSub} />}
      {sub === 'filed' && <FiledLines call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} onGoto={setSub} />}
      {sub === 'bank' && <BankLines call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} onGoto={setSub} />}
      {sub === 'amazon' && <AmazonPage call={call} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'equip' && <EquipmentPage call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'paidout' && <PaidOutsidePage call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'spend' && <Spending call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'yearpnl' && <YearPnl call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'attorney' && <Attorney call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'vendor' && <VendorCheck call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'pack' && <YearPack call={call} download={download} tick={tick} setNote={setNote} />}
      {sub === 'filing' && <FilingCheck call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'amzs' && <AmazonSales call={call} download={download} tick={tick} setNote={setNote} onChange={() => setTick((t) => t + 1)} />}
      {sub === 'tests' && <Tests call={call} download={download} tick={tick} />}
      <div className="mt-8 text-[10px] text-zinc-400">Not legal or accounting advice. The tool records and reports; your accountant decides the treatment.</div>
    </div>
  );
}

function DownloadBtn({ onClick, label = 'CSV' }) { return <button onClick={onClick} className={`${btn} bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1`}><Download size={11} /> {label}</button>; }

function Sales({ call, download, tick, setNote }) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [month, setMonth] = useState(null);
  const [v, setV] = useState(null);
  const [margin, setMargin] = useState('');
  useEffect(() => { let alive = true; (async () => { setV(null); const { ok, data } = await call(`view=sales&year=${year}${month ? '&month=' + month : ''}`); if (!alive) return; if (ok) { setV(data); setMargin(String(data.fallbackMarginPct)); } else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); })(); return () => { alive = false; }; }, [call, year, month, tick, setNote]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const rows = v.keys.map((k, i) => ({ k, label: MONTH[i], r: v.months[k] })).filter((x) => x.r);
  const T = v.totals;
  const cols = [['orders', 'Orders', false], ['gross', 'Gross sales'], ['discounts', 'Discounts'], ['returns', 'Returns'], ['net', 'Net sales'], ['shipping', 'Shipping charged'], ['tax', 'Tax collected (not revenue)'], ['revenue', 'Revenue'], ['cogs', 'Cost of items sold'], ['profit', 'Gross profit']];
  const cell = (r, c) => (c[0] === 'orders' ? r.orders : cents(r[c[0]]));
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => { setYear(e.target.value); setMonth(null); }} className="p-2 rounded-xl border border-zinc-300 text-sm font-bold">{[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y}>{y}</option>)}</select>
        <select value={month || ''} onChange={(e) => setMonth(e.target.value || null)} className="p-2 rounded-xl border border-zinc-300 text-sm font-bold"><option value="">Whole year</option>{v.keys.map((k, i) => <option key={k} value={k}>{MONTH[i]} {year}</option>)}</select>
        <DownloadBtn onClick={() => download(`view=sales&year=${year}&csv=monthly`)} label="Months CSV" />
        <DownloadBtn onClick={() => download(`view=sales&year=${year}${month ? '&month=' + month : ''}&csv=types`)} label="Product types CSV" />
        <DownloadBtn onClick={() => download(`view=sales&year=${year}${month ? '&month=' + month : ''}&csv=orders`)} label="Orders CSV" />
        <DownloadBtn onClick={() => download(`view=sales&year=${year}${month ? '&month=' + month : ''}&csv=lines`)} label="Lines CSV" />
      </div>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-2">
        <table className="w-full">
          <thead><tr><th className={th + ' text-left'}>Month</th>{cols.map((c) => <th key={c[0]} className={th}>{c[1]}</th>)}<th className={th}>Margin</th><th className={th}>Estimated costs</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={14} className="p-4 text-sm text-zinc-400 font-bold">No orders for {year} yet. Press Sync now.</td></tr>}
            {rows.map(({ k, label, r }) => (
              <tr key={k} className={`border-t border-zinc-100 cursor-pointer hover:bg-zinc-50 ${month === k ? 'bg-amber-50' : ''}`} onClick={() => setMonth(month === k ? null : k)} title="Click to see this month's product types and orders">
                <td className={td + ' text-left font-black'}>{label}</td>
                {cols.map((c) => <td key={c[0]} className={td}>{cell(r, c)}</td>)}
                <td className={td}>{r.marginPct === null ? '-' : r.marginPct + '%'}</td>
                <td className={tdWrap + ' text-right tabular-nums' + (r.estLines ? ' text-amber-700 font-bold' : '')}>{r.estLines ? <>{r.estLines} lines<br />{cents(r.estSales)}</> : '-'}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={td + ' text-left'}>{year} total</td>{cols.map((c) => <td key={c[0]} className={td}>{cell(T, c)}</td>)}<td className={td}>{T.marginPct === null ? '-' : T.marginPct + '%'}</td><td className={tdWrap + ' text-right tabular-nums'}>{T.estLines ? <>{T.estLines} lines<br />{cents(T.estSales)}</> : '-'}</td></tr>
          </tbody>
        </table>
      </div>
      {v.amazon && v.amazon.monthly && v.amazon.monthly.months.length > 0 && <div className="mb-4 p-3 rounded-xl text-xs bg-zinc-50 border border-zinc-200"><b>Amazon channel {year}</b> (separate from the Shopify table above; see Amazon sales): gross sales {cents(v.amazon.monthly.totals.gross)}, refunds {cents(v.amazon.monthly.totals.refunds)}, Amazon fees {cents(v.amazon.monthly.totals.feesTotal)}, advertising {cents(v.amazon.monthly.totals.advertising)}, gross profit {cents(v.amazon.monthly.totals.profit)}{v.amazon.monthly.totals.depositsEstimate ? <>; plus deposits from months with no report (net of fees, estimate) {cents(v.amazon.monthly.totals.depositsEstimate)}</> : null}.</div>}
      <Income income={v.income} year={year} download={download} />
      <div className="text-[11px] text-zinc-500 mb-6">Revenue = net sales + shipping charged. Tax collected is shown but is never revenue. Returns count in the month of the refund. Margin = gross profit / revenue. Orders marked as tests, cancelled or voided are left out (see the Left out page).</div>
      <div className="flex flex-wrap items-center gap-2 mb-6 text-[12px] text-zinc-600">Fallback margin for lines with no cost: <input value={margin} onChange={(e) => setMargin(e.target.value)} className="w-16 p-1 rounded-lg border border-zinc-300 text-sm text-right" />%
        <button className={`${btn} bg-white text-zinc-700 border-zinc-300`} onClick={async () => { const { data } = await call('', { action: 'save_setting', key: 'fallback_margin_pct', value: margin }); setNote(data.ok ? { kind: 'ok', text: 'Saved. Estimated lines use it from the next sync.' } : { kind: 'bad', text: data.error }); }}>Save</button></div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">By product type {month ? `(${MONTH[Number(month.slice(5)) - 1]} ${year})` : `(${year})`}</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-6">
        <table className="w-full">
          <thead><tr><th className={th + ' text-left'}>Product type</th><th className={th}>Units</th><th className={th}>Gross</th><th className={th}>Discounts</th><th className={th}>Returns</th><th className={th}>Net sales</th><th className={th}>Cost</th><th className={th}>Gross profit</th><th className={th}>Margin</th></tr></thead>
          <tbody>{Object.entries(v.types).sort((a, b) => b[1].net - a[1].net).map(([k, r]) => <tr key={k} className="border-t border-zinc-100"><td className={td + ' text-left'}>{k}</td><td className={td}>{r.units}</td><td className={td}>{cents(r.gross)}</td><td className={td}>{cents(r.discounts)}</td><td className={td}>{cents(r.returns)}</td><td className={td}>{cents(r.net)}</td><td className={td}>{cents(r.cogs)}</td><td className={td}>{cents(r.profit)}</td><td className={td}>{r.marginPct === null ? '-' : r.marginPct + '%'}</td></tr>)}</tbody>
        </table>
      </div>
      {v.types['Freehub bodies (included with hub)'] && <div className="text-[11px] text-zinc-500 -mt-4 mb-6">Freehub bodies (included with hub): the cost of freehub bodies included in a build; the sale is in the hub row.</div>}
      {v.monthOrders && (<div><h3 className="text-sm font-black uppercase text-zinc-700 mb-2">Orders in {MONTH[Number(month.slice(5)) - 1]} {year}</h3>
        <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Order</th><th className={th}>Date</th><th className={th}>Gross</th><th className={th}>Discounts</th><th className={th}>Shipping</th><th className={th}>Tax</th><th className={th}>Refunded</th></tr></thead>
          <tbody>{v.monthOrders.map((o) => <tr key={o.order} className="border-t border-zinc-100"><td className={td + ' text-left'}>{o.order}</td><td className={td}>{o.date}</td><td className={td}>{numMoney(o.gross)}</td><td className={td}>{numMoney(o.discounts)}</td><td className={td}>{numMoney(o.shipping)}</td><td className={td}>{numMoney(o.tax)}</td><td className={td}>{numMoney(o.refunded)}</td></tr>)}</tbody></table></div></div>)}
    </div>
  );
}

function Queue({ call, download, tick, setNote, onChange }) {
  const [v, setV] = useState(null);
  const [draft, setDraft] = useState({});   // group id -> { method, value, spokes, saveRule, scope, fromMonth }
  const [busy, setBusy] = useState('');
  const [f, setF] = useState({ vendor: '', type: '', hide: false });
  const [split, setSplit] = useState([]);   // product keys whose freehub choice is split out
  const [pre, setPre] = useState(null);     // CSV preview { csv, preview }
  const fileRef = useRef(null);
  const qs = useCallback(() => `view=queue&vendor=${encodeURIComponent(f.vendor)}&type=${encodeURIComponent(f.type)}&min=${f.hide ? 50 : 0}&split=${encodeURIComponent(split.join(','))}`, [f, split]);
  const load = useCallback(async () => { const { ok, data } = await call(qs()); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, qs, setNote]);
  useEffect(() => { load(); }, [load, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const d = (g) => ({ method: g.isI9Spokes ? 'per_spoke' : 'per_unit', value: '', spokes: '', saveRule: !!g.handle, scope: 'queue', fromMonth: g.firstMonth, ...(draft[g.id] || {}) });
  const set = (g, patch) => setDraft((x) => ({ ...x, [g.id]: { ...d(g), ...patch } }));
  const done = (data, text) => { setNote({ kind: 'ok', text }); load(); onChange(); return data; };
  const save = async (g, service) => {
    const fm = d(g); setBusy(g.id);
    const { data } = await call('', { action: 'set_group_cost', groupId: g.id, split, method: service ? 'per_unit' : fm.method, value: service ? '0' : fm.value, spokes: fm.spokes, saveRule: service ? !!g.handle : fm.saveRule && !!g.handle, scope: service ? 'queue' : fm.scope, fromMonth: fm.fromMonth, service: !!service });
    setBusy('');
    if (data.ok) { setDraft((x) => { const n = { ...x }; delete n[g.id]; return n; }); done(data, `Cost saved on ${data.updated} line${data.updated === 1 ? '' : 's'}${data.ruleId ? ' and kept as a rule for this product and choice (any freehub)' : ''}.`); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' });
  };
  const pickCsv = async (file) => { if (!file) return; const text = await file.text(); const { data } = await call('', { action: 'queue_csv', csv: text, confirm: false }); if (data.ok) setPre({ csv: text, preview: data }); else setNote({ kind: 'bad', text: data.error || 'Could not read that file.' }); };
  const confirmCsv = async () => { setBusy('csv'); const { data } = await call('', { action: 'queue_csv', csv: pre.csv, confirm: true }); setBusy(''); if (data.ok) { setPre(null); done(data, `${data.applied} group${data.applied === 1 ? '' : 's'} filled from the file (${data.lines} lines).${data.failed.length ? ' ' + data.failed.length + ' could not be applied: ' + data.failed[0].error : ''}`); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); };
  const p = v.progress;
  const toggleSplit = (g) => setSplit((s) => (s.includes(g.productKey) ? s.filter((x) => x !== g.productKey) : [...s, g.productKey]));
  const card = (g, service) => { const fm = d(g); return (   // called as a function (not a component) so typing in a box never loses focus
    <div className={`mb-3 p-4 bg-white rounded-2xl border-2 ${g.wide ? 'border-amber-300' : 'border-zinc-200'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-grow min-w-[260px]">
          <div className="font-black text-sm text-zinc-900">{g.title} <span className="text-zinc-400 font-bold text-[10px] uppercase ml-1">{g.vendor || ''}{g.reportType ? ' · ' + g.reportType : ''}</span></div>
          {!service && <div className="text-[12px] font-bold text-zinc-700">{g.label || 'no options'}{g.hadFreehub && !g.split ? ' / any freehub' : ''}{g.split ? ' (split by freehub)' : ''}</div>}
          <div className="text-[11px] text-zinc-500">{g.lines} line{g.lines === 1 ? '' : 's'} · {g.units} unit{g.units === 1 ? '' : 's'} · sales {cents(g.sales)} · price {g.priceLow === null ? '-' : g.priceLow === g.priceHigh ? cents(g.priceLow) : `${cents(g.priceLow)} to ${cents(g.priceHigh)}`} · guessed cost {cents(g.estUnit)} each · {Object.entries(g.reasons).map(([k, n]) => `${k} x${n}`).join(', ')}</div>
          {g.isI9Spokes && <div className="text-[11px] text-amber-700 font-bold">Industry Nine System spokes: the cost depends on the hub hole count. Type the cost per spoke and how many spokes each unit has.</div>}
        </div>
        {service ? <button disabled={!!busy} onClick={() => save(g, true)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>{busy === g.id ? 'Saving...' : 'No product cost ($0.00)'}</button> : (<>
          <select value={fm.method} onChange={(e) => set(g, { method: e.target.value })} className="p-2 rounded-lg border border-zinc-300 text-sm"><option value="per_unit">$ each</option><option value="per_spoke">$ per spoke</option><option value="percent">% of selling price</option></select>
          <input value={fm.value} onChange={(e) => set(g, { value: e.target.value })} placeholder={fm.method === 'percent' ? 'percent' : 'dollars'} className="w-24 p-2 rounded-lg border border-zinc-300 text-sm text-right" />
          {fm.method === 'per_spoke' && <input value={fm.spokes} onChange={(e) => set(g, { spokes: e.target.value })} placeholder="spokes each" className="w-24 p-2 rounded-lg border border-zinc-300 text-sm text-right" />}
          <button disabled={!!busy || !fm.value} onClick={() => save(g)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>{busy === g.id ? 'Saving...' : 'Save cost'}</button></>)}
      </div>
      {g.wide && <div className="mt-2 p-2 rounded-lg bg-amber-50 text-amber-900 text-[12px] font-bold">Prices in this group vary a lot; check before saving. <button className="underline" onClick={() => toggleSplit(g)}>{g.split ? 'Group the freehubs together again' : 'Split by freehub'}</button></div>}
      {service && <div className="mt-1 text-[11px] text-zinc-500">Your own labour is not a cost of goods (your accountant decides), so this is a one-click $0.00. It saves a rule for this product.</div>}
      {!service && <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-zinc-600">
        <label className="flex items-center gap-1"><input type="checkbox" disabled={!g.handle} checked={fm.saveRule && !!g.handle} onChange={(e) => set(g, { saveRule: e.target.checked })} /> save as a rule for this product and choice{!g.handle ? ' (custom item: not possible)' : ''}</label>
        <label className="flex items-center gap-1"><input type="radio" checked={fm.scope === 'queue'} onChange={() => set(g, { scope: 'queue' })} /> these lines only</label>
        <label className="flex items-center gap-1"><input type="radio" checked={fm.scope === 'all_from_month'} onChange={() => set(g, { scope: 'all_from_month' })} /> every line of this choice from <input value={fm.fromMonth || ''} onChange={(e) => set(g, { fromMonth: e.target.value })} className="w-20 p-1 rounded border border-zinc-300 text-right" placeholder="year-month" /> on (replaces costs already set)</label>
        <details><summary className="cursor-pointer font-black uppercase text-zinc-600">Variants inside ({g.variants.length})</summary><div className="mt-1">{g.variants.map((x) => <div key={x.title}>{x.title}: {x.lines} line{x.lines === 1 ? '' : 's'}, {x.units} unit{x.units === 1 ? '' : 's'}</div>)}</div></details>
      </div>}
    </div>); };
  return (
    <div>
      <div className="mb-3 p-4 rounded-2xl bg-white border-2 border-zinc-200 flex flex-wrap items-center gap-4">
        <div className="text-sm"><b>{p.done} of {p.total}</b> groups done, <b>{cents(p.stillSales)}</b> of sales still estimated. {v.totals.lines} line{v.totals.lines === 1 ? '' : 's'} in {v.groups.length + v.services.length} group{v.groups.length + v.services.length === 1 ? '' : 's'} shown. Their cost is guessed from the selling price (fallback margin {v.fallbackMarginPct}%) until you type a real one.{v.hiddenGroups ? ` ${v.hiddenGroups} small group${v.hiddenGroups === 1 ? '' : 's'} (${cents(v.hiddenSales)}) hidden.` : ''}</div>
        <div className="flex-grow" />
        <DownloadBtn onClick={() => download(qs() + '&csv=1')} label="Download queue as CSV" />
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { pickCsv(e.target.files[0]); e.target.value = ''; }} />
        <button onClick={() => fileRef.current && fileRef.current.click()} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Upload filled CSV</button>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-[12px] text-zinc-600">
        <select value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} className="p-2 rounded-lg border border-zinc-300 text-sm"><option value="">All vendors</option>{v.vendors.map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className="p-2 rounded-lg border border-zinc-300 text-sm"><option value="">All report types</option>{v.types.map((x) => <option key={x}>{x}</option>)}</select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={f.hide} onChange={(e) => setF({ ...f, hide: e.target.checked })} /> hide groups under $50 of sales</label>
      </div>
      {pre && (
        <div className="mb-4 p-4 bg-white rounded-2xl border-2 border-zinc-900">
          <div className="font-black text-sm mb-1">Preview of the filled file</div>
          <div className="text-[12px] text-zinc-700 mb-2"><b>{pre.preview.change.length}</b> group{pre.preview.change.length === 1 ? '' : 's'} will change ({cents(pre.preview.totalSales)} of sales), <b>{pre.preview.skipped}</b> row{pre.preview.skipped === 1 ? '' : 's'} skipped (nothing typed), <b className={pre.preview.errors.length ? 'text-red-700' : ''}>{pre.preview.errors.length}</b> with errors. Each changed group makes a rule and an audit entry.</div>
          {pre.preview.change.slice(0, 40).map((c) => <div key={c.groupId} className="text-[12px]">{c.product} · {c.choice || 'no options'}: {c.method === 'percent' ? c.value + '% of price' : '$' + c.value + ' each'} ({c.lines} line{c.lines === 1 ? '' : 's'}, {cents(c.sales)})</div>)}
          {pre.preview.errors.map((e) => <div key={e.row} className="text-[12px] text-red-700 font-bold">Row {e.row}: {e.message}</div>)}
          <div className="mt-3 flex gap-2"><button disabled={!!busy || !pre.preview.change.length} onClick={confirmCsv} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>{busy === 'csv' ? 'Saving...' : 'Confirm and save'}</button><button onClick={() => setPre(null)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Cancel</button></div>
        </div>)}
      {v.services.length > 0 && (<div className="mb-4"><h3 className="text-sm font-black uppercase text-zinc-700 mb-2">Services and labour ({v.services.length})</h3>{v.services.map((g) => <React.Fragment key={g.id}>{card(g, true)}</React.Fragment>)}</div>)}
      {v.groups.length === 0 && v.services.length === 0 && <div className="text-zinc-400 text-sm font-bold">Nothing to check. Every line has a cost.</div>}
      {v.groups.map((g) => <React.Fragment key={g.id}>{card(g, false)}</React.Fragment>)}
    </div>
  );
}

function Tax({ call, download, tick, setNote }) {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [v, setV] = useState(null);
  const [f, setF] = useState({ paidDate: '', period: '', amount: '', note: '' });
  const load = useCallback(async () => { const { ok, data } = await call(`view=tax&year=${year}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, year, setNote]);
  useEffect(() => { setV(null); load(); }, [load, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const T = v.ledger.total;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className="p-2 rounded-xl border border-zinc-300 text-sm font-bold">{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <DownloadBtn onClick={() => download(`view=tax&year=${year}&csv=1`)} />
      </div>
      <div className="mb-4 p-4 rounded-2xl bg-white border-2 border-zinc-200 grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Collected by LoamLabs (NY)</div><b>{cents(T.collected)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Refunded tax (NY)</div><b>{cents(T.refundedNy)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Payments made</div><b>{cents(T.paid)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Still owed to New York</div><b className="text-red-700">{cents(T.owedNy)}</b></div>
        <div><div className="text-[10px] font-black uppercase text-zinc-500">Shopify handles (other states)</div><b>{cents(T.withheld)}</b></div>
      </div>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-6">
        <table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Sales taxed</th><th className={th + ' text-left'}>Jurisdictions</th><th className={th}>Collected (NY)</th><th className={th}>Refunded</th><th className={th}>Paid</th><th className={th}>Owed to date</th><th className={th}>Shopify handles</th></tr></thead>
          <tbody>
            {v.ledger.rows.length === 0 && <tr><td colSpan={8} className="p-4 text-sm text-zinc-400 font-bold">No tax rows for {year} yet.</td></tr>}
            {v.ledger.rows.map((r) => (
              <tr key={r.month} className="border-t border-zinc-100 align-top"><td className={td + ' text-left font-black'}>{r.month}</td><td className={td}>{cents(r.taxableSales)}</td>
                <td className={tdWrap + ' text-[11px]'}>{r.jurisdictions.map((j) => <div key={j.jurisdiction + j.collectedBy} className={j.collectedBy === 'loamlabs' ? '' : 'text-zinc-400'}>{j.jurisdiction}: {cents(j.amount)}{j.collectedBy === 'loamlabs' ? '' : ' (Shopify handles)'}</div>)}</td>
                <td className={td}>{cents(r.collected)}</td><td className={td}>{cents(r.refundedNy)}</td><td className={td}>{cents(r.paid)}</td><td className={td + ' font-bold'}>{cents(r.owedToDate)}</td><td className={td + ' text-zinc-500'}>{cents(r.withheld)}</td></tr>))}
          </tbody></table>
      </div>
      <div className="text-[11px] text-zinc-500 mb-6">"Sales taxed" = items sold (after discounts) on orders that were charged New York tax. Tax for other states is collected and sent in by Shopify itself; it is shown for your records and is not part of what you owe New York. Quarters: {Object.entries(v.quarters).map(([q, x]) => `${q} ${cents(x.collected)}`).join(' · ') || 'none yet'}.</div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">Payments to New York</h3>
      <div className="p-4 bg-white rounded-2xl border-2 border-zinc-200 mb-3 flex flex-wrap items-end gap-2">
        <label className="text-[10px] font-black uppercase text-zinc-500">Date paid<input type="date" value={f.paidDate} onChange={(e) => setF({ ...f, paidDate: e.target.value })} className="block p-2 rounded-lg border border-zinc-300 text-sm font-normal" /></label>
        <label className="text-[10px] font-black uppercase text-zinc-500">Period<input value={f.period} onChange={(e) => setF({ ...f, period: e.target.value })} placeholder="2027-Q1" className="block w-28 p-2 rounded-lg border border-zinc-300 text-sm font-normal" /></label>
        <label className="text-[10px] font-black uppercase text-zinc-500">Amount<input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="0.00" className="block w-28 p-2 rounded-lg border border-zinc-300 text-sm font-normal text-right" /></label>
        <label className="text-[10px] font-black uppercase text-zinc-500 flex-grow">Note<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className="block w-full p-2 rounded-lg border border-zinc-300 text-sm font-normal" /></label>
        <button className={`${btn} bg-zinc-900 text-white border-zinc-900`} onClick={async () => { const { data } = await call('', { action: 'add_tax_payment', ...f }); if (data.ok) { setNote({ kind: 'ok', text: 'Payment saved.' }); setF({ paidDate: '', period: '', amount: '', note: '' }); load(); } else setNote({ kind: 'bad', text: data.error }); }}>Add payment</button>
      </div>
      {v.payments.map((p) => <div key={p.id} className="py-1 text-sm flex gap-4 border-b border-zinc-100 items-center"><span>{p.paid_date}</span>{p.period === 'to set' ? <PeriodBox id={p.id} call={call} onSaved={load} setNote={setNote} /> : <span>{p.period}</span>}<b>{numMoney(p.amount)}</b><span className="text-zinc-500 flex-grow">{p.note}</span><button className="text-[10px] font-black uppercase text-red-700" onClick={async () => { if (window.confirm('Remove this payment record?')) { await call('', { action: 'delete_tax_payment', id: p.id }); load(); } }}>Remove</button></div>)}
    </div>
  );
}

const KIND_LABEL = { product_id: 'Product number', handle: 'Handle', vendor_title: 'Vendor + title words', title: 'Title words (any product)', custom_title: 'Hand-typed line title' };

// Report types: which group each product or hand-typed line belongs to in the Books reports. Used ONLY here; the store's product type is never changed.
function ReportTypes({ call, download, tick, setNote, onChange }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [v, setV] = useState(null);
  const [pick, setPick] = useState({});   // unmapped key -> type typed
  const [edit, setEdit] = useState(null); // row being edited or added: { id?, match_kind, match_value, match_vendor, report_type, note }
  const load = useCallback(async () => { const { ok, data } = await call(`view=report_types&year=${year}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, year, setNote]);
  useEffect(() => { setV(null); load(); }, [load, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const save = async (row) => { const { data } = await call('', { action: 'save_report_type', ...row }); if (data.ok) { setNote({ kind: 'ok', text: 'Saved. The reports regroup at once.' }); setEdit(null); load(); onChange(); return true; } setNote({ kind: 'bad', text: data.error || 'That did not save.' }); return false; };
  const mapIt = async (g) => { const type = (pick[g.key] || '').trim(); if (!type) return; const ok = await save(g.productId ? { match_kind: 'product_id', match_value: String(g.productId), report_type: type } : { match_kind: 'custom_title', match_value: g.title, report_type: type }); if (ok) setPick((x) => { const n = { ...x }; delete n[g.key]; return n; }); };
  const field = 'p-1.5 rounded-lg border border-zinc-300 text-xs';
  return (
    <div>
      <datalist id="known-types">{v.knownTypes.map((t) => <option key={t} value={t} />)}</datalist>
      {v.missingTable && <div className="mb-4 p-3 rounded-xl text-sm font-bold bg-amber-50 text-amber-900 border border-amber-300">The Report types table does not exist yet. Run sql/books_002_report_types.sql once in Supabase (SQL Editor). Until then the reports use the store's own product types.</div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className="p-2 rounded-xl border border-zinc-300 text-sm font-bold">{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <DownloadBtn onClick={() => download(`view=report_types&year=${year}&csv=rules`)} label="Mapping CSV" />
        <DownloadBtn onClick={() => download(`view=report_types&year=${year}&csv=unmapped`)} label="Unmapped CSV" />
      </div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">Unmapped in {year}: {v.unmappedLines} line{v.unmappedLines === 1 ? '' : 's'}, {cents(v.unmappedSales)} of sales</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-6">
        <table className="w-full"><thead><tr><th className={th + ' text-left'}>Product or line</th><th className={th + ' text-left'}>Vendor</th><th className={th}>Lines</th><th className={th}>Units</th><th className={th}>Sales</th><th className={th + ' text-left'}>Report type</th><th className={th}></th></tr></thead>
          <tbody>
            {v.unmapped.length === 0 && <tr><td colSpan={7} className="p-4 text-sm text-zinc-400 font-bold">Nothing is unmapped. Every line has a report type.</td></tr>}
            {v.unmapped.map((g) => (
              <tr key={g.key} className="border-t border-zinc-100"><td className={tdWrap + ' font-bold'}>{g.title}{g.productId ? '' : ' (typed by hand)'}</td><td className={tdWrap}>{g.vendor || ''}</td><td className={td}>{g.lines}</td><td className={td}>{g.units}</td><td className={td}>{cents(g.sales)}</td>
                <td className={tdWrap}><input list="known-types" value={pick[g.key] || ''} onChange={(e) => setPick((x) => ({ ...x, [g.key]: e.target.value }))} placeholder="type or pick" className={field + ' w-56'} /></td>
                <td className={td}><button disabled={!(pick[g.key] || '').trim()} onClick={() => mapIt(g)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Map</button></td></tr>))}
          </tbody></table>
      </div>
      <div className="flex items-center gap-3 mb-2"><h3 className="text-sm font-black uppercase text-zinc-700">Mapping ({v.rules.length} rows)</h3>
        <button className={`${btn} bg-white text-zinc-700 border-zinc-300`} onClick={() => setEdit({ match_kind: 'product_id', match_value: '', match_vendor: '', report_type: '', note: '' })}>Add a row</button></div>
      {edit && (
        <div className="p-3 bg-white rounded-2xl border-2 border-zinc-300 mb-3 flex flex-wrap items-end gap-2">
          <label className="text-[10px] font-black uppercase text-zinc-500">Matches<select value={edit.match_kind} onChange={(e) => setEdit({ ...edit, match_kind: e.target.value })} className={field + ' block font-normal'}>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-[10px] font-black uppercase text-zinc-500">{edit.match_kind === 'product_id' ? 'Product number' : edit.match_kind === 'handle' ? 'Handle' : 'Title words'}<input value={edit.match_value} onChange={(e) => setEdit({ ...edit, match_value: e.target.value })} className={field + ' block w-56 font-normal'} /></label>
          {edit.match_kind === 'vendor_title' && <label className="text-[10px] font-black uppercase text-zinc-500">Vendor<input value={edit.match_vendor || ''} onChange={(e) => setEdit({ ...edit, match_vendor: e.target.value })} className={field + ' block w-36 font-normal'} /></label>}
          <label className="text-[10px] font-black uppercase text-zinc-500">Report type<input list="known-types" value={edit.report_type} onChange={(e) => setEdit({ ...edit, report_type: e.target.value })} className={field + ' block w-56 font-normal'} /></label>
          <label className="text-[10px] font-black uppercase text-zinc-500 flex-grow">Note<input value={edit.note || ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} className={field + ' block w-full font-normal'} /></label>
          <button className={`${btn} bg-zinc-900 text-white border-zinc-900`} onClick={() => save(edit)}>{edit.id ? 'Save row' : 'Add row'}</button>
          <button className={`${btn} bg-white text-zinc-600 border-zinc-300`} onClick={() => setEdit(null)}>Cancel</button>
        </div>)}
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200">
        <table className="w-full"><thead><tr><th className={th + ' text-left'}>Matches</th><th className={th + ' text-left'}>Value</th><th className={th + ' text-left'}>Report type</th><th className={th}>On</th><th className={th}>Lines {year}</th><th className={th}>Units</th><th className={th}>Sales {year}</th><th className={th + ' text-left'}>What it matches</th><th className={th}></th></tr></thead>
          <tbody>
            {v.rules.map((r) => (
              <tr key={r.id} className={`border-t border-zinc-100 align-top ${r.active ? '' : 'opacity-50'}`}><td className={tdWrap}>{KIND_LABEL[r.match_kind]}</td><td className={tdWrap}>{r.match_value}{r.match_vendor ? ' (' + r.match_vendor + ')' : ''}</td><td className={tdWrap + ' font-bold'}>{r.report_type}</td>
                <td className={td}><input type="checkbox" checked={r.active} onChange={async (e) => { await call('', { action: 'toggle_report_type', id: r.id, active: e.target.checked }); load(); onChange(); }} /></td>
                <td className={td}>{r.matches.lines}</td><td className={td}>{r.matches.units}</td><td className={td}>{cents(r.matches.sales)}</td>
                <td className={tdWrap + ' text-[11px] text-zinc-600'}>{r.matches.products.join(', ') || (r.note || 'no lines this year')}</td>
                <td className={td}><button className="text-[10px] font-black uppercase text-zinc-700" onClick={() => setEdit({ id: r.id, match_kind: r.match_kind, match_value: r.match_value, match_vendor: r.match_vendor || '', report_type: r.report_type, note: r.note || '', active: r.active })}>Edit</button></td></tr>))}
          </tbody></table>
      </div>
      <div className="mt-3 text-[11px] text-zinc-500">A line's report type is the first matching row (product number, then handle, then vendor + title words, then hand-typed title), else the store's own product type, else Unmapped. Editing a row regroups all history at once; nothing is sent to Shopify.</div>
    </div>
  );
}

// a payment made from a bank line starts with the period "to set"; Jerry types it here (for example 2027-Q1)
function PeriodBox({ id, call, onSaved, setNote }) {
  const [val, setVal] = useState('');
  return (<span className="flex items-center gap-1"><input value={val} onChange={(e) => setVal(e.target.value)} placeholder="period, e.g. 2026-Q1" className="w-36 p-1 rounded border border-amber-400 text-xs" /><button className="text-[10px] font-black uppercase text-zinc-700" onClick={async () => { const { data } = await call('', { action: 'tax_payment_period', id, period: val }); if (data.ok) { setNote({ kind: 'ok', text: 'Period saved.' }); onSaved(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' }); }}>Set</button></span>);
}

function Tests({ call, download, tick }) {
  const [v, setV] = useState(null);
  useEffect(() => { (async () => { const { ok, data } = await call('view=tests'); if (ok) setV(data); })(); }, [call, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  return (
    <div>
      <div className="mb-3 flex items-center gap-3"><div className="text-sm text-zinc-700">These orders are left out of every total. Test orders (discount code "test", order numbers #1457 to #1460, tag "test") and cancelled or voided orders. A cancelled order where you kept some money is counted for the amount kept and shown here too.</div><DownloadBtn onClick={() => download('view=tests&csv=1')} /></div>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Order</th><th className={th}>Date</th><th className={th}>Total</th><th className={th + ' text-left'}>Why it is left out</th></tr></thead>
        <tbody>{v.orders.length === 0 && <tr><td colSpan={4} className="p-4 text-sm text-zinc-400 font-bold">None.</td></tr>}{v.orders.map((o) => <tr key={o.order} className="border-t border-zinc-100"><td className={td + ' text-left'}>{o.order}</td><td className={td}>{o.date}</td><td className={td}>{numMoney(o.total)}</td><td className={tdWrap}>{o.why}{o.counted ? ' (this order is in the totals for the amount kept)' : ''}</td></tr>)}</tbody></table></div>
    </div>
  );
}
