import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { RefreshCcw, ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';

// Shop Health: cards at the top; a click opens that card's list underneath (click again to close). Reads only.
// Counting rules live in lib/shop-health.js. The rules list comes from the page (no extra 34,000-row load); abandoned builds are read from Supabase through /api/get-abandoned-builds.
const S = require('../../lib/shop-health');
const SHOW_MAX = 300;   // rows shown per vendor (a vendor with more says so)

function Card({ id, open, onToggle, title, big, sub, tone = '' }) {
  return (
    <button onClick={() => onToggle(id)} data-testid={'card-' + id} aria-expanded={open}
      className={'text-left bg-white p-6 rounded-[2rem] border shadow-sm transition-all ' + (open ? 'border-black ring-2 ring-black/10' : 'border-zinc-200 hover:border-zinc-400')}>
      <div className="flex items-center justify-between mb-2">
        <div className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">{title}</div>
        {open ? <ChevronDown size={14} className="text-zinc-400" /> : <ChevronRight size={14} className="text-zinc-400" />}
      </div>
      <div className={'text-4xl font-black italic tracking-tighter ' + tone}>{big}</div>
      <p className="text-[10px] text-zinc-400 mt-2">{sub}</p>
    </button>
  );
}

function VendorGroups({ rows, cols, emptyText }) {
  const groups = useMemo(() => S.groupByVendor(rows), [rows]);
  const [openV, setOpenV] = useState({});
  if (groups.length === 0) return <div className="p-8 text-center text-zinc-400 font-bold italic">{emptyText}</div>;
  return (
    <div className="divide-y divide-zinc-100">
      {groups.map((g) => (
        <div key={g.vendor}>
          <button onClick={() => setOpenV({ ...openV, [g.vendor]: !openV[g.vendor] })} className="w-full flex items-center justify-between px-6 py-3 hover:bg-zinc-50 text-left" data-testid={'vendor-' + g.vendor}>
            <span className="font-black uppercase text-xs">{g.vendor}</span>
            <span className="flex items-center gap-2 text-xs font-black">{g.count}{openV[g.vendor] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
          </button>
          {openV[g.vendor] && (
            <div className="bg-zinc-50/60 px-6 pb-4">
              <table className="w-full text-xs">
                <thead><tr className="text-left text-[10px] uppercase text-zinc-400">{cols.map((c) => <th key={c.label} className="py-2 pr-4">{c.label}</th>)}</tr></thead>
                <tbody>{g.rows.slice(0, SHOW_MAX).map((r, i) => <tr key={(r.id || r.shopify_variant_id || '') + ':' + i} className="border-t border-zinc-100">{cols.map((c) => <td key={c.label} className="py-1.5 pr-4 align-top">{c.render(r)}</td>)}</tr>)}</tbody>
              </table>
              {g.count > SHOW_MAX && <div className="text-[10px] text-zinc-400 mt-2">Showing the first {SHOW_MAX} of {g.count}.</div>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

const when = (v) => (v ? new Date(v).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');
const linkCell = (r) => (r.vendor_url ? <a href={r.vendor_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-blue-700 hover:underline">Open <ExternalLink size={10} /></a> : <span className="text-zinc-400">no link</span>);

export default function ShopHealth({ getAuth, rules = [] }) {
  const [open, setOpen] = useState(null);
  const [ab, setAb] = useState({ state: 'loading', rows: [], error: '' });
  const toggle = (id) => setOpen((cur) => (cur === id ? null : id));

  const load = useCallback(async () => {
    setAb((p) => ({ ...p, state: 'loading' }));
    try {
      const r = await fetch('/api/get-abandoned-builds', { headers: { 'x-dashboard-auth': getAuth() || '' } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('status ' + r.status));
      setAb({ state: 'ok', rows: j.rows || [], error: '' });
    } catch (e) { setAb({ state: 'error', rows: [], error: String(e.message || e) }); }
  }, [getAuth]);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => S.abandonedCounts(ab.rows), [ab.rows]);
  const table = useMemo(() => S.abandonedTable(ab.rows), [ab.rows]);
  const oos = useMemo(() => S.vendorOutOfStock(rules), [rules]);
  const missing = useMemo(() => S.missingLinks(rules), [rules]);
  const conflicts = useMemo(() => S.syncConflicts(rules), [rules]);
  const abBig = ab.state === 'ok' ? counts.d7 : ab.state === 'loading' ? '...' : 'n/a';

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex items-center justify-between mb-2">
        <div>
          <h1 className="text-4xl font-black tracking-tight text-zinc-900 uppercase italic">Shop Health</h1>
          <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mt-1 italic">Click a card to see its list. The daily audit and abandoned-build email run by themselves at 9:00 am EST.</p>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6 my-8">
        <Card id="abandoned" open={open === 'abandoned'} onToggle={toggle} title="Abandoned builds" big={abBig}
          sub={ab.state === 'ok' ? `last 7 days. ${counts.h24} in 24 hours, ${counts.d30} in 30 days` : ab.state === 'error' ? 'could not load' : 'loading'} />
        <Card id="oos" open={open === 'oos'} onToggle={toggle} title="Vendor website says out of stock" big={oos.length} tone="text-red-500" sub="at the last check (not Shopify stock)" />
        <Card id="links" open={open === 'links'} onToggle={toggle} title="Watcher rules missing a link" big={missing.length} tone="text-amber-600" sub="no vendor link, at a vendor the Watcher reads" />
        <Card id="conflicts" open={open === 'conflicts'} onToggle={toggle} title="Sync conflicts" big={conflicts.length} sub="items waiting for review" />
      </div>

      {open && (
        <div className="bg-white rounded-[2rem] border border-zinc-200 shadow-xl overflow-hidden mb-10" data-testid={'list-' + open}>
          {open === 'abandoned' && (
            <div>
              <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/50">
                <h3 className="font-black uppercase italic text-sm">Abandoned builds, last 30 days</h3>
                <button onClick={load} className="p-2 text-zinc-400 hover:text-black" title="Reload"><RefreshCcw size={14} className={ab.state === 'loading' ? 'animate-spin' : ''} /></button>
              </div>
              {ab.state === 'error' && <div className="p-8 text-center text-red-600 font-bold" data-testid="ab-error">Could not load abandoned builds: {ab.error}</div>}
              {ab.state === 'ok' && (table.length === 0
                ? <div className="p-8 text-center text-zinc-400 font-bold italic">No abandoned builds in the last 30 days.</div>
                : (
                  <div className="overflow-x-auto"><table className="w-full text-left text-xs">
                    <thead><tr className="border-b border-zinc-100 italic text-[10px] uppercase text-zinc-400"><th className="p-4">Time</th><th className="p-4">Build type</th><th className="p-4">Visitor</th><th className="p-4">Subtotal</th><th className="p-4">Components</th></tr></thead>
                    <tbody className="divide-y divide-zinc-50">{table.map((b, i) => (
                      <tr key={(b.build_id || '') + i}>
                        <td className="p-4 font-mono text-zinc-500">{when(b.last_seen)}</td>
                        <td className="p-4"><span className="px-3 py-1 bg-zinc-100 rounded-full text-[10px] font-black uppercase">{b.build_type || '?'}</span></td>
                        <td className="p-4 font-bold">{S.visitorLabel(b)}</td>
                        <td className="p-4 font-black italic">${((b.subtotal_cents || 0) / 100).toFixed(2)}</td>
                        <td className="p-4"><div className="flex flex-wrap gap-1 max-w-sm">{((b.components && b.components.front) || []).concat((b.components && b.components.rear) || []).slice(0, 4).map((c, ci) => <span key={ci} className="text-[9px] bg-zinc-50 border border-zinc-100 px-2 py-0.5 rounded uppercase font-black text-zinc-400">{c.type}: {String(c.name || '').slice(0, 18)}</span>)}</div></td>
                      </tr>))}</tbody>
                  </table></div>))}
              {ab.state === 'loading' && <div className="p-8 text-center text-zinc-400">Loading...</div>}
            </div>
          )}
          {open === 'oos' && <VendorGroups rows={oos} emptyText="None." cols={[{ label: 'Product / variant', render: (r) => r.title }, { label: 'Last checked', render: (r) => when(r.last_run_at) }, { label: 'Vendor page', render: linkCell }]} />}
          {open === 'links' && <VendorGroups rows={missing} emptyText="None." cols={[{ label: 'Product / variant', render: (r) => r.title }, { label: 'Auto update', render: (r) => (r.auto_update ? 'on' : 'off') }]} />}
          {open === 'conflicts' && <VendorGroups rows={conflicts} emptyText="None." cols={[{ label: 'Product / variant', render: (r) => r.title }, { label: 'Why', render: (r) => String(r.review_reason || '').slice(0, 120) }]} />}
        </div>
      )}
    </div>
  );
}
