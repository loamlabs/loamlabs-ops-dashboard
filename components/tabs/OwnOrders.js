import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCcw, Printer, Mail, FileText } from 'lucide-react';

// Own-component orders: orders where the customer sends a hub or rim. Orders come from the private order API, builds from Jerry's own Bench account.
// Loading this tab only READS. The order note is written only after the confirm box; the email goes to Jerry only. Nothing about customers is stored here.
const O = require('../../lib/own-orders');
const btn = 'px-3 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40 disabled:cursor-not-allowed';
const CHIP = { 'Waiting for part': 'bg-amber-100 text-amber-800', Calculated: 'bg-sky-100 text-sky-800', 'On order note': 'bg-emerald-100 text-emerald-800' };

export default function OwnOrders({ getAuth }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);          // order id shown in the detail panel
  const [picked, setPicked] = useState({});        // order id -> build id chosen by hand
  const [confirm, setConfirm] = useState(null);    // { orderId, text }
  const [msg, setMsg] = useState(null);

  const call = useCallback(async (body) => {
    const r = await fetch('/api/own-orders', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': getAuth() || '' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || ('Request failed (' + r.status + ')')); return j;
  }, [getAuth]);
  const load = useCallback(async () => { setBusy(true); setError(''); try { setView(await call({ action: 'load' })); } catch (e) { setError(e.message); } setBusy(false); }, [call]);
  useEffect(() => { load(); }, [load]);

  const buildFor = (row) => { const id = picked[row.id]; if (id && view) { const b = view.unmatched.find((x) => x.id === id) || [row.build, ...(row.older || [])].find((x) => x && x.id === id); if (b) return b; } return row.build; };
  const row = view && view.rows.find((r) => r.id === open);
  const build = row ? buildFor(row) : null;

  const askNote = async () => { setMsg(null); try { const p = await call({ action: 'preview', orderId: row.id, build: build.data }); setConfirm({ orderId: row.id, orderName: row.name, customer: row.customerLabel || row.customerName || '(name not available)', text: p.text }); } catch (e) { setMsg({ bad: true, text: e.message }); } };
  const doNote = async () => { try { await call({ action: 'note', orderId: confirm.orderId, build: build.data, confirm: true }); setConfirm(null); setMsg({ text: 'Added to the order note.' }); load(); } catch (e) { setMsg({ bad: true, text: e.message }); setConfirm(null); } };
  const doEmail = async () => { try { await call({ action: 'email', order: { name: row.name, customerName: row.customerName }, build }); setMsg({ text: 'Report emailed to you.' }); } catch (e) { setMsg({ bad: true, text: e.message }); } };

  if (view && (!view.configured.orders || !view.configured.builds)) return (
    <div className="p-6 max-w-3xl"><h2 className="text-2xl font-black uppercase italic mb-3">Own-component orders</h2>
      <div className="p-4 rounded-2xl bg-zinc-100 text-sm" data-testid="not-set-up">Not set up yet. This tab needs four settings on the dashboard project: OWN_ORDERS_URL, OWN_ORDERS_SECRET, BENCH_ADMIN_URL and BENCH_ADMIN_SECRET.</div></div>);

  const sheet = build ? O.sheetOf(build) : null;
  return (
    <div className="p-6">
      <style>{'@media print { body * { visibility: hidden !important; } .own-print, .own-print * { visibility: visible !important; } .own-print { position: absolute; left: 0; top: 0; width: 100%; page-break-after: always; } }'}</style>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-2xl font-black uppercase italic">Own-component orders</h2>
        <button className={btn + ' bg-white border-zinc-300'} onClick={load} disabled={busy}><RefreshCcw size={12} className="inline mr-1" />{busy ? 'Loading' : 'Refresh'}</button>
      </div>
      {error && <div className="p-3 rounded-xl bg-red-600 text-white text-sm mb-3">{error}</div>}
      <div className="text-xs text-zinc-500 mb-3" data-testid="help">Shows open orders where the customer sends their own hub or rim.</div>
      {msg && <div className={'p-3 rounded-xl text-sm mb-3 ' + (msg.bad ? 'bg-red-600 text-white' : 'bg-emerald-50 text-emerald-800')}>{msg.text}</div>}
      {view && O.summaryLine(view.summary) && <div className="text-xs text-zinc-400 mb-3" data-testid="summary">{O.summaryLine(view.summary)}</div>}
      {view && view.rows.length === 0 && <div className="p-4 rounded-2xl bg-zinc-100 text-sm">No open orders are waiting for a customer's own part.</div>}
      {view && view.rows.length > 0 && (
        <table className="w-full text-sm bg-white rounded-2xl overflow-hidden border border-zinc-200">
          <thead><tr className="text-left text-[10px] uppercase text-zinc-500"><th className="p-3">Order</th><th className="p-3">Customer</th><th className="p-3">Awaited part</th><th className="p-3">Date</th><th className="p-3">Status</th><th className="p-3">Saved build</th></tr></thead>
          <tbody>{view.rows.map((r) => (
            <tr key={r.id} className={'border-t border-zinc-100 cursor-pointer ' + (open === r.id ? 'bg-zinc-50' : '')} onClick={() => { setOpen(r.id); setMsg(null); }}>
              <td className="p-3 font-black">{r.name}{O.paymentTag(r) && <span className="ml-2 px-2 py-0.5 rounded-full bg-violet-100 text-violet-800 text-[9px] font-black uppercase" data-testid="auth-tag">{O.paymentTag(r)}</span>}</td><td className="p-3">{r.customerLabel || r.customerName || '(name not available)'}</td><td className="p-3">{r.awaited}</td><td className="p-3">{String(r.createdAt || '').slice(0, 10)}</td>
              <td className="p-3"><span className={'px-2 py-1 rounded-full text-[10px] font-black uppercase ' + (CHIP[r.status] || '')}>{r.status}</span></td>
              <td className="p-3" onClick={(e) => e.stopPropagation()}>
                <select className="border border-zinc-300 rounded-lg p-1 text-xs max-w-[220px]" value={picked[r.id] || ''} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.value })}>
                  <option value="">{r.build ? 'Matched: ' + (r.build.job || r.build.name || 'build') : 'Pick a saved build'}</option>
                  {view.unmatched.map((b) => <option key={b.id} value={b.id}>{(b.job || b.name || 'build') + ' (' + String(b.createdAt).slice(0, 10) + ')'}</option>)}
                </select>
              </td>
            </tr>))}</tbody>
        </table>)}
      {row && (
        <div className="mt-6 p-5 bg-white rounded-2xl border border-zinc-200">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <div className="font-black text-lg mr-auto">{row.name} {row.customerLabel || row.customerName}</div>
            <button className={btn + ' bg-black text-white border-black'} disabled={!build} onClick={askNote}><FileText size={12} className="inline mr-1" />Add to order note</button>
            <button className={btn + ' bg-white border-zinc-300'} disabled={!build} onClick={doEmail}><Mail size={12} className="inline mr-1" />Email me the report</button>
            <button className={btn + ' bg-white border-zinc-300'} disabled={!build} onClick={() => window.print()}><Printer size={12} className="inline mr-1" />Print</button>
          </div>
          {!build && <div className="text-sm text-zinc-600">No saved build is matched to this order yet. Pick one in the list above, or save one on your Bench with the job name ending in "Order {O.digitsOf(row.name) ? '#' + O.digitsOf(row.name) : ''}".</div>}
          {sheet && (
            <div className="own-print text-sm" data-testid="sheet">
              <div className="font-black mb-1">{row.name} {row.customerLabel || row.customerName}</div>
              {sheet.job && <div>Job: {sheet.job}</div>}{sheet.savedAt && <div>Saved: {String(sheet.savedAt).slice(0, 10)}</div>}
              {sheet.wheels.map((w) => (<div key={w.title} className="mt-3"><div className="font-black uppercase">{w.title}</div>
                <table><tbody>{w.rows.map(([k, v]) => <tr key={k}><td className="pr-4 text-zinc-500">{k}</td><td>{v}</td></tr>)}</tbody></table></div>))}
            </div>)}
          {row.older && row.older.length > 0 && <div className="mt-3 text-xs text-zinc-500">Older versions: {row.older.map((o) => String(o.createdAt).slice(0, 10) + ' ' + (o.job || o.name || '')).join('; ')}</div>}
        </div>)}
      {confirm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-lg w-full">
            <div className="font-black mb-1">Add this to the note of order {confirm.orderName}?</div>
            <div className="text-sm mb-2">Customer: {confirm.customer}</div>
            <pre className="text-xs bg-zinc-100 rounded-xl p-3 whitespace-pre-wrap max-h-64 overflow-auto">{confirm.text}</pre>
            <div className="text-sm font-bold text-red-700 my-3">The customer can read the order note.</div>
            <div className="flex gap-2 justify-end"><button className={btn + ' bg-white border-zinc-300'} onClick={() => setConfirm(null)}>Cancel</button><button className={btn + ' bg-black text-white border-black'} onClick={doNote}>Yes, add it</button></div>
          </div>
        </div>)}
    </div>
  );
}
