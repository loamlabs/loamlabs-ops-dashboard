import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, Undo2, Redo2, RotateCcw, RotateCw, FlipHorizontal, FlipVertical, Wand2 } from 'lucide-react';
import * as E from '../../lib/social-edit';
import { imagePlan } from '../../lib/social-prep';
import SocialLeaveDialog from './SocialLeaveDialog';

// Photo editor of the Social tab. It only makes SETTINGS (crop, turn, sliders, look); the original file is never changed.
// The live preview and the final post picture are made by the same picture engine (lib/social-edit.js):
//   - a picture from the NAS folder: the preview works on a smaller editing copy, the NAS job makes the final file from the original;
//   - a picture added from this PC: this page makes the final file from the original and uploads it next to the original.

const JPEG_STEPS = [0.92, 0.86, 0.8, 0.7, 0.6];
const MAX_BYTES = 8 * 1024 * 1024;
const WORK_PX = 2600;
const tabBtn = 'px-3 py-2 text-[10px] font-black uppercase tracking-wide border-b-2';
const smallBtn = 'px-2.5 py-1.5 rounded-lg border border-zinc-600 text-[10px] font-black uppercase text-zinc-100 hover:bg-zinc-700 disabled:opacity-40';

const loadImage = (url) => new Promise((resolve, reject) => {
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('The picture could not be opened here. This browser cannot read this kind of file (for example HEIC), or the file is gone.'));
  img.src = url;
});
/** the upright pixels of a loaded picture, optionally made smaller (the browser turns phone photos upright by itself) */
function imagePixels(img, maxLong) {
  const s = maxLong ? Math.min(1, maxLong / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
  const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, canvas };
}
const pixelsToCanvas = (data, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0); return c; };
const canvasToBlob = (canvas, quality) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
async function uploadBlob(api, blob, name) {
  const u = await api({ action: 'upload_url', name, type: 'image/jpeg', size: blob.size });
  if (!u.ok) throw new Error(u.error || 'no upload address');
  const put = await fetch(u.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: blob });
  if (!put.ok) throw new Error(`the upload answered ${put.status}`);
  return u.publicUrl;
}
const baseName = (n) => String(n || 'photo').replace(/\.[^.]+$/, '');
/** uploads a small edited preview picture; '' when that did not work (the post still works without it) */
async function uploadThumb(api, data, w, h, name) {
  try {
    const s = Math.min(1, 360 / Math.max(w, h)), tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s));
    const blob = await canvasToBlob(pixelsToCanvas(E.resize(data, w, h, tw, th), tw, th), 0.75);
    return await uploadBlob(api, blob, baseName(name) + '-edited-thumb.jpg');
  } catch (e) { return ''; }
}

/**
 * A picture added from this PC: makes the final post picture from the ORIGINAL with the edit settings and uploads it.
 * Returns the fields to put on the post's picture. On a failure the picture gets a red note and no address, so it can never go out unedited.
 */
export async function saveEditedUpload({ media, edit, postType, api }) {
  const original = media.original || media.url, clean = E.cleanEdit(edit), thumb0 = media.thumb0 || media.thumb || original;
  if (!clean) return { edit: null, editKey: '', url: original, original, thumb: thumb0, thumb0, note: '' };
  try {
    const img = await loadImage(original), px = imagePixels(img);
    const r = E.renderFromSource(px.data, px.width, px.height, 4, clean, { origW: px.width, origH: px.height, postType });
    const canvas = pixelsToCanvas(r.data, r.width, r.height);
    let blob = null;
    for (const q of JPEG_STEPS) { blob = await canvasToBlob(canvas, q); if (blob && blob.size <= MAX_BYTES) break; blob = null; }
    if (!blob) throw new Error('the picture stays over 8 MB even at low quality');
    const url = await uploadBlob(api, blob, baseName(media.name) + '-edited.jpg');
    const thumb = (await uploadThumb(api, r.data, r.width, r.height, media.name)) || url;
    return { edit: clean, editKey: E.editKey(clean), original, url, thumb, thumb0, width: r.width, height: r.height, bytes: blob.size, origW: px.width, origH: px.height, note: r.warning || '' };
  } catch (e) {
    return { edit: clean, editKey: '', original, url: '', thumb0, note: ('EDIT FAILED: the post-ready picture could not be made with the edits (' + String(e.message || e).slice(0, 160) + '). Nothing is sent with this picture until it works.').slice(0, 300) };
  }
}
/** A picture from the NAS folder: the settings are stored, the old post-ready copy is dropped, and the NAS job makes the new one from the original. */
export function nasEditPatch(media, edit, postType, origW, origH) {
  const clean = E.cleanEdit(edit), w = origW || media.origW, h = origH || media.origH, thumb0 = media.thumb0 || media.thumb || '';
  const warning = w && h ? (clean ? E.outputSize(clean, w, h, postType).warning : imagePlan(w, h, postType).warning) : '';
  const patch = { edit: clean, prepared: false, url: '', width: null, height: null, note: warning, thumb0, thumb: clean ? media.thumb : thumb0 };
  if (w && h) { patch.origW = w; patch.origH = h; }
  return patch;
}

const geoKeyOf = (e) => JSON.stringify([e.rot, e.flipH, e.flipV, e.straighten, e.crop]);
const toneKeyOf = (e) => JSON.stringify(E.toneOf(e));
const GROUP_KEYS = { light: E.SLIDER_KEYS.filter((k) => E.SLIDERS[k][2] === 'light'), colour: E.SLIDER_KEYS.filter((k) => E.SLIDERS[k][2] === 'colour'), detail: E.SLIDER_KEYS.filter((k) => E.SLIDERS[k][2] === 'detail') };

function Slider({ k, value, onLive, onCommit }) {
  const [min, max, , label] = E.SLIDERS[k];
  return (
    <div className="mb-3">
      <div className="flex items-center justify-between text-[11px] text-zinc-200 mb-1">
        <span className="font-bold">{label}{E.SLIDER_HINTS[k] ? <span className="font-normal text-zinc-400"> · {E.SLIDER_HINTS[k]}</span> : null}</span>
        <button type="button" data-slider-number={k} title="Double-click (or tap) to reset this slider" onDoubleClick={() => onCommit(k, 0)} onClick={(ev) => { if (ev.nativeEvent && ev.nativeEvent.pointerType === 'touch') onCommit(k, 0); }}
          className={`min-w-[38px] text-right font-black tabular-nums rounded px-1 ${value !== 0 ? 'text-amber-300' : 'text-zinc-400'}`}>{value > 0 && min < 0 ? '+' : ''}{value}</button>
      </div>
      <input type="range" min={min} max={max} step={1} value={value} data-slider={k} onChange={(ev) => onLive(k, Number(ev.target.value))} onPointerUp={() => onCommit(k, null)} onKeyUp={() => onCommit(k, null)} onBlur={() => onCommit(k, null)} className="w-full accent-amber-400" />
    </div>
  );
}

export default function SocialPhotoEditor({ media, postType, photoCount = 1, api, looks = [], onLooks, nasJobVersion = 2, onDone, onClose }) {
  const [src, setSrc] = useState(null);                 // the editing copy: { data, width, height, canvas }, upright
  const [orig, setOrig] = useState(null);               // the ORIGINAL's upright size { w, h }: it sets the post size
  const [status, setStatus] = useState('Opening the picture...');
  const [failed, setFailed] = useState('');
  const [edit, setEditState] = useState(() => E.fullEdit(media.edit));
  const [tab, setTab] = useState('crop');
  const [zoom, setZoom] = useState('fit');
  const [compare, setCompare] = useState(false);
  const [busy, setBusy] = useState('');
  const [applyAll, setApplyAll] = useState(false);
  const [lookThumbs, setLookThumbs] = useState({});
  const [histInfo, setHistInfo] = useState({ i: 0, n: 1 });
  const [outInfo, setOutInfo] = useState(null);
  const [asking, setAsking] = useState(false);          // Cancel was pressed with changes: the popup
  const editRef = useRef(edit), hist = useRef({ list: [E.fullEdit(media.edit)], i: 0 }), dragging = useRef(false);
  const cache = useRef({}), cropTone = useRef({}), area = useRef(null), canvas = useRef(null), timer = useRef(null), cropDrag = useRef(null), straightenStart = useRef(null), wheelTimer = useRef(null);

  const setEdit = (e) => { editRef.current = e; setEditState(e); };
  const live = (e) => { dragging.current = true; setEdit(e); };
  const commit = useCallback((e) => {
    dragging.current = false;
    const h = hist.current, next = e || editRef.current;
    if (JSON.stringify(h.list[h.i]) !== JSON.stringify(next)) { h.list = h.list.slice(Math.max(0, h.i - 58), h.i + 1); h.list.push(next); h.i = h.list.length - 1; setHistInfo({ i: h.i, n: h.list.length }); }
    setEdit(next === editRef.current ? { ...next } : next);
  }, []);
  const undo = useCallback(() => { const h = hist.current; if (h.i > 0) { h.i--; dragging.current = false; setEdit(h.list[h.i]); setHistInfo({ i: h.i, n: h.list.length }); } }, []);
  const redo = useCallback(() => { const h = hist.current; if (h.i < h.list.length - 1) { h.i++; dragging.current = false; setEdit(h.list[h.i]); setHistInfo({ i: h.i, n: h.list.length }); } }, []);

  // ---- open the picture: the editing copy (NAS) or the original made smaller (PC upload)
  useEffect(() => {
    let stop = false, wait = null;
    const open = async (url, ow, oh) => {
      const img = await loadImage(url); if (stop) return;
      const px = imagePixels(img, WORK_PX);
      setOrig({ w: ow || img.naturalWidth, h: oh || img.naturalHeight }); setSrc(px); setStatus('');
    };
    const run = async () => {
      try {
        if (media.source !== 'nas') { await open(media.original || media.url); return; }
        for (let tries = 0; !stop; tries++) {
          const d = await api({ action: 'nas_want', files: [media.nasFile], retry: tries === 0 });   // only the first ask retries a failed copy
          const w = d && d.work && d.work[media.nasFile];
          if (w && w.url) { await open(w.url, w.origW, w.origH); return; }
          if (w && w.error) throw new Error(w.error);
          if (d && d.error) throw new Error(d.error);
          setStatus(tries < 30 ? 'The NAS job is making the editing copy of this picture. That takes up to a minute the first time.' : 'Still waiting for the NAS job. If this stays, check that the NAS job is running.');
          await new Promise((r) => { wait = setTimeout(r, 4000); });
        }
      } catch (e) { if (!stop) { setFailed(String(e.message || e)); setStatus(''); } }
    };
    run();
    return () => { stop = true; clearTimeout(wait); };
  }, [media.id]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- keyboard: undo, redo, hold B for "Before"
  useEffect(() => {
    const typing = (ev) => ev.target && (ev.target.tagName === 'TEXTAREA' || (ev.target.tagName === 'INPUT' && ev.target.type !== 'range'));
    const down = (ev) => {
      if (asking) { if (ev.key === 'Escape' && !ev.repeat) { ev.preventDefault(); setAsking(false); } return; }   // the popup is on top
      if (typing(ev)) return;
      const k = ev.key.toLowerCase();
      if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); }
      else if ((ev.ctrlKey || ev.metaKey) && k === 'y') { ev.preventDefault(); redo(); }
      else if (k === 'b' && !ev.ctrlKey && !ev.metaKey) setCompare(true);
    };
    const up = (ev) => { if (ev.key.toLowerCase() === 'b') setCompare(false); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [undo, redo, asking]);

  // Cancel, and closing the browser tab, ask first when this photo's settings are not the ones it was opened with
  const changed = E.editKey(edit) !== E.editKey(media.edit);
  const cancel = () => { if (changed) setAsking(true); else onClose(); };
  useEffect(() => {
    if (!changed) return undefined;
    const warn = (ev) => { ev.preventDefault(); ev.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  // ---- the picture after crop and resize, kept until the crop changes
  const ensureBase = (e) => {
    const c = cache.current, key = geoKeyOf(e) + '|' + postType;
    if (c.key !== key) {
      const size = E.outputSize(e, orig.w, orig.h, postType);
      const g = E.geometry(src.data, src.width, src.height, 4, e);
      c.w = size.width; c.h = size.height; c.base = E.resize(g.data, g.width, g.height, c.w, c.h);
      const s = Math.min(1, 640 / Math.max(c.w, c.h)); c.sw = Math.max(1, Math.round(c.w * s)); c.sh = Math.max(1, Math.round(c.h * s)); c.small = E.resize(c.base, c.w, c.h, c.sw, c.sh);
      const t = Math.min(1, 110 / Math.max(c.w, c.h)); c.tw = Math.max(1, Math.round(c.w * t)); c.th = Math.max(1, Math.round(c.h * t)); c.tiny = E.resize(c.small, c.sw, c.sh, c.tw, c.th);
      c.key = key;
    }
    return c;
  };
  const areaSize = () => { const r = area.current ? area.current.getBoundingClientRect() : { width: 800, height: 600 }; return [Math.max(120, r.width), Math.max(120, r.height)]; };
  const show = (data, w, h, boxW, boxH) => {
    const cv = canvas.current; if (!cv) return;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    cv.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    const [aw, ah] = areaSize(), s = zoom === '100' ? 1 : Math.min(1, (aw - 24) / boxW, (ah - 24) / boxH);
    cv.style.width = Math.round(boxW * s) + 'px'; cv.style.height = Math.round(boxH * s) + 'px';
  };

  // ---- the crop screen: the whole (turned) picture with the crop frame over it
  const cropLayout = (e) => {
    const [fw, fh] = E.frameSize(e, orig.w, orig.h), a = (e.straighten * Math.PI) / 180, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
    const [aw, ah] = areaSize(), k = Math.min((aw - 48) / (fw * cs + fh * sn), (ah - 48) / (fw * sn + fh * cs));
    const c = E.cropOf(e, fw, fh);
    return { fw, fh, aw, ah, k, c, left: aw / 2 + (c.x - 0.5) * fw * k, top: ah / 2 + (c.y - 0.5) * fh * k, width: c.w * fw * k, height: c.h * fh * k };
  };
  const drawCrop = (e) => {
    const cv = canvas.current; if (!cv) return;
    const L = cropLayout(e), ct = cropTone.current, tk = toneKeyOf(e);
    if (!ct.small) { const s = Math.min(1, 900 / Math.max(src.width, src.height)); ct.sw = Math.max(1, Math.round(src.width * s)); ct.sh = Math.max(1, Math.round(src.height * s)); ct.small = E.resize(src.data, src.width, src.height, ct.sw, ct.sh); }
    if (ct.key !== tk) { const d = new Uint8ClampedArray(ct.small); E.renderPixels(d, ct.sw, ct.sh, e, { scale: ct.sw / Math.min(1440, orig.w), flat: true }); ct.canvas = pixelsToCanvas(d, ct.sw, ct.sh); ct.key = tk; }
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(L.aw * dpr); cv.height = Math.round(L.ah * dpr); cv.style.width = L.aw + 'px'; cv.style.height = L.ah + 'px';
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, L.aw, L.ah);
    g.save(); g.translate(L.aw / 2, L.ah / 2); g.rotate((e.straighten * Math.PI) / 180); g.scale(e.flipH ? -1 : 1, e.flipV ? -1 : 1); g.rotate((e.rot * Math.PI) / 2);
    g.imageSmoothingQuality = 'high'; g.drawImage(ct.canvas, (-orig.w * L.k) / 2, (-orig.h * L.k) / 2, orig.w * L.k, orig.h * L.k); g.restore();
    // darken everything outside the frame
    g.fillStyle = 'rgba(0,0,0,0.6)'; g.beginPath(); g.rect(0, 0, L.aw, L.ah); g.rect(L.left, L.top, L.width, L.height); g.fill('evenodd');
    g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 1; g.beginPath();
    for (let i = 1; i < 3; i++) { g.moveTo(L.left + (L.width * i) / 3, L.top); g.lineTo(L.left + (L.width * i) / 3, L.top + L.height); g.moveTo(L.left, L.top + (L.height * i) / 3); g.lineTo(L.left + L.width, L.top + (L.height * i) / 3); }
    g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(L.left, L.top, L.width, L.height);
    g.fillStyle = '#fff';
    for (const [hx, hy] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) g.fillRect(L.left + L.width * hx - 5, L.top + L.height * hy - 5, 10, 10);
  };

  // ---- draw whenever something changes
  useEffect(() => {
    if (!src || !orig) return undefined;
    clearTimeout(timer.current);
    const e = edit;
    if (tab === 'crop') { drawCrop(e); setOutInfo(E.outputSize(e, orig.w, orig.h, postType)); return undefined; }
    if (compare) { show(src.data, src.width, src.height, src.width, src.height); return undefined; }
    const c = ensureBase(e);
    setOutInfo((o) => (o && o.width === c.w && o.height === c.h ? o : E.outputSize(e, orig.w, orig.h, postType)));
    const quick = () => { const d = new Uint8ClampedArray(c.small); E.renderPixels(d, c.sw, c.sh, e, { scale: c.sw / c.w }); show(d, c.sw, c.sh, c.w, c.h); };
    const full = () => { const d = new Uint8ClampedArray(c.base); E.renderPixels(d, c.w, c.h, e, { scale: 1 }); show(d, c.w, c.h, c.w, c.h); };
    if (zoom === '100') { timer.current = setTimeout(full, 0); }
    else if (dragging.current) quick();
    else { quick(); timer.current = setTimeout(full, 90); }   // the settled preview is the finished picture at its real post size
    return () => clearTimeout(timer.current);
  }, [src, orig, edit, tab, zoom, compare]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const r = () => setEditState((x) => ({ ...x })); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r); }, []);

  // ---- small pictures of the ready-made looks
  const lookBaseKey = src && orig && tab === 'looks' ? geoKeyOf(edit) + JSON.stringify(edit.adj) + edit.bw : '';
  useEffect(() => {
    if (!lookBaseKey) return;
    const c = ensureBase(edit), out = {};
    for (const l of E.LOOKS) { const d = new Uint8ClampedArray(c.tiny); E.renderPixels(d, c.tw, c.th, { ...edit, look: l.id, lookStrength: 100 }, { scale: c.tw / c.w }); out[l.id] = pixelsToCanvas(d, c.tw, c.th).toDataURL('image/jpeg', 0.8); }
    setLookThumbs(out);
  }, [lookBaseKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- crop frame: drag the frame, a side or a corner; the mouse wheel makes it smaller or bigger
  const ratioOf = (e, fw, fh) => { const a = E.ASPECTS.find((x) => x.id === e.aspect); return a && a.ratio ? a.ratio : e.aspect === 'original' ? fw / fh : null; };
  const handleAt = (L, x, y) => {
    const near = (a, b) => Math.abs(a - b) <= 14, l = L.left, t = L.top, r = L.left + L.width, b = L.top + L.height;
    const h = (near(y, t) ? 'n' : near(y, b) ? 's' : '') + (near(x, l) ? 'w' : near(x, r) ? 'e' : '');
    if (h && x >= l - 14 && x <= r + 14 && y >= t - 14 && y <= b + 14) return h;
    return x > l && x < r && y > t && y < b ? 'move' : '';
  };
  const dragged = (start, handle, dx, dy, A, fw, fh, deg) => {
    let l = start.x, t = start.y, r = start.x + start.w, b = start.y + start.h; const minW = 48 / fw, minH = 48 / fh;
    if (handle === 'move') {
      l += dx; r += dx; t += dy; b += dy;
      if (!deg) { const sx = l < 0 ? -l : r > 1 ? 1 - r : 0, sy = t < 0 ? -t : b > 1 ? 1 - b : 0; l += sx; r += sx; t += sy; b += sy; }
    } else {
      const W = handle.includes('w'), Ea = handle.includes('e'), N = handle.includes('n'), S = handle.includes('s');
      if (W) l = Math.min(l + dx, r - minW); if (Ea) r = Math.max(r + dx, l + minW); if (N) t = Math.min(t + dy, b - minH); if (S) b = Math.max(b + dy, t + minH);
      if (!deg) { l = Math.max(0, l); t = Math.max(0, t); r = Math.min(1, r); b = Math.min(1, b); }
      if (A) {
        let w = (r - l) * fw, h = (b - t) * fh;
        if ((W || Ea) && (N || S)) { if (w / h > A) w = h * A; else h = w / A; if (W) l = r - w / fw; else r = l + w / fw; if (N) t = b - h / fh; else b = t + h / fh; }
        else if (W || Ea) { const cy = (t + b) / 2; h = w / A; if (!deg) { const hm = 2 * Math.min(cy, 1 - cy) * fh; if (h > hm) { h = hm; w = h * A; if (W) l = r - w / fw; else r = l + w / fw; } } t = cy - h / fh / 2; b = cy + h / fh / 2; }
        else { const cx = (l + r) / 2; w = h * A; if (!deg) { const wm = 2 * Math.min(cx, 1 - cx) * fw; if (w > wm) { w = wm; h = w / A; if (N) t = b - h / fh; else b = t + h / fh; } } l = cx - w / fw / 2; r = cx + w / fw / 2; }
      }
    }
    return E.fitCrop({ x: l, y: t, w: r - l, h: b - t }, fw, fh, deg);
  };
  const pointer = (ev) => { const r = canvas.current.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  const onCropDown = (ev) => {
    if (tab !== 'crop' || !src) return;
    const [x, y] = pointer(ev), L = cropLayout(editRef.current), h = handleAt(L, x, y);
    if (!h) return;
    ev.preventDefault(); try { canvas.current.setPointerCapture(ev.pointerId); } catch (e2) { /* not needed */ }
    cropDrag.current = { h, x, y, start: L.c, L };
  };
  const onCropMove = (ev) => {
    const d = cropDrag.current;
    if (tab !== 'crop' || !src) return;
    const [x, y] = pointer(ev);
    if (!d) { const h = handleAt(cropLayout(editRef.current), x, y); canvas.current.style.cursor = h === 'move' ? 'move' : h === 'n' || h === 's' ? 'ns-resize' : h === 'e' || h === 'w' ? 'ew-resize' : h === 'nw' || h === 'se' ? 'nwse-resize' : h ? 'nesw-resize' : 'default'; return; }
    const e = editRef.current, { fw, fh, k } = d.L;
    live({ ...e, crop: dragged(d.start, d.h, (x - d.x) / (fw * k), (y - d.y) / (fh * k), ratioOf(e, fw, fh), fw, fh, e.straighten) });
  };
  const onCropUp = () => { if (cropDrag.current) { cropDrag.current = null; commit(); } };
  const onWheel = (ev) => {
    if (tab !== 'crop' || !src) return;
    const e = editRef.current, [fw, fh] = E.frameSize(e, orig.w, orig.h), c = E.cropOf(e, fw, fh), f = Math.exp(ev.deltaY * 0.0012);
    let w = Math.max(48 / fw, c.w * f), h = Math.max(48 / fh, c.h * f);
    if (w / c.w !== h / c.h) { const s = Math.max(w / c.w, h / c.h); w = c.w * s; h = c.h * s; }
    let next = { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h };
    if (f > 1 && !E.cropValid(next, fw, fh, e.straighten)) next = E.fitCrop(next, fw, fh, e.straighten);
    live({ ...e, crop: next }); clearTimeout(wheelTimer.current); wheelTimer.current = setTimeout(() => commit(), 350);
  };

  // ---- the tools
  const setAdj = (k, v, done) => { const e = editRef.current, next = { ...e, adj: { ...e.adj, [k]: v } }; if (done) commit(next); else live(next); };
  const sliderCommit = (k, v) => { if (v === null) commit(); else setAdj(k, v, true); };
  const setAspect = (id) => {
    const e = editRef.current, [fw, fh] = E.frameSize(e, orig.w, orig.h), a = E.ASPECTS.find((x) => x.id === id);
    if (id === 'free') { commit({ ...e, aspect: id }); return; }
    const crop = E.maxCrop(a.ratio, fw, fh, e.straighten);
    commit({ ...e, aspect: id, crop: id === 'original' && !e.straighten ? null : crop });
  };
  const straighten = (v, done) => {
    const e = editRef.current, [fw, fh] = E.frameSize(e, orig.w, orig.h);
    if (!straightenStart.current) straightenStart.current = e.crop || { x: 0, y: 0, w: 1, h: 1 };
    const next = { ...e, straighten: v, crop: E.fitCrop(straightenStart.current, fw, fh, v) };
    if (!v && next.crop.w > 0.9999 && next.crop.h > 0.9999) next.crop = null;
    if (done) { straightenStart.current = null; commit(next); } else live(next);
  };
  const nearest = () => { const e = editRef.current, n = E.nearestAllowedCrop(e, orig.w, orig.h, postType); if (n) commit({ ...e, crop: n.crop, aspect: (E.ASPECTS.find((a) => a.ratio && Math.abs(a.ratio - n.ratio) < 0.01) || { id: 'free' }).id }); };
  const resetTool = (which) => {
    const e = editRef.current, b = E.blankEdit();
    if (which === 'all') commit(b);
    else if (which === 'crop') commit({ ...e, rot: 0, flipH: false, flipV: false, straighten: 0, crop: null, aspect: 'free' });
    else if (which === 'looks') commit({ ...e, look: '', lookStrength: 100 });
    else commit({ ...e, adj: { ...e.adj, ...Object.fromEntries(GROUP_KEYS[which].map((k) => [k, 0])) }, bw: which === 'colour' ? false : e.bw });
  };
  const auto = () => { const e = editRef.current, c = ensureBase(e); commit({ ...e, adj: { ...e.adj, ...E.autoEnhance(c.small, c.sw, c.sh) } }); };
  const saveLook = async () => {
    const name = window.prompt('Name for this look. The light, colour, detail and look settings of this photo are saved under it (not the crop).');
    if (!name || !name.trim()) return;
    const d = await api({ action: 'looks', looks: [...looks.filter((l) => l.name !== name.trim()), { name: name.trim(), tone: E.toneOf(editRef.current) }] });
    if (d && d.ok && onLooks) onLooks(d.looks);
  };
  const removeLook = async (name) => { if (!window.confirm(`Remove the saved look "${name}"?`)) return; const d = await api({ action: 'looks', looks: looks.filter((l) => l.name !== name) }); if (d && d.ok && onLooks) onLooks(d.looks); };

  const done = async () => {
    const e = editRef.current, unchanged = E.editKey(e) === E.editKey(media.edit) && !(media.note || '').startsWith('EDIT FAILED');
    const tone = applyAll ? E.toneOf(e) : null;
    if (unchanged) { if (tone) onDone(null, tone); else onClose(); return; }
    setBusy(media.source === 'nas' ? 'Saving the edit settings...' : 'Making the post-ready picture from the original...');
    await new Promise((r) => setTimeout(r, 30));
    try {
      let patch;
      if (media.source === 'nas') {
        patch = nasEditPatch(media, e, postType, orig.w, orig.h);
        if (patch.edit) { const c = ensureBase(e), d = new Uint8ClampedArray(c.small); E.renderPixels(d, c.sw, c.sh, e, { scale: c.sw / c.w }); const t = await uploadThumb(api, d, c.sw, c.sh, media.name); if (t) patch.thumb = t; }
      } else patch = await saveEditedUpload({ media, edit: e, postType, api });
      onDone(patch, tone);
    } finally { setBusy(''); }
  };

  const shape = orig ? E.shapeCheck(edit, orig.w, orig.h, postType) : null;
  const canNearest = orig ? !!E.nearestAllowedCrop(edit, orig.w, orig.h, postType) : false;
  const ready = !!src && !!orig;
  const TABS = [['crop', 'Crop'], ['light', 'Light'], ['colour', 'Colour'], ['detail', 'Detail'], ['looks', 'Looks']];

  return (
    <div className="fixed inset-0 z-[60] bg-zinc-900 text-white flex flex-col" data-photo-editor="1">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-zinc-700 bg-zinc-950">
        <div className="font-black text-sm mr-2 truncate max-w-[260px]" title={media.name}>Edit photo · {media.name}</div>
        <button disabled={!ready || histInfo.i === 0} onClick={undo} title="Undo (Ctrl+Z)" className={`${smallBtn} flex items-center gap-1`}><Undo2 size={12} /> Undo</button>
        <button disabled={!ready || histInfo.i >= histInfo.n - 1} onClick={redo} title="Redo (Ctrl+Shift+Z or Ctrl+Y)" className={`${smallBtn} flex items-center gap-1`}><Redo2 size={12} /> Redo</button>
        <button disabled={!ready || tab === 'crop'} onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)} title="Hold to see the original (or hold the B key)" className={`${smallBtn} ${compare ? 'bg-amber-400 text-black' : ''}`}>Before (hold)</button>
        <button disabled={!ready || tab === 'crop'} onClick={() => setZoom(zoom === '100' ? 'fit' : '100')} title="Show the post picture at its real size, to judge sharpness" className={`${smallBtn} ${zoom === '100' ? 'bg-amber-400 text-black' : ''}`}>{zoom === '100' ? 'Fit to screen' : 'Zoom 100%'}</button>
        <button disabled={!ready} onClick={() => resetTool('all')} className={smallBtn}>Reset all</button>
        <span className="text-[10px] text-zinc-400 hidden lg:inline">The original file is never changed.</span>
        <span className="ml-auto flex items-center gap-2">
          {outInfo && outInfo.width ? <span className="text-[10px] text-zinc-400">Post picture: {outInfo.width} x {outInfo.height}</span> : null}
          <button onClick={cancel} disabled={!!busy} data-editor-cancel="1" className={`${smallBtn} flex items-center gap-1`}><X size={12} /> Cancel</button>
          <button onClick={done} disabled={!ready || !!busy} className="px-4 py-1.5 rounded-lg bg-green-600 text-white text-[10px] font-black uppercase disabled:opacity-40">Done</button>
        </span>
      </div>
      {media.source === 'nas' && nasJobVersion < 2 && <div className="px-3 py-2 bg-red-600 text-white text-xs font-bold">The NAS job still runs the version from before the photo editor. Restart it once (Docker app, Project, social, Stop, then Start); until then an edited photo from the folder stays waiting and is not sent.</div>}
      {busy && <div className="px-3 py-2 bg-amber-400 text-black text-xs font-black">{busy}</div>}

      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <div ref={area} className={`flex-1 min-h-[240px] relative bg-zinc-900 ${zoom === '100' && tab !== 'crop' ? 'overflow-auto' : 'overflow-hidden flex items-center justify-center'}`}>
          {!ready && !failed && <div className="p-6 text-sm font-bold text-zinc-300 max-w-md text-center">{status}</div>}
          {failed && <div className="p-6 text-sm font-bold text-red-300 max-w-md text-center">{failed}</div>}
          <canvas ref={canvas} data-editor-canvas={tab === 'crop' ? 'crop' : 'result'} onPointerDown={onCropDown} onPointerMove={onCropMove} onPointerUp={onCropUp} onPointerCancel={onCropUp} onWheel={onWheel}
            style={{ display: ready ? 'block' : 'none', touchAction: tab === 'crop' ? 'none' : 'auto', margin: zoom === '100' && tab !== 'crop' ? '12px' : undefined }} />
          {compare && tab !== 'crop' && <div className="absolute top-3 left-3 px-2 py-1 rounded bg-black/70 text-[10px] font-black uppercase">Before: the original</div>}
        </div>

        <div className="w-full md:w-[340px] max-h-[46vh] md:max-h-none overflow-auto bg-zinc-800 border-t md:border-t-0 md:border-l border-zinc-700">
          <div className="flex border-b border-zinc-700 sticky top-0 bg-zinc-800 z-10">
            {TABS.map(([id, label]) => <button key={id} disabled={!ready} onClick={() => { setTab(id); if (id === 'crop') setZoom('fit'); }} className={`${tabBtn} flex-1 ${tab === id ? 'border-amber-400 text-white' : 'border-transparent text-zinc-400'}`}>{label}</button>)}
          </div>
          {ready && <div className="p-3">
            {tab === 'crop' && <>
              <div className="text-[10px] font-black uppercase text-zinc-400 mb-1">Shape</div>
              <div className="grid grid-cols-2 gap-1.5 mb-3">{E.ASPECTS.map((a) => <button key={a.id} onClick={() => setAspect(a.id)} className={`${smallBtn} ${edit.aspect === a.id ? 'bg-amber-400 text-black border-amber-400 hover:bg-amber-300' : ''}`}>{a.label}</button>)}</div>
              <div data-shape-check={shape.ok ? 'ok' : shape.refused ? 'refused' : 'warn'} className={`mb-3 p-2 rounded-lg text-[11px] font-bold ${shape.ok ? 'bg-green-700 text-white' : shape.refused ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{shape.text}</div>
              <button disabled={!canNearest} onClick={nearest} className={`${smallBtn} w-full mb-3`}>Crop to the nearest allowed shape</button>
              <div className="text-[10px] font-black uppercase text-zinc-400 mb-1">Turn and flip</div>
              <div className="grid grid-cols-4 gap-1.5 mb-3">
                <button onClick={() => commit(E.turned(editRef.current, -1))} title="Turn 90 degrees left" className={`${smallBtn} flex justify-center`}><RotateCcw size={14} /></button>
                <button onClick={() => commit(E.turned(editRef.current, 1))} title="Turn 90 degrees right" className={`${smallBtn} flex justify-center`}><RotateCw size={14} /></button>
                <button onClick={() => commit(E.flipped(editRef.current, 'h'))} title="Flip left to right" className={`${smallBtn} flex justify-center ${edit.flipH ? 'bg-zinc-600' : ''}`}><FlipHorizontal size={14} /></button>
                <button onClick={() => commit(E.flipped(editRef.current, 'v'))} title="Flip top to bottom" className={`${smallBtn} flex justify-center ${edit.flipV ? 'bg-zinc-600' : ''}`}><FlipVertical size={14} /></button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-200 mb-1"><span className="font-bold">Straighten</span>
                <button type="button" title="Double-click (or tap) to reset" onDoubleClick={() => straighten(0, true)} onClick={(ev) => { if (ev.nativeEvent && ev.nativeEvent.pointerType === 'touch') straighten(0, true); }} className={`font-black tabular-nums ${edit.straighten ? 'text-amber-300' : 'text-zinc-400'}`}>{edit.straighten > 0 ? '+' : ''}{edit.straighten.toFixed(1)}°</button></div>
              <input type="range" min={-15} max={15} step={0.1} value={edit.straighten} data-slider="straighten" onChange={(ev) => straighten(Number(ev.target.value), false)} onPointerUp={() => { straightenStart.current = null; commit(); }} onKeyUp={() => { straightenStart.current = null; commit(); }} className="w-full accent-amber-400 mb-3" />
              <div className="text-[10px] text-zinc-400 mb-3">Drag the frame, a side or a corner. The mouse wheel makes the frame smaller or bigger.</div>
              <button onClick={() => resetTool('crop')} className={smallBtn}>Reset crop</button>
            </>}
            {(tab === 'light' || tab === 'colour' || tab === 'detail') && <>
              {tab === 'colour' && <label className="flex items-center gap-2 text-[11px] font-bold text-zinc-200 mb-3"><input type="checkbox" checked={edit.bw} onChange={(ev) => commit({ ...editRef.current, bw: ev.target.checked })} /> Black and white</label>}
              {GROUP_KEYS[tab].filter((k) => k !== 'bwTone' || edit.bw || (E.LOOK_BY_ID[edit.look] && E.LOOK_BY_ID[edit.look].bw)).map((k) => <Slider key={k} k={k} value={edit.adj[k]} onLive={(kk, v) => setAdj(kk, v, false)} onCommit={sliderCommit} />)}
              <button onClick={() => resetTool(tab)} className={smallBtn}>Reset {tab}</button>
            </>}
            {tab === 'looks' && <>
              <button onClick={auto} className={`${smallBtn} w-full mb-3 flex items-center justify-center gap-1`}><Wand2 size={12} /> Auto enhance</button>
              <div className="text-[10px] font-black uppercase text-zinc-400 mb-1">Ready-made looks</div>
              <div className="grid grid-cols-3 gap-1.5 mb-3">
                <button onClick={() => commit({ ...editRef.current, look: '' })} className={`rounded-lg border p-1 text-[10px] font-bold ${!edit.look ? 'border-amber-400 text-white' : 'border-zinc-600 text-zinc-300'}`}><div className="h-14 rounded bg-zinc-700 flex items-center justify-center">None</div>No look</button>
                {E.LOOKS.map((l) => <button key={l.id} data-look={l.id} onClick={() => commit({ ...editRef.current, look: l.id, lookStrength: editRef.current.look ? editRef.current.lookStrength : 100 })} className={`rounded-lg border p-1 text-[10px] font-bold ${edit.look === l.id ? 'border-amber-400 text-white' : 'border-zinc-600 text-zinc-300'}`}>
                  {lookThumbs[l.id] ? <img src={lookThumbs[l.id]} alt="" className="h-14 w-full object-cover rounded" /> : <div className="h-14 rounded bg-zinc-700" />}{l.name}</button>)}
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-200 mb-1"><span className="font-bold">Look strength</span>
                <button type="button" title="Double-click (or tap) to reset" onDoubleClick={() => commit({ ...editRef.current, lookStrength: 100 })} onClick={(ev) => { if (ev.nativeEvent && ev.nativeEvent.pointerType === 'touch') commit({ ...editRef.current, lookStrength: 100 }); }} className="font-black tabular-nums text-zinc-300">{edit.lookStrength}</button></div>
              <input type="range" min={0} max={100} step={1} disabled={!edit.look} value={edit.lookStrength} data-slider="lookStrength" onChange={(ev) => live({ ...editRef.current, lookStrength: Number(ev.target.value) })} onPointerUp={() => commit()} onKeyUp={() => commit()} className="w-full accent-amber-400 mb-3 disabled:opacity-40" />
              <div className="text-[10px] font-black uppercase text-zinc-400 mb-1">My saved looks</div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {looks.length === 0 && <span className="text-[11px] text-zinc-400">None saved yet.</span>}
                {looks.map((l) => <span key={l.name} className="inline-flex items-center rounded-lg border border-zinc-600 text-[10px] font-bold">
                  <button data-saved-look={l.name} onClick={() => commit(E.withTone(editRef.current, l.tone))} className="px-2 py-1 hover:bg-zinc-700 rounded-l-lg">{l.name}</button>
                  <button onClick={() => removeLook(l.name)} title="Remove this saved look" className="px-1.5 py-1 text-zinc-400 hover:text-red-300 border-l border-zinc-600"><X size={10} /></button></span>)}
              </div>
              <button onClick={saveLook} className={`${smallBtn} w-full mb-3`}>Save these settings as a look</button>
              {photoCount > 1 && <label className="flex items-start gap-2 text-[11px] font-bold text-zinc-200 mb-3 p-2 rounded-lg border border-zinc-600"><input type="checkbox" checked={applyAll} onChange={(ev) => setApplyAll(ev.target.checked)} className="mt-0.5" /> <span>Apply this look to all photos<span className="block font-normal text-zinc-400">When you press Done, the light, colour, detail and look of this photo go to all {photoCount} photos of the post. Each photo keeps its own crop.</span></span></label>}
              <button onClick={() => resetTool('looks')} className={smallBtn}>Reset look</button>
            </>}
            <div className="mt-4 text-[10px] text-zinc-500">Double-click a number to reset that slider. Ctrl+Z undo, Ctrl+Shift+Z redo, hold B for before.</div>
          </div>}
        </div>
      </div>
      {asking && <SocialLeaveDialog title="You have changes to this photo that are not saved."
        actions={[{ label: 'Keep editing', kind: 'keep', onClick: () => setAsking(false) }, { label: 'Leave without saving', kind: 'danger', onClick: onClose }]} />}
    </div>
  );
}
