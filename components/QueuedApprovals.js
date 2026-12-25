import React, { useState, useEffect, useCallback } from 'react';

// Approvals made inside a blocked store-write window wait here (badge "Queued") and apply by themselves when the window ends.
// Shown above the Vendor Watcher and Currency Pricing pages. Cancel works until the moment an item applies.
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).replace(' AM', ' am').replace(' PM', ' pm');
const KIND = { currency: 'Currency Pricing', watcher: 'Vendor Watcher' };

export default function QueuedApprovals({ getAuth, onChange }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try { const res = await fetch('/api/approvals', { headers: { 'x-dashboard-auth': getAuth() } }); if (res.ok) setData(await res.json()); } catch (e) { /* the panel just stays hidden */ }
  }, [getAuth]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const cancel = async (id) => {
    setBusy(id);
    try { await fetch('/api/approvals', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-dashboard-auth': getAuth() }, body: JSON.stringify({ action: 'cancel', id }) }); await load(); if (onChange) onChange(); } finally { setBusy(''); }
  };
  if (!data || ((data.queued || []).length === 0)) return null;
  return (
    <div className="mb-6 p-4 rounded-2xl border-2 border-blue-300 bg-blue-50">
      <div className="text-[10px] font-black uppercase text-blue-800 mb-2">Queued approvals ({data.queued.length}){data.window && data.window.blocked ? ` · store writes are blocked until ${data.window.endsLabel}` : ' · applying now'}</div>
      {data.queued.map((q) => (
        <div key={q.id} className="flex items-center gap-3 py-1 text-sm text-zinc-900 border-t border-blue-100">
          <span className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-black uppercase">Queued</span>
          <span className="flex-grow"><b>{q.title || q.itemId}</b> <span className="text-zinc-500 text-xs">{KIND[q.kind] || q.kind} · approved {when(q.approvedAt)} ({q.how})</span></span>
          <button disabled={busy === q.id} onClick={() => cancel(q.id)} className="px-3 py-1 rounded-lg border border-blue-300 text-[10px] font-black uppercase text-blue-800 bg-white disabled:opacity-40">Cancel</button>
        </div>
      ))}
    </div>
  );
}
