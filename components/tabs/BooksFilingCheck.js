import React, { useState, useEffect } from 'react';
import { Download } from 'lucide-react';

// Books > Filing check: the same checks A to G (and H, what is still in Review) run live on the database. Nothing is applied by itself.
const cents = (c) => { const n = Math.round(Number(c) || 0); const a = Math.abs(n); return `${n < 0 ? '-' : ''}$${String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(a % 100).padStart(2, '0')}`; };
const btn = 'px-3 py-1.5 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40';
const th = 'px-1.5 py-2 text-[10px] leading-tight font-black uppercase text-zinc-500 text-left align-bottom';
const td = 'px-1.5 py-1.5 text-xs align-top';
const ORDER = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];

export default function FilingCheck({ call, download, tick, setNote, onChange }) {
  const [v, setV] = useState(null);
  const [open, setOpen] = useState('A');
  const [busy, setBusy] = useState('');
  const load = async () => { const { ok, data } = await call('view=filing_check'); if (ok) setV(data); else setNote({ kind: 'bad', text: data.error || 'Could not load.' }); };
  useEffect(() => { load(); }, [tick]); // eslint-disable-line
  const act = async (action, f, extra) => {
    setBusy(f.key);
    let { ok, data } = await call('', { action, key: f.key, ...extra });
    if (!ok && data.needsConfirm && window.confirm(data.error + ' Go ahead?')) ({ ok, data } = await call('', { action, key: f.key, confirmLinked: true }));
    setBusy('');
    setNote(ok ? { kind: 'ok', text: action === 'filing_apply' ? `Applied to ${f.ids.length} line${f.ids.length > 1 ? 's' : ''}.` : 'Hidden. It will not come back.' } : { kind: 'bad', text: data.error || 'Not done.' });
    await load(); if (onChange && action === 'filing_apply') onChange();
  };
  const applyAll = async (check) => {
    const { ok, data } = await call('', { action: 'filing_apply_check', check });
    if (!ok) { setNote({ kind: 'bad', text: data.error || 'Not done.' }); return; }
    if (!data.count) { setNote({ kind: 'ok', text: 'Nothing sure to apply in this check.' }); return; }
    if (!window.confirm(`Apply ${data.count} fixes (${data.lines} lines, ${cents(data.cents)} counted without signs)?${data.skippedAsk ? ' ' + data.skippedAsk + ' more marked "ask" are not included; use their own Apply.' : ''} Each goes through the normal line edit and is written to the audit log.`)) return;
    setBusy('all');
    let r = await call('', { action: 'filing_apply_check', check, confirm: true });
    if (!r.ok && r.data.needsConfirm && window.confirm(r.data.error + ' Go ahead including the linked sales tax rows?')) r = await call('', { action: 'filing_apply_check', check, confirm: true, confirmLinked: true });
    setBusy('');
    setNote(r.ok ? { kind: 'ok', text: `Applied ${r.data.done} fixes (${r.data.lines} lines).` } : { kind: 'bad', text: r.data.error || 'Not done.' });
    await load(); if (onChange) onChange();
  };
  if (!v) return <div className="text-zinc-400 text-sm font-bold">Loading...</div>;
  const T = v.totals, FL = [['business', 'Business expenses'], ['cost_of_goods', 'Cost of goods purchases'], ['personal', 'Personal'], ['owner_transfer', 'Owner transfers'], ['payout', 'Shopify payouts'], ['amazon_payout', 'Amazon payouts'], ['service_income', 'Service income'], ['card_payment', 'Card payments'], ['review', 'Still in Review']];
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {ORDER.map((c) => <button key={c} onClick={() => setOpen(c)} className={`${btn} ${open === c ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-700 border-zinc-300'}`}>{c}: {v.counts[c].n}</button>)}
        <button onClick={() => download('view=filing_check&csv=1')} className={`${btn} bg-white text-zinc-700 border-zinc-300 inline-flex items-center gap-1`}><Download size={11} /> CSV</button>
        {v.dismissedCount > 0 && <button onClick={async () => { await call('', { action: 'filing_restore', key: 'all' }); await load(); }} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Show the {v.dismissedCount} hidden again</button>}
      </div>
      <div className="text-[11px] text-zinc-500 mb-3">Read live from the database when you open this page. Apply uses the normal line edit and leaves a record in the audit log; nothing is applied on its own. "Not a problem" hides that finding for good.</div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">{open}. {v.names[open]} ({v.counts[open].n} findings, {cents(v.counts[open].cents)})</h3>
      {open === 'I' && <div className="mb-2"><button disabled={busy === 'all' || v.counts.I.n === 0} onClick={() => applyAll('I')} className={`${btn} bg-zinc-900 text-white border-zinc-900`}>Apply all in this check</button> <span className="text-[11px] text-zinc-500">applies every fix marked (sure) after one confirm; the (ask) ones need their own Apply</span></div>}
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-6"><table className="w-full"><thead><tr><th className={th}>Date</th><th className={th}>Acct</th><th className={th}>Description</th><th className={th + ' text-right'}>Amount</th><th className={th}>Filed now</th><th className={th}>Suggested</th><th className={th}>Why</th><th className={th}></th></tr></thead><tbody>
        {v.findings[open].length === 0 && <tr><td colSpan={8} className="p-4 text-sm text-zinc-400 font-bold">Nothing found.</td></tr>}
        {v.findings[open].map((f) => <tr key={f.key} className="border-t border-zinc-100">
          <td className={td + ' whitespace-nowrap'}>{f.date}</td><td className={td}>{f.account}</td><td className={td}>{f.description}</td>
          <td className={td + ' text-right tabular-nums whitespace-nowrap ' + (f.direction === 'out' ? 'text-red-700' : 'text-green-700')}>{f.direction === 'out' ? 'OUT ' : 'IN '}{cents(Math.abs(f.amount))}</td>
          <td className={td}>{f.filedAs}</td>
          <td className={td}>{f.suggest ? <span className={f.confidence === 'sure' ? 'font-bold' : ''}>{f.suggest.flag}{f.suggest.category ? ' / ' + f.suggest.category : ''} <i className="text-[10px] text-zinc-500">({f.confidence})</i></span> : <span className="text-zinc-400">your choice</span>}</td>
          <td className={td + ' text-zinc-600 max-w-md'}>{f.reason}</td>
          <td className={td + ' whitespace-nowrap'}>{f.suggest && f.suggest.flag && <button disabled={busy === f.key} onClick={() => act('filing_apply', f)} className={`${btn} bg-zinc-900 text-white border-zinc-900 mr-1`}>Apply</button>}<button disabled={busy === f.key} onClick={() => act('filing_dismiss', f)} className={`${btn} bg-white text-zinc-700 border-zinc-300`}>Not a problem</button></td></tr>)}</tbody></table></div>
      <h3 className="text-sm font-black uppercase text-zinc-700 mb-2">If every "sure" suggestion were applied ({T.changed} lines change)</h3>
      <div className="overflow-x-auto bg-white rounded-2xl border-2 border-zinc-200 mb-4"><table className="w-full"><thead><tr><th className={th}>Flag</th><th className={th + ' text-right'}>Now</th><th className={th + ' text-right'}>After</th><th className={th + ' text-right'}>Difference</th></tr></thead><tbody>
        {FL.map(([k, label]) => <tr key={k} className="border-t border-zinc-100"><td className={td}>{label}</td><td className={td + ' text-right tabular-nums'}>{cents(T.before[k] * 1)}</td><td className={td + ' text-right tabular-nums'}>{cents(T.after[k] * 1)}</td><td className={td + ' text-right tabular-nums font-bold'}>{T.diff[k] ? cents(T.diff[k]) : ''}</td></tr>)}</tbody></table></div>
      <div className="text-[11px] text-zinc-500">Money out counts as a positive number and money in as negative, so refunds reduce a total. Moves (transfers, card payments, payouts) are not income or expenses.</div>
    </div>
  );
}
