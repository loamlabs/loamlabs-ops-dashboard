import React from 'react';

// The I9 build guide of one System wheel, above its per-spoke list. The title and lines are Backend 1's (_lib/system-build-guide.js, the same as the internal email): shown as given.
// Internal only (the dashboard); the whole block stays on one printed page.
// `beside`: the paper copy, set next to the last wheel picture (hidden on screen). A wheel with pictures prints that copy; the screen block above the spoke list then does not print.
export default function BuildGuide({ guide, heading, label, beside = false, screenOnly = false }) {
  const cls = beside ? 'os-guide os-guide-beside os-keep hidden text-sm' : `os-guide os-keep mt-6 p-4 rounded-2xl border border-zinc-300 bg-zinc-50 text-sm${screenOnly ? ' no-print' : ''}`;
  return (
    <div className={cls} data-testid={beside ? 'build-guide-paper' : 'build-guide'}>
      <h4 className="font-black uppercase text-xs mb-1">{heading}</h4>
      {label ? <p className="text-xs font-bold text-amber-800 mb-1" data-testid={beside ? 'build-guide-paper-label' : 'build-guide-label'}>{label}</p> : null}
      {guide.title ? <p className="font-bold">{guide.title}</p> : null}
      {guide.lines.map((line, i) => <p key={i} className={/^CHECK\b/.test(line) ? 'font-bold text-red-800' : ''}>{line}</p>)}
    </div>
  );
}
