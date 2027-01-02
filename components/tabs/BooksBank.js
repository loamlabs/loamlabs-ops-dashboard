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
const FLAG_LABEL = { business: 'Business expense', cost_of_goods: 'Cost of goods', personal: 'Personal (not business)', owner_transfer: 'Owner transfer', card_payment: 'Card payment (own card)', payout: 'Shopify payout', sales_tax_payment: 'Sales tax payment', sales_tax_refund: 'Sales tax refund', amazon_payout: 'Amazon sales payout', service_income: 'Service income', review: 'Needs review' };
// the same flags worded for money coming IN
const FLAG_LABEL_IN = { review: 'Other income / not sure (leave in review)', service_income: 'Service income (not Shopify or Amazon sales)', amazon_payout: 'Amazon sales payout (my Amazon seller sales)', business: 'Refund of a business purchase (reduces that category)', cost_of_goods: 'Refund of cost of goods (reduces it)', payout: 'Shopify payout', owner_transfer: 'Owner contribution', card_payment: 'Card payment / move', sales_tax_refund: 'Sales tax refund', personal: 'Personal (not business)' };
const OUTC = 'text-red-700', INC = 'text-green-700';
const outCell = (a) => (Number(a) < 0 ? <span className={OUTC}>{numMoney(-Number(a))}</span> : '');
const inCell = (a) => (Number(a) >= 0 ? <span className={INC}>{numMoney(a)}</span> : '');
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

export function Review({ call, download, tick, setNote, onChange, onGoto }) {
  const [v, setV] = useState(null);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => { const { ok, data } = await call('view=review'); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, setNote]);
  useEffect(() => { load(); }, [load, tick]);
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const d = (g) => ({ flag: g.direction === 'in' ? 'review' : 'business', category_id: '', vendor: '', always: true, ...(draft[g.id] || {}) });
  const set = (g, p) => setDraft((x) => ({ ...x, [g.id]: { ...d(g), ...p } }));
  const apply = async (g) => {
    const f = d(g); setBusy(g.id);
    const { data } = await call('', { action: 'review_resolve', key: g.key, direction: g.direction, flag: f.flag, category_id: f.category_id || null, vendor: f.vendor || g.key, always: f.always });
    setBusy('');
    if (data.ok) { setNote({ kind: 'ok', text: `${data.updated} line${data.updated === 1 ? '' : 's'} filed${data.ruleId ? `; the rule was saved (money ${g.direction === 'in' ? 'in' : 'out'} only) and ${data.followed} other line${data.followed === 1 ? '' : 's'} followed it` : ''}${data.taxPayments ? '; a sales tax payment row was made' : ''}.` }); load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not save.' });
  };
  const recheck = async () => { const { data } = await call('', { action: 'reapply_rules' }); if (data.ok) { setNote({ kind: 'ok', text: `Rules checked again: ${data.changed} line${data.changed === 1 ? '' : 's'} moved out of Review.` }); load(); onChange(); } else setNote({ kind: 'bad', text: data.error || 'That did not work.' }); };
  const r = v.review;
  return (
    <div>
      <div className="mb-3 p-4 rounded-2xl bg-white border-2 border-zinc-200 flex flex-wrap items-center gap-4">
        <div className="text-sm"><b>{r.lines}</b> line{r.lines === 1 ? '' : 's'} in <b>{r.groups.length}</b> card{r.groups.length === 1 ? '' : 's'} still need a decision. <span className={OUTC + ' font-bold'}>Money out (debits): {r.outLines} line{r.outLines === 1 ? '' : 's'}, {cents(r.out)}</span> · <span className={INC + ' font-bold'}>Money in (credits): {r.inLines} line{r.inLines === 1 ? '' : 's'}, {cents(r.in)}</span> · net {cents(r.cents)}. One card is money out OR money in, never both. Pick once, tick "always", and every matching line (past and future) files itself.</div>
        <div className="flex-grow" />
        <button onClick={recheck} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Re-check rules</button>
        <button onClick={() => onGoto && onGoto('filed')} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>All filed lines</button>
        <DownloadBtn onClick={() => download('view=review&csv=1')} />
      </div>
      {r.groups.length === 0 && <div className="text-zinc-400 text-sm font-bold">Nothing to review.</div>}
      {r.groups.map((g) => { const f = d(g); const inn = g.direction === 'in'; const flags = inn ? v.flagsIn : v.flagsOut; const label = (x) => (inn ? FLAG_LABEL_IN[x] : FLAG_LABEL[x]) || x; return (
        <div key={g.id} className={`mb-2 p-3 bg-white rounded-2xl border-2 ${inn ? 'border-green-200' : 'border-red-200'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`shrink-0 px-2 py-1 rounded-lg text-[10px] font-black text-white ${inn ? 'bg-green-700' : 'bg-red-700'}`}>{inn ? 'IN' : 'OUT'}</span>
            <div className="flex-grow min-w-[260px]">
              <div className="font-black text-sm text-zinc-900">{g.key} <span className="text-zinc-400 font-bold text-[10px] uppercase ml-1">card/acct {g.accounts.join(', ')}</span></div>
              <div className="text-[11px]">
                {g.outLines > 0 && <span className={OUTC + ' font-bold mr-3'}>Money out (debits): {g.outLines} line{g.outLines === 1 ? '' : 's'}, {cents(g.out)}</span>}
                {g.inLines > 0 && <span className={INC + ' font-bold mr-3'}>Money in (credits): {g.inLines} line{g.inLines === 1 ? '' : 's'}, {cents(g.in)}</span>}
                <span className="text-zinc-500">net {cents(g.cents)} · {g.first} to {g.last} · e.g. {g.sample}</span>
              </div>
              {g.suggestion && <div className="text-[11px] text-zinc-400">Suggested: {g.suggestion.text}.{g.suggestion.flag && flags.includes(g.suggestion.flag) ? <button className="ml-2 underline" onClick={() => set(g, { flag: g.suggestion.flag })}>use it</button> : null}</div>}
              {g.note && <div className="text-[11px] text-amber-700 font-bold">{g.note}</div>}
            </div>
            <select value={f.flag} onChange={(e) => set(g, { flag: e.target.value })} className={field}>{flags.map((x) => <option key={x} value={x}>{label(x)}</option>)}</select>
            {(f.flag === 'business' || f.flag === 'cost_of_goods') && <select value={f.category_id} onChange={(e) => set(g, { category_id: e.target.value })} className={field + ' w-56'}><option value="">Schedule C category...</option>{v.categories.filter((c) => c.kind !== 'not_pl').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
            <input value={f.vendor} onChange={(e) => set(g, { vendor: e.target.value })} placeholder="vendor name" className={field + ' w-40'} />
            <label className="flex items-center gap-1 text-[11px] text-zinc-600"><input type="checkbox" checked={f.always} onChange={(e) => set(g, { always: e.target.checked })} /> always do this for this vendor ({inn ? 'money in' : 'money out'})</label>
            <button disabled={!!busy || f.flag === 'review'} onClick={() => apply(g)} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>{busy === g.id ? 'Saving...' : 'File it'}</button>
          </div>
        </div>); })}
    </div>
  );
}

const DIR_OPTS = [['both', 'Money out and in'], ['out', 'Money out only'], ['in', 'Money in only']];
const TotalsBar = ({ t }) => (<div className="mb-2 text-[12px]"><span className={OUTC + ' font-bold mr-4'}>Money out: {t.outLines} line{t.outLines === 1 ? '' : 's'}, {numMoney(t.out / 100)}</span><span className={INC + ' font-bold mr-4'}>Money in: {t.inLines} line{t.inLines === 1 ? '' : 's'}, {numMoney(t.in / 100)}</span><span className="text-zinc-600">net {numMoney(t.net / 100)}</span></div>);

export function BankLines({ call, download, tick, setNote, onChange, onGoto }) {
  const [year, setYear] = useState(String(new Date().getFullYear() - 1));
  const [f, setF] = useState({ account: '', month: '', flag: '', status: '', q: '', dir: 'both' });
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
        <button onClick={() => onGoto && onGoto('filed')} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>All filed lines (edit)</button>
        {!moves && <>
          <select value={f.dir} onChange={(e) => setF({ ...f, dir: e.target.value })} className={field}>{DIR_OPTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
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
          <TotalsBar t={v.directionTotals} />
          <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th}>Account</th><th className={th + ' text-left'}>Description</th><th className={th}>Money out</th><th className={th}>Money in</th><th className={th + ' text-left'}>What</th></tr></thead>
            <tbody>{v.lines.length === 0 && <tr><td colSpan={6} className="p-4 text-sm text-zinc-400 font-bold">None.</td></tr>}{v.lines.map((l, i) => <tr key={i} className="border-t border-zinc-100"><td className={tdWrap + ' whitespace-nowrap'}>{l.date}</td><td className={td}>{l.account}</td><td className={tdWrap}>{l.description}</td><td className={td}>{outCell(l.amount)}</td><td className={td}>{inCell(l.amount)}</td><td className={tdWrap}>{FLAG_LABEL[l.flag]}</td></tr>)}</tbody></table></div>
        </div>
      ) : (
        <div>
          <TotalsBar t={v.totals} />
          <div className="text-[11px] text-zinc-500 mb-2">{v.count} line{v.count === 1 ? '' : 's'}{v.truncated ? ' (the first 1000 are shown; the CSV has all)' : ''}</div>
          <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Date</th><th className={th}>Acct</th><th className={th + ' text-left'}>Description</th><th className={th}>Money out</th><th className={th}>Money in</th><th className={th + ' text-left'}>Vendor</th><th className={th + ' text-left'}>Category</th><th className={th + ' text-left'}>Flag</th><th className={th + ' text-left'}>Status</th></tr></thead>
            <tbody>{v.lines.map((l) => <tr key={l.id} className="border-t border-zinc-100"><td className={tdWrap + ' whitespace-nowrap'}>{l.date}</td><td className={td}>{l.account}</td><td className={tdWrap}>{l.description}</td><td className={td}>{outCell(l.amount)}</td><td className={td}>{inCell(l.amount)}</td><td className={tdWrap}>{l.vendor || ''}</td><td className={tdWrap}>{catName(l.category_id, v.categories)}</td><td className={tdWrap}>{FLAG_LABEL[l.flag]}</td><td className={tdWrap}>{l.status === 'auto' ? 'rule' : l.status === 'confirmed' ? 'by hand' : 'review'}</td></tr>)}</tbody></table></div>
        </div>)}
    </div>
  );
}

// All filed lines: every line that already has a decision (by a rule or by hand), newest first. Edit one, or tick several and change them together.
export function FiledLines({ call, download, tick, setNote, onChange, onGoto }) {
  const [f, setF] = useState({ q: '', account: '', month: '', flag: '', category: '', dir: 'both', by: '' });
  const [page, setPage] = useState(0);
  const [v, setV] = useState(null);
  const [sel, setSel] = useState([]);
  const [edit, setEdit] = useState(null);   // { ids, flag, category_id, vendor, note, alsoVendor, updateRule, history }
  const [bulk, setBulk] = useState({ flag: '', category_id: '', vendor: '', note: '' });
  const [busy, setBusy] = useState(false);
  const qs = () => Object.entries(f).filter(([, x]) => x).map(([k, x]) => `${k}=${encodeURIComponent(x)}`).join('&') + `&page=${page}`;
  const load = useCallback(async () => { const { ok, data } = await call(`view=filed&${qs()}`); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); }, [call, f, page, setNote]); // eslint-disable-line
  useEffect(() => { load(); }, [load, tick]);
  const catName = (id) => ((v && v.categories || []).find((c) => String(c.id) === String(id)) || {}).name || '';
  const openEdit = async (l) => {
    setEdit({ ids: [l.id], flag: l.flag, category_id: l.category_id || '', vendor: l.vendor || '', note: l.note || '', alsoVendor: false, updateRule: false, history: null, line: l });
    const { ok, data } = await call(`view=line_history&id=${l.id}`); if (ok) setEdit((e) => (e && e.ids[0] === l.id ? { ...e, history: data.history } : e));
  };
  const send = async (body, done) => {
    setBusy(true);
    let { data } = await call('', { action: 'line_edit', ...body });
    if (data.needsConfirm && window.confirm(data.error)) ({ data } = await call('', { action: 'line_edit', ...body, confirmLinked: true }));
    setBusy(false);
    if (data.ok) { setNote({ kind: 'ok', text: `${data.changed} line${data.changed === 1 ? '' : 's'} changed${data.alsoVendor ? ` (${data.alsoVendor} more from the same vendor)` : ''}${data.taxCreated ? '; a sales tax payment row was made' : ''}${data.taxRemoved ? '; the linked sales tax payment row was removed' : ''}${data.rules ? `; ${data.rules} rule${data.rules === 1 ? '' : 's'} updated for future lines` : ''}.` }); done && done(); setSel([]); load(); onChange(); }
    else if (!data.needsConfirm) setNote({ kind: 'bad', text: data.error || 'That did not save.' });
  };
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const t = v.totals; const pages = Math.ceil(t.lines / v.pageSize) || 1;
  const allIds = v.lines.map((l) => l.id);
  const catSelect = (val, on, cls = '') => <select value={val} onChange={(e) => on(e.target.value)} className={field + ' ' + cls}><option value="">Schedule C category...</option>{v.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={f.q} onChange={(e) => { setPage(0); setF({ ...f, q: e.target.value }); }} placeholder="search text, vendor or amount" className={field + ' w-56'} />
        <select value={f.account} onChange={(e) => { setPage(0); setF({ ...f, account: e.target.value }); }} className={field}><option value="">All accounts</option><option value="4924">Checking 4924</option><option value="3007">Card 3007</option><option value="3576">Old card 3576</option></select>
        <select value={f.month} onChange={(e) => { setPage(0); setF({ ...f, month: e.target.value }); }} className={field}><option value="">All months</option>{['2025', '2026', '2027'].flatMap((y) => MONTH.map((m, i) => <option key={y + m} value={`${y}-${String(i + 1).padStart(2, '0')}`}>{m} {y}</option>))}</select>
        <select value={f.flag} onChange={(e) => { setPage(0); setF({ ...f, flag: e.target.value }); }} className={field}><option value="">All flags</option>{Object.entries(FLAG_LABEL).filter(([k]) => k !== 'review').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {catSelect(f.category, (x) => { setPage(0); setF({ ...f, category: x }); }, 'w-48')}
        <select value={f.dir} onChange={(e) => { setPage(0); setF({ ...f, dir: e.target.value }); }} className={field}>{DIR_OPTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select value={f.by} onChange={(e) => { setPage(0); setF({ ...f, by: e.target.value }); }} className={field}><option value="">Filed by rule or by hand</option><option value="rule">Filed by a rule</option><option value="hand">Filed by hand</option></select>
        <DownloadBtn onClick={() => download(`view=filed&${qs()}&csv=1`)} />
        <button onClick={() => onGoto && onGoto('review')} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Back to Review</button>
      </div>
      <TotalsBar t={{ out: t.out, in: t.in, net: t.net, outLines: '', inLines: '' }} />
      <div className="text-[11px] text-zinc-500 mb-2">{t.lines} filed line{t.lines === 1 ? '' : 's'} match (All filed lines shows only lines that already have a decision; nothing here is deleted, ever).</div>
      {sel.length > 0 && (
        <div className="mb-3 p-3 bg-white rounded-2xl border-2 border-zinc-900 flex flex-wrap items-center gap-2">
          <b className="text-sm">Change selected ({sel.length})</b>
          <select value={bulk.flag} onChange={(e) => setBulk({ ...bulk, flag: e.target.value })} className={field}><option value="">(keep flag)</option>{Object.entries(FLAG_LABEL).filter(([k]) => k !== 'review').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {catSelect(bulk.category_id, (x) => setBulk({ ...bulk, category_id: x }), 'w-48')}
          <input value={bulk.vendor} onChange={(e) => setBulk({ ...bulk, vendor: e.target.value })} placeholder="vendor (keep)" className={field + ' w-32'} />
          <input value={bulk.note} onChange={(e) => setBulk({ ...bulk, note: e.target.value })} placeholder="note (keep)" className={field + ' w-32'} />
          <button disabled={busy} onClick={() => send({ ids: sel, ...(bulk.flag ? { flag: bulk.flag } : {}), ...(bulk.category_id ? { category_id: bulk.category_id } : {}), ...(bulk.vendor ? { vendor: bulk.vendor } : {}), ...(bulk.note ? { note: bulk.note } : {}) }, () => setBulk({ flag: '', category_id: '', vendor: '', note: '' }))} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Apply to selected</button>
          <button disabled={busy} onClick={() => { if (window.confirm('Send the selected lines back to Review?')) send({ ids: sel, sendBack: true }); }} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Send back to Review</button>
          <button onClick={() => setSel([])} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Clear</button>
        </div>)}
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200">
        <table className="w-full"><thead><tr><th className={th}><input type="checkbox" checked={allIds.length > 0 && allIds.every((i) => sel.includes(i))} onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...allIds])] : sel.filter((i) => !allIds.includes(i)))} /></th><th className={th + ' text-left'}>Date</th><th className={th}>Acct</th><th className={th + ' text-left'}>Description</th><th className={th}>Money out</th><th className={th}>Money in</th><th className={th + ' text-left'}>Vendor</th><th className={th + ' text-left'}>Category</th><th className={th + ' text-left'}>Flag</th><th className={th + ' text-left'}>Filed</th><th className={th}></th></tr></thead>
          <tbody>
            {v.lines.length === 0 && <tr><td colSpan={11} className="p-4 text-sm text-zinc-400 font-bold">No filed lines match.</td></tr>}
            {v.lines.map((l) => (<React.Fragment key={l.id}>
              <tr className="border-t border-zinc-100"><td className={td}><input type="checkbox" checked={sel.includes(l.id)} onChange={(e) => setSel(e.target.checked ? [...sel, l.id] : sel.filter((i) => i !== l.id))} /></td><td className={tdWrap + ' whitespace-nowrap'}>{l.date}</td><td className={td}>{l.account}</td><td className={tdWrap}>{l.description}{l.note ? <div className="text-[10px] text-zinc-400">{l.note}</div> : null}{l.taxPaymentId ? <div className="text-[10px] text-zinc-500">linked: sales tax payment #{l.taxPaymentId}</div> : null}</td><td className={td}>{outCell(l.amount)}</td><td className={td}>{inCell(l.amount)}</td><td className={tdWrap}>{l.vendor || ''}</td><td className={tdWrap}>{catName(l.category_id)}</td><td className={tdWrap}>{FLAG_LABEL[l.flag]}</td><td className={tdWrap}>{l.status === 'auto' ? 'by a rule' : 'by hand'}</td><td className={td}><button className="text-[10px] font-black uppercase text-zinc-700" onClick={() => openEdit(l)}>Edit</button></td></tr>
              {edit && edit.ids[0] === l.id && edit.ids.length === 1 && (
                <tr><td colSpan={11} className="p-3 bg-zinc-50 border-t border-zinc-200">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="text-[10px] font-black uppercase text-zinc-500">Flag<select value={edit.flag} onChange={(e) => setEdit({ ...edit, flag: e.target.value })} className={field + ' block font-normal'}>{Object.entries(FLAG_LABEL).filter(([k]) => k !== 'review').map(([k, lab]) => <option key={k} value={k}>{lab}</option>)}</select></label>
                    <label className="text-[10px] font-black uppercase text-zinc-500">Schedule C category{catSelect(edit.category_id, (x) => setEdit({ ...edit, category_id: x }), 'block font-normal w-56')}</label>
                    <label className="text-[10px] font-black uppercase text-zinc-500">Vendor<input value={edit.vendor} onChange={(e) => setEdit({ ...edit, vendor: e.target.value })} className={field + ' block w-40 font-normal'} /></label>
                    <label className="text-[10px] font-black uppercase text-zinc-500 flex-grow">Note<input value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} className={field + ' block w-full font-normal'} /></label>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-zinc-600">
                    <label className="flex items-center gap-1"><input type="checkbox" checked={edit.alsoVendor} onChange={(e) => setEdit({ ...edit, alsoVendor: e.target.checked })} /> also change every line from this vendor (same direction)</label>
                    <label className="flex items-center gap-1"><input type="checkbox" checked={edit.updateRule} onChange={(e) => setEdit({ ...edit, updateRule: e.target.checked })} /> update the rule for future lines</label>
                    <button disabled={busy} onClick={() => send({ ids: edit.ids, flag: edit.flag, category_id: edit.category_id || null, vendor: edit.vendor, note: edit.note, alsoVendor: edit.alsoVendor, updateRule: edit.updateRule }, () => setEdit(null))} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Save change</button>
                    <button disabled={busy} onClick={() => send({ ids: edit.ids, sendBack: true, alsoVendor: edit.alsoVendor }, () => setEdit(null))} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Send back to Review</button>
                    <button onClick={() => setEdit(null)} className={`${btn} bg-white text-zinc-600 border-zinc-300`}>Cancel</button>
                  </div>
                  <div className="mt-2 text-[11px] text-zinc-500"><b>History:</b> {edit.history === null ? 'loading...' : edit.history.length === 0 ? 'no changes made by hand yet' : edit.history.map((h, i) => <span key={i} className="mr-3">{String(h.at).slice(0, 16).replace('T', ' ')}: {FLAG_LABEL[h.detail.old.flag] || h.detail.old.flag} to {FLAG_LABEL[h.detail.new.flag] || h.detail.new.flag}{h.detail.old.vendor !== h.detail.new.vendor ? ` (vendor ${h.detail.old.vendor || '-'} to ${h.detail.new.vendor || '-'})` : ''}</span>)}</div>
                </td></tr>)}
            </React.Fragment>))}
          </tbody></table>
      </div>
      {pages > 1 && <div className="mt-2 flex items-center gap-2 text-[11px]"><button disabled={page === 0} onClick={() => setPage(page - 1)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Newer</button>page {page + 1} of {pages}<button disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Older</button></div>}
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
      {v.amazon && (v.amazon.expenses.length > 0 || v.amazon.cogs.length > 0) && (<>
        <Table title="From Amazon invoices: business expenses (counted once, in the month of the order)" rows={v.amazon.expenses} total={v.amazon.expensesTotal} />
        <Table title="From Amazon invoices: cost of goods" rows={v.amazon.cogs} total={v.amazon.cogsTotal} />
        <div className="text-[11px] text-zinc-500 -mt-4 mb-6">These come from the invoices on the Amazon page, not from a statement. A statement line that is linked to an invoice is left out of the tables above ({v.linkedExcluded} line{v.linkedExcluded === 1 ? '' : 's'} this year), so nothing is counted twice. Personal items, equipment and items still to decide are never here.</div></>)}
      <div className="text-[11px] text-zinc-500 mb-6">Spending is shown as a positive number; a refund or credit reduces it. Owner transfers, payments between your own cards and Shopify payouts are not here (see Bank lines, Moves). Lines still in Review are not counted until they are filed.</div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">Checking deposits from Shopify by month{v.payouts.shopifyRead ? ' next to the payouts Shopify reports' : ''}</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-2"><table className="w-full"><thead><tr><th className={th + ' text-left'}>Month</th><th className={th}>Deposited in checking</th>{v.payouts.shopifyRead && <th className={th}>Shopify payouts</th>}{v.payouts.shopifyRead && <th className={th}>Difference</th>}</tr></thead>
        <tbody>{v.payouts.rows.map((r, i) => <tr key={r.month} className="border-t border-zinc-100"><td className={tdWrap}>{MONTH[i]}</td><td className={td}>{cents(r.bank)}</td>{v.payouts.shopifyRead && <td className={td}>{cents(r.shopify)}</td>}{v.payouts.shopifyRead && <td className={td}>{cents(r.bank - r.shopify)}</td>}</tr>)}</tbody></table></div>
      {!v.payouts.shopifyRead && <div className="text-[11px] text-zinc-500">The Shopify payouts are not readable yet (the app needs the Payments account permission), so only the bank side is shown.</div>}
    </div>
  );
}
