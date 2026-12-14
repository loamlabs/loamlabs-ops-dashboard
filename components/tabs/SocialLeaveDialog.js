import React, { useEffect, useRef } from 'react';

// The small "changes are not saved" popup of the Social tab (post window and photo editor).
// The first action is the default: it has the focus, so Enter presses it. Tab stays on the buttons.
const base = 'px-4 py-2 rounded-xl font-black uppercase italic text-[10px] border transition-all disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2';
const KIND = { keep: 'bg-black text-white border-black', primary: 'bg-green-600 text-white border-green-600', plain: 'bg-white text-zinc-700 border-zinc-300', danger: 'bg-white text-red-600 border-red-300' };

export default function SocialLeaveDialog({ title, note, actions }) {
  const box = useRef(null);
  useEffect(() => {
    const back = document.activeElement; box.current.querySelector('button').focus();
    return () => { if (back && back.isConnected && back.focus) back.focus(); };
  }, []);
  const tab = (ev) => {
    if (ev.key !== 'Tab') return;
    const all = [...box.current.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    ev.preventDefault(); all[i < 0 ? 0 : (i + (ev.shiftKey ? all.length - 1 : 1)) % all.length].focus();
  };
  return (
    <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4" tabIndex={-1} onKeyDown={tab} data-leave-dialog="1">
      <div ref={box} role="alertdialog" aria-modal="true" aria-labelledby="leave-title" className={`bg-white rounded-2xl w-full p-6 ${actions.length > 3 ? 'max-w-2xl' : 'max-w-lg'}`}>
        <div id="leave-title" className="font-black text-base text-zinc-900">{title}</div>
        {note ? <div className="mt-2 text-xs font-bold text-amber-700">{note}</div> : null}
        <div className="mt-5 flex flex-col sm:flex-row sm:flex-wrap sm:justify-end gap-2">
          {actions.map((a) => <button key={a.label} type="button" onClick={a.onClick} disabled={!!a.disabled} className={`${base} ${KIND[a.kind]}`}>{a.label}</button>)}
        </div>
      </div>
    </div>
  );
}
