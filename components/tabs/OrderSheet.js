import React, { useState, useEffect, useRef } from 'react';
import { Search, Loader2, AlertTriangle, Copy, Printer, ExternalLink } from 'lucide-react';
import { normalizeOrderNumber, messageFor, buildView, buildOrderList, sheetToText, imagePath, sideText, splitForPrint, dateEst, guidesOf } from '../../lib/order-sheet-view';
import OrderListCard from './OrderListCard';
import BuildGuide from './BuildGuide';

// Order sheet tab: type an order NUMBER, see the wheel pictures, the lengths, the per-spoke list and (System orders) the I9 order list. Read only.
// Data: /api/order-sheet and /api/order-sheet-image (dashboard routes that call Backend 1 with the shared secret on the server). No customer data is shown.
export default function OrderSheet({ getAuth }) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState(null);
  const [images, setImages] = useState({});          // key -> { url } | { error } | { loading: true }
  const [copied, setCopied] = useState(false);
  const [listStatus, setListStatus] = useState('');   // the answer's orderListStatus
  const [fresh, setFresh] = useState(null);           // null | { loading } | { error } | { status, note, list, label }
  const [source, setSource] = useState('');           // 'saved' | 'recalculated' as the answer says
  const [freshGuide, setFreshGuide] = useState(null); // null | { loading } | { error } | { guides, label }
  const runRef = useRef(0);
  const urlsRef = useRef([]);

  const clearUrls = () => { urlsRef.current.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } }); urlsRef.current = []; };
  useEffect(() => () => { runRef.current++; clearUrls(); }, []);

  const keyOf = (im) => `${im.wheel}|${im.view}`;
  const authHeaders = () => ({ 'x-dashboard-auth': getAuth() || '' });

  // images one at a time (each call asks Shopify for the order again on Backend 1's side)
  const loadImages = async (orderNumber, view, run) => {
    const list = view.wheels.flatMap((w) => w.images);
    for (const im of list) {
      if (runRef.current !== run) return;
      setImages((prev) => ({ ...prev, [keyOf(im)]: { loading: true } }));
      try {
        const res = await fetch(imagePath(orderNumber, im), { headers: authHeaders() });
        if (runRef.current !== run) return;
        if (res.ok && /image\/png/i.test(res.headers.get('content-type') || '')) {
          const url = URL.createObjectURL(await res.blob()); urlsRef.current.push(url);
          setImages((prev) => ({ ...prev, [keyOf(im)]: { url } }));
        } else {
          let body = null; try { body = await res.json(); } catch (e) { body = null; }
          setImages((prev) => ({ ...prev, [keyOf(im)]: { error: (body && body.message) || messageFor(res.status, body) } }));
        }
      } catch (e) { if (runRef.current === run) setImages((prev) => ({ ...prev, [keyOf(im)]: { error: messageFor(502, { error: 'UNREACHABLE' }) } })); }
    }
  };

  const open = async (e) => {
    if (e) e.preventDefault();
    const n = normalizeOrderNumber(input);
    if (!n) { setError(messageFor(400, { error: 'BAD_ORDER_NUMBER' })); setSheet(null); return; }
    const run = ++runRef.current; clearUrls(); setImages({}); setError(''); setSheet(null); setFresh(null); setFreshGuide(null); setSource(''); setListStatus(''); setLoading(true);
    try {
      const res = await fetch(`/api/order-sheet?order=${n}`, { headers: authHeaders() });
      let body = null; try { body = await res.json(); } catch (err) { body = null; }
      if (runRef.current !== run) return;
      if (!res.ok || !body || !body.ok) { setError((body && body.message) || messageFor(res.status, body)); setLoading(false); return; }
      setSource(typeof body.source === 'string' ? body.source : '');
      setSheet(body.sheet); setListStatus(typeof body.orderListStatus === 'string' ? body.orderListStatus : ''); setLoading(false);
      loadImages(n, buildView(body.sheet), run);
    } catch (err) { if (runRef.current === run) { setError(messageFor(502, { error: 'UNREACHABLE' })); setLoading(false); } }
  };

  const view = sheet ? buildView(sheet, listStatus) : null;
  // an old saved sheet has no order list: ask again with fresh=1 and keep ONLY the orderList part, labelled as recalculated
  const showFresh = async () => {
    const n = normalizeOrderNumber(input); const run = runRef.current; if (!n) return; setFresh({ loading: true });
    try {
      const res = await fetch(`/api/order-sheet?order=${n}&fresh=1`, { headers: authHeaders() }); let body = null; try { body = await res.json(); } catch (err) { body = null; }
      if (runRef.current !== run) return;
      if (!res.ok || !body || !body.ok) { setFresh({ error: (body && body.message) || messageFor(res.status, body) }); return; }
      const st = typeof body.orderListStatus === 'string' ? body.orderListStatus : (body.sheet && body.sheet.orderList ? 'present' : 'error'); const at = body.sheet && body.sheet.calculation && body.sheet.calculation.at;
      setFresh({ status: st, note: String((body.sheet && body.sheet.orderListNote) || ''), list: st === 'present' ? buildOrderList(body.sheet.orderList) : null, label: 'Recalculated on ' + (dateEst(at) || 'today') + ', may differ from what was sent' });
    } catch (err) { if (runRef.current === run) setFresh({ error: messageFor(502, { error: 'UNREACHABLE' }) }); }
  };
  // a System sheet SAVED before the build guide existed: ask again with fresh=1 and keep ONLY the guide, labelled as recalculated
  const guideNotSaved = !!(sheet && sheet.kind === 'system' && source === 'saved' && !guidesOf(sheet));
  const showFreshGuide = async () => {
    const n = normalizeOrderNumber(input); const run = runRef.current; if (!n) return; setFreshGuide({ loading: true });
    try {
      const res = await fetch(`/api/order-sheet?order=${n}&fresh=1`, { headers: authHeaders() }); let body = null; try { body = await res.json(); } catch (err) { body = null; }
      if (runRef.current !== run) return;
      if (!res.ok || !body || !body.ok) { setFreshGuide({ error: (body && body.message) || messageFor(res.status, body) }); return; }
      const guides = guidesOf(body.sheet); const at = body.sheet && body.sheet.calculation && body.sheet.calculation.at;
      setFreshGuide(guides ? { guides, label: 'Recalculated on ' + (dateEst(at) || 'today') + ', may differ from what was sent' } : { error: 'No build guide is available for this order.' });
    } catch (err) { if (runRef.current === run) setFreshGuide({ error: messageFor(502, { error: 'UNREACHABLE' }) }); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(sheetToText(sheet)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch (e) { setError('Could not copy. Select the text and copy it by hand.'); } };
  const toneClass = view && view.header.calcTone === 'amber' ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-zinc-100 border-zinc-300 text-zinc-800';

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 order-sheet-root">
      <style>{`
        @media print {
          @page { size: letter; margin: 0.5in; }
          aside, .no-print { display: none !important; }
          main { margin-left: 0 !important; padding: 0 !important; overflow: visible !important; }
          body, .order-sheet-root { background: #fff !important; }
          .os-keep, .os-images figure { break-inside: avoid; page-break-inside: avoid; }
          .os-heading { break-after: avoid; page-break-after: avoid; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; page-break-inside: avoid; }
          .os-wheel { border: 0 !important; border-radius: 0 !important; padding: 0 !important; }
          .order-sheet-root { animation: none !important; transform: none !important; opacity: 1 !important; }
          .os-sec { margin-top: 0.12in !important; }
          .os-head { margin-top: 0 !important; }
          .os-head { border: 0 !important; padding: 0 !important; }
          .os-top td { padding-top: 1pt !important; padding-bottom: 1pt !important; }
          .os-top { display: block !important; }
          .os-images { display: block !important; margin-top: 0.15in; overflow: hidden; }
          .os-images figure { display: block !important; float: left; width: 3.4in !important; margin: 0 0.15in 0.1in 0 !important; font-size: 10pt; }
          .os-images img { width: 3.4in !important; max-width: none !important; height: auto !important; }
          .os-spoke-table { font-size: 9pt; }
          .os-spoke-grid { display: block !important; margin-top: 0.15in !important; }
          .os-spoke-screen { display: none !important; }
          .os-spoke-print { display: grid !important; grid-template-columns: 1fr 1fr; column-gap: 0.3in; }
          .os-spoke-print table { width: 100%; font-size: 9pt; border-collapse: collapse; }
          .os-spoke-print td, .os-spoke-print th { padding-top: 0.5pt; padding-bottom: 0.5pt; }
          .os-lists { margin-top: 0.1in; }
          .os-print-only { display: block !important; }
          .os-ol table { font-size: 9pt; }
          .os-guide { font-size: 9pt; line-height: 1.3; margin-top: 0.1in !important; padding: 0 !important; border: 0 !important; background: #fff !important; }
          .os-guide-beside { display: block !important; float: left; width: 3.35in; margin: 0 !important; }
        }
      `}</style>
      <h1 className="text-4xl font-black tracking-tight text-zinc-900 uppercase italic mb-2 no-print">Order Sheet</h1>
      <p className="text-zinc-400 text-xs font-bold uppercase tracking-widest mb-8 no-print">Wheel pictures, lengths and the per-spoke build list for one order</p>

      <form onSubmit={open} className="flex flex-wrap items-center gap-3 mb-8 no-print">
        <div className="relative">
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input value={input} onChange={(e) => setInput(e.target.value)} inputMode="numeric" placeholder="Order number, e.g. 1466" aria-label="Order number"
            className="pl-11 pr-4 py-3 w-72 rounded-2xl border border-zinc-200 bg-white font-bold text-sm focus:outline-none focus:ring-2 focus:ring-black" />
        </div>
        <button type="submit" disabled={loading} className="px-6 py-3 rounded-2xl bg-black text-white font-black text-xs uppercase tracking-widest disabled:opacity-50 flex items-center gap-2">
          {loading ? <Loader2 size={14} className="animate-spin" /> : null}Open order sheet
        </button>
        {sheet ? (<>
          <button type="button" onClick={copy} className="px-4 py-3 rounded-2xl border border-zinc-300 bg-white font-bold text-xs uppercase tracking-widest flex items-center gap-2"><Copy size={14} />{copied ? 'Copied' : 'Copy as text'}</button>
          <button type="button" onClick={() => window.print()} className="px-4 py-3 rounded-2xl border border-zinc-300 bg-white font-bold text-xs uppercase tracking-widest flex items-center gap-2"><Printer size={14} />Print</button>
        </>) : null}
      </form>

      {error ? <div role="alert" className="mb-8 p-4 rounded-2xl border border-red-300 bg-red-50 text-red-800 font-bold text-sm flex items-start gap-3 no-print"><AlertTriangle size={18} className="mt-0.5 flex-shrink-0" />{error}</div> : null}

      {view ? (
        <div className="space-y-8">
          <section className="os-keep os-head os-sec bg-white rounded-3xl border border-zinc-200 p-6">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 mb-3">
              <h2 className="text-2xl font-black italic uppercase">{view.header.orderName}</h2>
              <span className="text-zinc-500 text-sm font-bold">{view.header.kind}</span>
              {view.header.date ? <span className="text-zinc-500 text-sm">{view.header.date}</span> : null}
              {view.header.buildId ? <span className="text-zinc-400 text-xs">Build id {view.header.buildId}</span> : null}
              {view.header.cancelled ? <span className="text-red-700 text-xs font-black uppercase">Cancelled order</span> : null}
            </div>
            <div className={`border rounded-2xl p-3 text-sm font-bold ${toneClass}`} data-testid="calc-line">Lengths: {view.header.calcText}</div>
            <p className="text-xs text-zinc-500 mt-3"><strong>Spoke numbering:</strong> {view.header.numberingLabel}{view.header.numberingRule ? ` - ${view.header.numberingRule}` : ''}</p>
          </section>

          {view.noStudioAll ? <p data-testid="no-studio" className="text-sm text-zinc-600 font-bold">{view.noStudioLine}</p> : null}

          {view.warnings.length || view.orderChecks.length ? (
            <section className="os-keep os-sec rounded-3xl border border-amber-300 bg-amber-50 p-6">
              <h3 className="font-black uppercase text-sm mb-2">Warnings and order checks</h3>
              <ul className="list-disc ml-5 text-sm space-y-1">{view.orderChecks.map((c, i) => <li key={'c' + i}><strong>Check:</strong> {c}</li>)}{view.warnings.map((w, i) => <li key={'w' + i}>{w}</li>)}</ul>
            </section>
          ) : null}

          {view.supplied ? (
            <section className="os-keep os-sec rounded-3xl border border-blue-300 bg-blue-50 p-6 text-sm">
              <h3 className="font-black uppercase text-sm mb-2">Customer-supplied parts</h3>
              <p className="font-bold">{view.supplied.text}</p>{view.supplied.reminder ? <p className="mt-1">{view.supplied.reminder}</p> : null}
            </section>
          ) : null}

          {guideNotSaved ? (
            <section className="os-sec os-keep no-print rounded-3xl border border-zinc-200 bg-white p-6 text-sm" data-testid="guide-not-saved">
              <h3 className="font-black uppercase text-sm mb-1">I9 build guide</h3>
              <p className="font-bold">Not saved with this sheet.</p>
              {!freshGuide ? <button type="button" onClick={showFreshGuide} className="mt-2 px-4 py-2 rounded-xl border border-zinc-300 bg-white font-bold text-xs uppercase tracking-widest">Show recalculated guide</button> : null}
              {freshGuide && freshGuide.loading ? <p className="mt-2 text-zinc-500 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />Recalculating...</p> : null}
              {freshGuide && freshGuide.error ? <p role="alert" className="mt-2 font-bold text-red-800">{freshGuide.error}</p> : null}
              {freshGuide && freshGuide.guides ? <p className="mt-2 text-zinc-600">Shown above each wheel's spoke list.</p> : null}
            </section>
          ) : null}

          {view.wheels.map((w) => {
            const fg = guideNotSaved && freshGuide && freshGuide.guides ? freshGuide.guides : null;
            const guide = w.guide || (fg && fg.byPosition[w.position]) || null;
            return (
            <section key={w.position} className="os-wheel os-sec bg-white rounded-3xl border border-zinc-200 p-6" data-wheel={w.position}>
              <h3 className="os-heading text-xl font-black italic uppercase mb-4">{w.title} wheel</h3>
              <div className={w.hasDetail ? 'os-top grid md:grid-cols-2 gap-6' : 'os-top'}>
                <div>
                  <table className="text-sm w-full"><tbody>{w.facts.map(([k, v]) => <tr key={k}><td className="pr-4 py-1 text-zinc-500 font-bold align-top whitespace-nowrap">{k}</td><td className="py-1 font-medium">{v}</td></tr>)}</tbody></table>
                  <div className={`os-keep mt-4 p-3 rounded-2xl border text-sm font-bold ${w.notCalculated ? 'bg-red-50 border-red-300 text-red-800' : 'bg-zinc-50 border-zinc-200'}`}>
                    {w.lengthsText || 'No length text'}
                    {w.sides.length ? <div className="mt-2 font-medium space-y-0.5">{w.sides.map((s) => <div key={s.side}>{sideText(s)}</div>)}</div> : null}
                    {w.lengthsCaveat ? <div className="mt-2 font-medium text-amber-800">{w.lengthsCaveat}</div> : null}
                    {w.sourceText ? <div className="mt-2 text-xs font-medium text-zinc-500">{w.sourceText}</div> : null}
                  </div>
                  {w.supplied ? <p className="mt-3 text-sm text-blue-800 font-bold">{w.supplied}</p> : null}
                  {w.warnings.length ? <ul className="mt-3 list-disc ml-5 text-sm text-amber-800">{w.warnings.map((x, i) => <li key={i}>{x}</li>)}</ul> : null}
                </div>
                {w.hasDetail ? <div className="os-images flex flex-wrap gap-4">
                  {w.images.length === 0 ? <p className="text-sm text-zinc-400">No pictures for this wheel.</p> : null}
                  {w.images.map((im) => { const st = images[`${im.wheel}|${im.view}`] || {}; return (
                    <figure key={im.view} className="w-56" data-image={`${im.wheel}-${im.view}`}>
                      {st.url ? <img src={st.url} alt={im.caption} className="w-56 border border-zinc-200 rounded-xl" /> : <div className="w-56 h-56 border border-dashed border-zinc-300 rounded-xl flex items-center justify-center text-xs text-center p-3 text-zinc-500">{st.error ? st.error : (st.loading ? 'Loading picture...' : 'Waiting...')}</div>}
                      <figcaption className="text-xs text-zinc-500 mt-1">{im.caption}</figcaption>
                    </figure>); })}
                  {guide && w.images.length ? <BuildGuide beside guide={guide} heading={w.guide ? view.guideHeading : fg.heading} label={w.guide ? '' : freshGuide.label} /> : null}
                </div> : null}
              </div>
              {!w.hasDetail && !view.noStudioAll ? <p data-testid="no-studio" className="mt-4 text-sm text-zinc-500">{view.noStudioLine}</p> : null}
              {guide ? <BuildGuide screenOnly={w.hasDetail && w.images.length > 0} guide={guide} heading={w.guide ? view.guideHeading : fg.heading} label={w.guide ? '' : freshGuide.label} /> : null}
              {w.hasDetail ? <div className="os-spoke-grid grid md:grid-cols-2 gap-6 mt-6">
                <div>
                  <h4 className="os-heading font-black uppercase text-xs mb-2">Per-spoke list ({w.spokes.length})</h4>
                  <div className="os-spoke-screen"><table className="os-spoke-table text-sm w-full border-collapse"><thead><tr className="text-left text-zinc-500 border-b"><th className="py-1 pr-3">Spoke</th><th className="pr-3">Side</th><th>Color</th></tr></thead>
                    <tbody>{w.spokes.map((sp) => <tr key={sp.text + sp.side} className="border-b border-zinc-100"><td className="py-0.5 pr-3 font-bold">{sp.text}</td><td className="pr-3">{sp.sideLabel}{sp.high ? ' (high)' : ''}</td><td>{sp.color}</td></tr>)}</tbody></table></div>
                  <div className="hidden os-spoke-print">{splitForPrint(w.spokes).map((half, hi) => (
                    <table key={hi}><thead><tr className="text-left text-zinc-500 border-b"><th className="pr-3">Spoke</th><th className="pr-3">Side</th><th>Color</th></tr></thead>
                      <tbody>{half.map((sp) => <tr key={sp.text + sp.side} className="border-b border-zinc-100"><td className="pr-3 font-bold">{sp.text}</td><td className="pr-3">{sp.sideLabel}{sp.high ? ' (high)' : ''}</td><td>{sp.color}</td></tr>)}</tbody></table>))}</div>
                </div>
                <div className="os-lists text-sm space-y-4">
                  {w.lists.map((l) => <div key={l.side} className="os-keep"><h4 className="font-black uppercase text-xs mb-1">{l.label}{guide && guide.side === l.side ? <span data-testid="tension-side"> - tension side (set this one)</span> : null}</h4><p>{l.items.map((i) => `${i.text} ${i.color}`).join(', ')}</p></div>)}
                </div>
              </div> : null}
            </section>
            );
          })}

          {view.orderListStatus === 'present' && view.orderList ? <OrderListCard ol={view.orderList} /> : null}
          {view.orderListStatus === 'error' ? <section className="os-sec os-keep rounded-3xl border border-red-300 bg-red-50 p-6 text-sm" data-testid="order-list-error"><h3 className="font-black uppercase text-sm mb-1">I9 order list</h3><p className="font-bold text-red-800">{view.orderListNote || 'The I9 order list could not be built for this order.'}</p></section> : null}
          {view.orderListStatus === 'not-applicable' ? <p className="os-sec text-xs text-zinc-500 no-print" data-testid="order-list-na">Standard builds have no I9 order list.</p> : null}
          {view.orderListStatus === 'not-saved' ? (
            <section className="os-sec os-keep rounded-3xl border border-zinc-200 bg-white p-6 text-sm" data-testid="order-list-not-saved">
              <h3 className="font-black uppercase text-sm mb-1">I9 order list</h3>
              <p className="font-bold">Not saved with this sheet.</p>
              {!fresh ? <button type="button" onClick={showFresh} className="no-print mt-2 px-4 py-2 rounded-xl border border-zinc-300 bg-white font-bold text-xs uppercase tracking-widest">Show recalculated list</button> : null}
              {fresh && fresh.loading ? <p className="mt-2 text-zinc-500 flex items-center gap-2"><Loader2 size={14} className="animate-spin" />Recalculating...</p> : null}
              {fresh && fresh.error ? <p role="alert" className="mt-2 font-bold text-red-800">{fresh.error}</p> : null}
              {fresh && fresh.status && fresh.status !== 'present' ? <p className="mt-2 font-bold text-red-800">{fresh.note || 'The I9 order list could not be built for this order.'}</p> : null}
              {view.wheels.length ? <div className="mt-3 text-xs text-zinc-600"><strong>Saved lengths:</strong> {view.wheels.map((w) => w.title + ': ' + (w.lengthsText || 'no length text')).join(' | ')}</div> : null}
            </section>
          ) : null}
          {view.orderListStatus === 'not-saved' && fresh && fresh.list ? <OrderListCard ol={fresh.list} label={fresh.label} /> : null}

          {view.orderListStatus === 'legacy' && view.i9 ? (
            <section className="os-sec bg-white rounded-3xl border border-zinc-200 p-6 text-sm">
              <h3 className="os-heading text-xl font-black italic uppercase mb-3">I9 order list</h3>
              <pre className="whitespace-pre-wrap font-mono text-xs bg-zinc-50 border border-zinc-200 rounded-2xl p-4">{view.i9.text}</pre>
              {view.i9.linkUrl ? <p className="mt-3 no-print"><a href={view.i9.linkUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 font-black underline"><ExternalLink size={14} />Open I9 cart link</a> <span className="text-zinc-500">({view.i9.linkAdds}) - opens in your own browser, nothing is added automatically</span></p> : null}
              {view.i9.thomasText ? <p className="mt-3"><strong>Text for the dealer desk:</strong> {view.i9.thomasText}</p> : null}
              {view.i9.snapshotDate ? <p className="mt-2 text-xs text-zinc-500">I9 dealer list snapshot: {view.i9.snapshotDate}</p> : null}
            </section>
          ) : null}

          {view.chartSources.length ? <p className="text-xs text-zinc-500">Chart source: {view.chartSources.join(' | ')}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
