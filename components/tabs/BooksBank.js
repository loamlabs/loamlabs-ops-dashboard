import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Download, Upload } from 'lucide-react';

// Books tab, statements part: upload bank and card statements, work through the Review queue, see Bank lines, Moves and Spending by category.
// Only the last 4 digits of an account, the date, a short description and the amount are kept. The uploaded PDF is read in memory and thrown away.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const numMoney = (s) => cents(Math.round(Number(s || 0) * 100));
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const btn = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-right align-bottom';
const td = 'px-1.5 py-1.5 text-xs text-right tabular-nums whitespace-nowrap';
const tdWrap = 'px-1.5 py-1.5 text-xs text-left align-top';
const FLAG_LABEL = { business: 'Business expense', cost_of_goods: 'Cost of goods', personal: 'Personal (not business)', owner_transfer: 'Owner transfer', card_payment: 'Card payment (own card)', payout: 'Shopify payout', review: 'Needs review' };
const field = 'p-1.5 rounded-lg border border-zinc-300 text-xs';

function DownloadBtn({ onClick, label = 'CSV' }) { return <button onClick={onClick} className={`${btn} bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1`}><Download size={11} /> {label}</button>; }
const readB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('Could not read the file.')); r.readAsDataURL(file); });
const Recon = ({ r }) => (r.none ? <span className="font-black text-zinc-500">n/a</span> : r.ok ? <span className="font-black text-green-700">GREEN</span> : <span className="font-black text-red-700">RED</span>);

export function Statements({ call, download, tick, setNote, onChange }) {
  const [v, setV] = useState(null);
  const [account, setAccount] = useState('3007');
  const [items, setItems] = useState([]);   // { id, name, file, status: 'reading'|'ready'|'error'|'saved', preview, error, result }
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const load = useCallback(async () => { const { ok, data } = await call('view=statements'); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, setNote]);
  useEffect(() => { load(); }, [load, tick]);

  const send = async (it, action, extra = {}) => call('', { action, account, fileName: it.name, dataBase64: await readB64(it.file), ...extra });
  const choose = async (fileList) => {
    const list = [...fileList].map((f, i) => ({ id: Date.now() + i, name: f.name, file: f, status: 'reading' }));
    setItems((x) => [...x, ...list]);
    for (const it of list) {
      try { const { ok, data } = await send(it, 'stm_preview'); setItems((x) => x.map((y) => (y.id === it.id ? (ok && data.ok ? { ...y, status: 'ready', preview: data } : { ...y, status: 'error', error: data.error || 'Could not read this file.' }) : y))); }
      catch (e) { setItems((x) => x.map((y) => (y.id === it.id ? { ...y, status: 'error', error: e.message } : y))); }
    }
  };
  const save = async (it, saveAnyway) => {
    setBusy(true);
    try { const { data } = await send(it, 'stm_save', { saveAnyway }); setItems((x) => x.map((y) => (y.id === it.id ? (data.ok ? { ...y, status: 'saved', result: data } : { ...y, status: 'ready', error: data.error }) : y))); if (data.ok) { load(); onChange(); } }
    finally { setBusy(false); }
  };
  const saveAllGreen = async () => { for (const it of items.filter((y) => y.status === 'ready' && y.preview.reconciliation.ok && !y.preview.alreadyImported)) await save(it, false); };
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const greens = items.filter((y) => y.status === 'ready' && y.preview.reconciliation.ok && !y.preview.alreadyImported).length;
  return (
    <div>
      <div className="p-4 bg-white rounded-2xl border-2 border-zinc-200 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-[10px] font-black uppercase text-zinc-500">Account (needed for a CSV)
            <select value={account} onChange={(e) => setAccount(e.target.value)} className={field + ' block font-normal'}>{v.accounts.map((a) => <option key={a.last4} value={a.last4}>{a.name} ending {a.last4}</option>)}</select></label>
          <input ref={input} type="file" multiple accept=".pdf,.csv,application/pdf,text/csv" className="hidden" onChange={(e) => { choose(e.target.files); e.target.value = ''; }} />
          <button onClick={() => input.current && input.current.click()} className={`${btn} bg-zinc-900 text-white border-zinc-900 inline-flex items-center gap-2`}><Upload size={12} /> Choose statements</button>
          {greens > 0 && <button disabled={busy} onClick={saveAllGreen} className={`${btn} bg-green-700 text-white border-green-700`}>Save all {greens} green</button>}
          {items.length > 0 && <button onClick={() => setItems([])} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Clear list</button>}
        </div>
        <div className="mt-2 text-[11px] text-zinc-500">Card 3007: the CSV download or the PDF. Chase checking and old card 3576: the PDF statements. Every file is checked first (opening balance + lines = closing balance) and nothing is saved until you press Save. A file that was imported before, or lines that are already there, are skipped.</div>
      </div>
      {items.map((it) => (
        <div key={it.id} className="mb-3 p-4 bg-white rounded-2xl border-2 border-zinc-200">
          <div className="flex flex-wrap items-center gap-3">
            <div className="font-black text-sm text-zinc-900 flex-grow min-w-[240px]">{it.name}</div>
            {it.status === 'reading' && <span className="text-xs text-zinc-500 font-bold">Reading...</span>}
            {it.status === 'error' && <span className="text-xs text-red-700 font-bold">{it.error}</span>}
            {it.status === 'saved' && <span className="text-xs text-green-700 font-bold">{it.result.alreadyImported ? it.result.message : `Saved: ${it.result.newLines} new, ${it.result.skippedLines} skipped (already there). ${it.result.matched} filed by a rule, ${it.result.inReview} to review.`}</span>}
            {it.status === 'ready' && it.preview && (<>
              <span className="text-xs text-zinc-600">{it.preview.kind.replace('_', ' ')} ending {it.preview.accountLast4} · {it.preview.periodStart} to {it.preview.periodEnd} · {it.preview.lineCount} lines · in {cents(it.preview.totalIn)} · out {cents(it.preview.totalOut)}</span>
              <span className="text-xs"><Recon r={it.preview.reconciliation} /></span>
              <span className="text-xs text-zinc-600">{it.preview.alreadyImported ? 'already imported' : `${it.preview.newLines} new, ${it.preview.skippedLines} already there`}</span>
              {!it.preview.alreadyImported && it.preview.reconciliation.ok && <button disabled={busy} onClick={() => save(it, false)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Save</button>}
              {!it.preview.alreadyImported && !it.preview.reconciliation.ok && <button disabled={busy} onClick={() => { if (window.confirm('The balances do not agree, so a line may be missing. Save anyway?')) save(it, true); }} className={`${btn} bg-red-700 text-white border-red-700`}>Save anyway</button>}
            </>)}
          </div>
          {it.error && it.status === 'ready' && <div className="mt-2 text-xs text-red-700 font-bold">{it.error}</div>}
          {it.status === 'ready' && it.preview && !it.preview.reconciliation.ok && <div className="mt-2 p-2 rounded-lg bg-red-50 text-red-900 text-xs font-bold">RED: {it.preview.reconciliation.note}. A line is probably missing, so the file is not saved.</div>}
          {it.status === 'ready' && it.preview && it.preview.reconciliation.none && <div className="mt-2 text-[11px] text-zinc-500">{it.preview.reconciliation.note}</div>}
          {it.status === 'ready' && it.preview && (
            <details className="mt-2"><summary className="text-[11px] font-black uppercase text-zinc-600 cursor-pointer">Lines ({it.preview.lines.length})</summary>
              <div className="overflow-x-auto mt-2"><table className="w-full"><tbody>{it.preview.lines.map((l, i) => <tr key={i} className={`border-t border-zinc-100 ${l.duplicate ? 'opacity-40' : ''}`}><td className={tdWrap + ' whitespace-nowrap'}>{l.date}</td><td className={tdWrap}>{l.description}</td><td className={td}>{cents(l.cents)}</td><td className={td}>{l.duplicate ? 'already there' : 'new'}</td></tr>)}</tbody></table></div></details>)}
        </div>))}
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2 mt-6">Statements imported ({v.files.length})</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200">
        <table className="w-full"><thead><tr><th className={th + ' text-left'}>File</th><th className={th}>Account</th><th className={th + ' text-left'}>Period</th><th className={th}>Lines</th><th className={th}>New</th><th className={th}>Skipped</th><th className={th}>Check</th><th className={th + ' text-left'}>Imported</th></tr></thead>
          <tbody>
            {v.files.length === 0 && <tr><td colSpan={8} className="p-4 text-sm text-zinc-400 font-bold">Nothing imported yet.</td></tr>}
            {v.files.map((f) => <tr key={f.id} className="border-t border-zinc-100"><td className={tdWrap}>{f.file_name}</td><td className={td}>{f.account_last4}</td><td className={tdWrap + ' whitespace-nowrap'}>{f.period_start} to {f.period_end}</td><td className={td}>{f.line_count}</td><td className={td}>{f.new_lines}</td><td className={td}>{f.skipped_lines}</td><td className={td}>{f.recon_ok ? <span className="font-black text-green-700">GREEN</span> : <span className="font-black text-red-700" title={f.recon_note}>RED (saved anyway)</span>}</td><td className={tdWrap + ' whitespace-nowrap'}>{String(f.imported_at).slice(0, 10)}</td></tr>)}
          </tbody></table>
      </div>
    </div>
  );
}

export function Review({ call, download, tick, setNote, onChange }) {
  const [v, setV] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => { const { ok, data } = await call('view=review'); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, setNote]);
  useEffect(() => { load(); }, [load, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const d = (g) => ({ flag: 'business', category_id: '', vendor: '', always: true, ...(draft[g.key] || {}) });
  const set = (g, p) => setDraft((x) => ({ ...x, [g.key]: { ...d(g), ...p } }));
  const apply = async (g) => {
    const f = d(g); setBusy(g.key);
    const { data } = await call('', { action: 'review_resolve', key: g.key, flag: f.flag, category_id: f.category_id || null, vendor: f.vendor || g.key, always: f.always });
    setBusy('');
    if (data.ok) { setNote({ kind: 'ok', text: `${data.updated} line${data.updated === 1 ? '' : 's'} filed${data.ruleId ? `; the rule was saved and ${data.followed} other line${data.followed === 1 ? '' : 's'} followed it` : ''}.` }); load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' });
  };
  const r = v.review;
  return (
    <div>
      <div className="mb-3 p-4 rounded-2xl bg-white border-2 border-zinc-200 flex flex-wrap items-center gap-4">
        <div className="text-sm"><b>{r.lines}</b> line{r.lines === 1 ? '' : 's'} in <b>{r.groups.length}</b> vendor group{r.groups.length === 1 ? '' : 's'} still need a decision: <b>{cents(r.spent)}</b> spent{r.cents !== -r.spent ? `, ${cents(r.cents)} net` : ''}. Pick what each vendor is once, tick "always", and every matching line (past and future) files itself.</div>
        <div className="flex-grow" /><DownloadBtn onClick={() => download('view=review&csv=1')} />
      </div>
      {r.groups.length === 0 && <div className="text-zinc-400 text-sm font-bold">Nothing to review.</div>}
      {r.groups.map((g) => { const f = d(g); return (
        <div key={g.key} className="mb-2 p-3 bg-white rounded-2xl border-2 border-zinc-200">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex-grow min-w-[260px]">
              <div className="font-black text-sm text-zinc-900">{g.key} <span className="text-zinc-400 font-bold text-[10px] uppercase ml-1">card/acct {g.accounts.join(', ')}</span></div>
              <div className="text-[11px] text-zinc-500">{g.lines} line{g.lines === 1 ? '' : 's'} · {g.first} to {g.last} · net {cents(g.cents)} · e.g. {g.sample}</div>
              {g.note && <div className="text-[11px] text-amber-700 font-bold">{g.note}</div>}
            </div>
            <select value={f.flag} onChange={(e) => set(g, { flag: e.target.value })} className={field}>{v.flags.map((x) => <option key={x} value={x}>{FLAG_LABEL[x]}</option>)}</select>
            {(f.flag === 'business' || f.flag === 'cost_of_goods') && <select value={f.category_id} onChange={(e) => set(g, { category_id: e.target.value })} className={field + ' w-56'}><option value="">Schedule C category...</option>{v.categories.filter((c) => c.kind !== 'not_pl').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
            <input value={f.vendor} onChange={(e) => set(g, { vendor: e.target.value })} placeholder="vendor name" className={field + ' w-40'} />
            <label className="flex items-center gap-1 text-[11px] text-zinc-600"><input type="checkbox" checked={f.always} onChange={(e) => set(g, { always: e.target.checked })} /> always do this for this vendor</label>
            <button disabled={!!busy} onClick={() => apply(g)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>{busy === g.key ? 'Saving...' : 'File it'}</button>
          </div>
        </div>); })}
    </div>
  );
}

export function BankLines({ call, download, tick, setNote, onChange }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [f, setF] = useState({ account: '', month: '', flag: '', status: '', q: '' });
  const [moves, setMoves] = useState(false);
  const [v, setV] = useState(null);
  const qs = () => Object.entries(f).filter(([, x]) => x).map(([k, x]) => `${k}=${encodeURIComponent(x)}`).join('&');
  const load = useCallback(async () => { const { ok, data } = await call(`view=${moves ? 'moves' : 'bank_lines'}&year=${year}&${qs()}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, year, f, moves, setNote]); // eslint-disable-line
  useEffect(() => { setV(null); load(); }, [load, tick]);
  const catName = (id, cats) => ((cats || []).find((c) => String(c.id) === String(id)) || {}).name || '';
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className={field + ' font-bold'}>{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <button onClick={() => setMoves(false)} className={`${btn} ${!moves ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-700 border-zinc-300'}`}>All lines</button>
        <button onClick={() => setMoves(true)} className={`${btn} ${moves ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-700 border-zinc-300'}`}>Moves (not income, not expenses)</button>
        {!moves && <>
          <select value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })} className={field}><option value="">All accounts</option><option value="4924">Checking 4924</option><option value="3007">Card 3007</option><option value="3576">Old card 3576</option></select>
          <select value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} className={field}><option value="">All months</option>{MONTH.map((m, i) => <option key={m} value={`${year}-${String(i + 1).padStart(2, '0')}`}>{m}</option>)}</select>
          <select value={f.flag} onChange={(e) => setF({ ...f, flag: e.target.value })} className={field}><option value="">All flags</option>{Object.entries(FLAG_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} className={field}><option value="">All statuses</option><option value="auto">Filed by a rule</option><option value="confirmed">Confirmed by you</option><option value="review">Needs review</option></select>
          <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="search text" className={field + ' w-36'} /></>}
        <DownloadBtn onClick={() => download(`view=${moves ? 'moves' : 'bank_lines'}&year=${year}&${qs()}&csv=1`)} />
      </div>
      {!v ? <div className="text-zinc-400 text-sm font-bold">Loading...</div> : moves ? (
        <div>
          <div className="mb-3 p-3 bg-white rounded-2xl border-2 border-zinc-200 text-sm flex flex-wrap gap-6">{Object.entries(v.totals).map(([k, c]) => <div key={k}><div className="text-[10px] font-black uppercase text-zinc-500">{FLAG_LABEL[k]}</div><b>{cents(c)}</b></div>)}</div>
          <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th}>Account</th><th className={th + ' text-left'}>Description</th><th className={th}>Amount</th><th className={th + ' text-left'}>What</th></tr></thead>
            <tbody>{v.lines.length === 0 && <tr><td colSpan={5} className="p-4 text-sm text-zinc-400 font-bold">None.</td></tr>}{v.lines.map((l, i) => <tr key={i} className="border-t border-zinc-100"><td className={tdWrap + ' whitespace-nowrap'}>{l.date}</td><td className={td}>{l.account}</td><td className={tdWrap}>{l.description}</td><td className={td}>{numMoney(l.amount)}</td><td className={tdWrap}>{FLAG_LABEL[l.flag]}</td></tr>)}</tbody></table></div>
        </div>
      ) : (
        <div>
          <div className="text-[11px] text-zinc-500 mb-2">{v.count} line{v.count === 1 ? '' : 's'}{v.truncated ? ' (the first 1000 are shown; the CSV has all)' : ''}</div>
          <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th}>Acct</th><th className={th + ' text-left'}>Description</th><th className={th}>Amount</th><th className={th + ' text-left'}>Vendor</th><th className={th + ' text-left'}>Category</th><th className={th + ' text-left'}>Flag</th><th className={th + ' text-left'}>Status</th></tr></thead>
            <tbody>{v.lines.map((l) => <tr key={l.id} className="border-t border-zinc-100"><td className={tdWrap + ' whitespace-nowrap'}>{l.date}</td><td className={td}>{l.account}</td><td className={tdWrap}>{l.description}</td><td className={td}>{numMoney(l.amount)}</td><td className={tdWrap}>{l.vendor || ''}</td><td className={tdWrap}>{catName(l.category_id, v.categories)}</td><td className={tdWrap}>{FLAG_LABEL[l.flag]}</td><td className={tdWrap}>{l.status === 'auto' ? 'rule' : l.status === 'confirmed' ? 'confirmed' : 'review'}</td></tr>)}</tbody></table></div>
        </div>)}
    </div>
  );
}

export function Spending({ call, download, tick, setNote }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [v, setV] = useState(null);
  useEffect(() => { let alive = true; setV(null); (async () => { const { ok, data } = await call(`view=spending&year=${year}`); if (!alive) return; if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); })(); return () => { alive = false; }; }, [call, year, tick, setNote]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const s = v.spending;
  const Table = ({ title, rows, total }) => (
    <div className="mb-6"><h3 className="text-sm font-black uppercase text-zinc-700 mb-2">{title}</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Category</th>{s.months.map((m, i) => <th key={m} className={th}>{MONTH[i]}</th>)}<th className={th}>Year</th></tr></thead>
        <tbody>{rows.length === 0 && <tr><td colSpan={14} className="p-4 text-sm text-zinc-400 font-bold">Nothing filed yet.</td></tr>}
          {rows.map((r) => <tr key={r.category} className="border-t border-zinc-100"><td className={tdWrap}>{r.category}</td>{s.months.map((m) => <td key={m} className={td}>{r.cells[m] ? cents(r.cells[m]) : ''}</td>)}<td className={td + ' font-bold'}>{cents(r.total)}</td></tr>)}
          <tr className="border-t-2 border-zinc-300 bg-zinc-50 font-black"><td className={tdWrap}>Total</td>{s.months.map((m) => <td key={m} className={td}>{total.cells[m] ? cents(total.cells[m]) : ''}</td>)}<td className={td}>{cents(total.total)}</td></tr></tbody></table></div></div>);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <select value={year} onChange={(e) => setYear(e.target.value)} className={field + ' font-bold'}>{[0, 1, 2].map((i) => <option key={i}>{new Date().getFullYear() + 1 - i}</option>)}</select>
        <DownloadBtn onClick={() => download(`view=spending&year=${year}&csv=1`)} />
      </div>
      <Table title="Expenses by Schedule C category (business lines only)" rows={s.expenses} total={s.expensesTotal} />
      <Table title="Cost of goods purchases (shown apart from expenses)" rows={s.cogs} total={s.cogsTotal} />
      <div className="text-[11px] text-zinc-500 mb-6">Spending is shown as a positive number; a refund or credit reduces it. Owner transfers, payments between your own cards and Shopify payouts are not here (see Bank lines, Moves). Lines still in Review are not counted until they are filed.</div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">Checking deposits from Shopify by month{v.payouts.shopifyRead ? ' next to the payouts Shopify reports' : ''}</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-2"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Deposited in checking</th>{v.payouts.shopifyRead && <th className={th}>Shopify payouts</th>}{v.payouts.shopifyRead && <th className={th}>Difference</th>}</tr></thead>
        <tbody>{v.payouts.rows.map((r, i) => <tr key={r.month} className="border-t border-zinc-100"><td className={tdWrap}>{MONTH[i]}</td><td className={td}>{cents(r.bank)}</td>{v.payouts.shopifyRead && <td className={td}>{cents(r.shopify)}</td>}{v.payouts.shopifyRead && <td className={td}>{cents(r.bank - r.shopify)}</td>}</tr>)}</tbody></table></div>
      {!v.payouts.shopifyRead && <div className="text-[11px] text-zinc-500">The Shopify payouts are not readable yet (the app needs the Payments account permission), so only the bank side is shown.</div>}
    </div>
  );
}
