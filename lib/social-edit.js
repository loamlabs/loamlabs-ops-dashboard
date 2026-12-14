// lib/social-edit.js
// Social tab photo editor: the ONE picture engine. Plain JavaScript on pixel arrays, no browser and no file access, so the
// very same code runs in the browser (live preview, and the final file of a picture added from the PC) and in the NAS job
// (the final file of a picture from the NAS folder). Same code + same settings = the same picture.
//
// An edit is only SETTINGS, stored with the post's picture. The original file is never changed.
//   { v, rot (quarter turns clockwise 0..3), flipH, flipV, straighten (degrees), crop {x,y,w,h} (parts of the turned picture, 0..1) or null,
//     aspect (which crop preset is chosen, for the screen only), adj { slider: -100..100 or 0..100 }, bw, look (id), lookStrength 0..100 }
// Order of work: turn / flip / straighten / crop  ->  resize to the post size  ->  light and colour  ->  detail.

const prep = require('./social-prep');

// slider: [min, max, group, label]
const SLIDERS = {
    exposure: [-100, 100, 'light', 'Exposure'], brightness: [-100, 100, 'light', 'Brightness'], contrast: [-100, 100, 'light', 'Contrast'],
    highlights: [-100, 100, 'light', 'Highlights'], shadows: [-100, 100, 'light', 'Shadows'], whites: [-100, 100, 'light', 'Whites'], blacks: [-100, 100, 'light', 'Blacks'],
    saturation: [-100, 100, 'colour', 'Saturation'], vibrance: [-100, 100, 'colour', 'Vibrance'], temperature: [-100, 100, 'colour', 'Temperature'],
    tint: [-100, 100, 'colour', 'Tint'], hue: [-100, 100, 'colour', 'Hue'], bwTone: [-100, 100, 'colour', 'Tone'],
    sharpen: [0, 100, 'detail', 'Sharpen'], clarity: [-100, 100, 'detail', 'Clarity'], noise: [0, 100, 'detail', 'Noise reduction'],
    vignette: [-100, 100, 'detail', 'Vignette'], grain: [0, 100, 'detail', 'Grain'],
};
const SLIDER_KEYS = Object.keys(SLIDERS);
const SLIDER_HINTS = { temperature: 'cooler to warmer', tint: 'green to magenta', vignette: 'darker to lighter edges', bwTone: 'cool to warm', clarity: 'local contrast' };

// Ready-made looks: slider values added on top of the picture's own sliders at strength 100 (plus two things only a look sets: bw and fade).
const LOOKS = [
    { id: 'bw', name: 'Black and white', bw: 1, adj: { contrast: 10 } },
    { id: 'warm', name: 'Warm', adj: { temperature: 35, tint: 5, saturation: 5 } },
    { id: 'cool', name: 'Cool', adj: { temperature: -35, saturation: 3 } },
    { id: 'faded', name: 'Faded', fade: 0.7, adj: { contrast: -15, saturation: -15 } },
    { id: 'matte', name: 'Matte', fade: 0.5, adj: { blacks: 20, contrast: 5, highlights: -20, saturation: -10 } },
    { id: 'film', name: 'Film', fade: 0.25, adj: { contrast: 12, temperature: 10, saturation: -8, highlights: -15, grain: 30, vignette: -15 } },
    { id: 'contrast', name: 'High contrast', adj: { contrast: 45, blacks: -15, whites: 10, clarity: 15 } },
    { id: 'soft', name: 'Soft', adj: { contrast: -20, clarity: -30, highlights: -10, shadows: 15 } },
    { id: 'sepia', name: 'Sepia', bw: 1, fade: 0.2, adj: { bwTone: 65, contrast: 5 } },
    { id: 'daylight', name: 'Clean daylight', adj: { exposure: 8, whites: 12, temperature: -6, vibrance: 15, contrast: 8 } },
    { id: 'dusk', name: 'Dusk', adj: { exposure: -10, temperature: -15, tint: 22, contrast: 10, saturation: 5, vignette: -10 } },
    { id: 'moody', name: 'Dark and moody', fade: 0.15, adj: { exposure: -18, contrast: 20, shadows: -15, blacks: -10, saturation: -25, vignette: -35 } },
];
const LOOK_BY_ID = Object.fromEntries(LOOKS.map((l) => [l.id, l]));
const ASPECTS = [
    { id: '4:5', label: 'Feed portrait 4:5', ratio: 4 / 5 }, { id: '1:1', label: 'Square 1:1', ratio: 1 }, { id: '1.91:1', label: 'Landscape 1.91:1', ratio: 1.91 },
    { id: '9:16', label: 'Story and Reel 9:16', ratio: 9 / 16 }, { id: 'original', label: 'Original', ratio: null }, { id: 'free', label: 'Free', ratio: null },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const r5 = (v) => Math.round(v * 100000) / 100000;

function blankEdit() { return { v: 1, rot: 0, flipH: false, flipV: false, straighten: 0, crop: null, aspect: 'free', adj: Object.fromEntries(SLIDER_KEYS.map((k) => [k, 0])), bw: false, look: '', lookStrength: 100 }; }

/** the whole edit with every field present and inside its range (for the editor screen) */
function fullEdit(e) {
    const o = e && typeof e === 'object' ? e : {}, b = blankEdit();
    b.rot = ((Math.round(num(o.rot)) % 4) + 4) % 4; b.flipH = o.flipH === true; b.flipV = o.flipV === true;
    b.straighten = Math.round(clamp(num(o.straighten), -15, 15) * 10) / 10;
    const c = o.crop && typeof o.crop === 'object' ? o.crop : null;
    if (c) {
        const w = clamp(num(c.w, 1), 0.01, 4), h = clamp(num(c.h, 1), 0.01, 4);
        b.crop = { x: r5(clamp(num(c.x), -2, 2)), y: r5(clamp(num(c.y), -2, 2)), w: r5(w), h: r5(h) };
        if (!b.straighten && Math.abs(b.crop.x) < 1e-4 && Math.abs(b.crop.y) < 1e-4 && Math.abs(b.crop.w - 1) < 1e-4 && Math.abs(b.crop.h - 1) < 1e-4) b.crop = null;
    }
    b.aspect = ASPECTS.some((a) => a.id === o.aspect) ? o.aspect : 'free';
    const a = o.adj && typeof o.adj === 'object' ? o.adj : {};
    for (const k of SLIDER_KEYS) b.adj[k] = Math.round(clamp(num(a[k]), SLIDERS[k][0], SLIDERS[k][1]));
    b.bw = o.bw === true;
    b.look = LOOK_BY_ID[o.look] ? o.look : '';
    b.lookStrength = Math.round(clamp(num(o.lookStrength, 100), 0, 100));
    return b;
}
const geometryChanged = (b) => b.rot !== 0 || b.flipH || b.flipV || b.straighten !== 0 || !!b.crop;
const toneChanged = (b) => b.bw || (b.look && b.lookStrength > 0) || SLIDER_KEYS.some((k) => b.adj[k] !== 0);

/** the edit as stored with the post: null when nothing is changed (so an unedited picture is exactly as before this editor existed) */
function cleanEdit(e) {
    if (!e || typeof e !== 'object') return null;
    const b = fullEdit(e);
    if (!geometryChanged(b) && !toneChanged(b)) return null;
    if (!b.look || b.lookStrength === 0) { b.look = ''; b.lookStrength = 100; }
    return b;
}
/** a short fingerprint of the settings that change the picture ('' = no edit). The post-ready copy carries the fingerprint it was made with. */
function editKey(e) {
    const b = cleanEdit(e);
    if (!b) return '';
    const s = JSON.stringify([b.v, b.rot, b.flipH, b.flipV, b.straighten, b.crop ? [b.crop.x, b.crop.y, b.crop.w, b.crop.h] : 0, SLIDER_KEYS.map((k) => b.adj[k]), b.bw, b.look, b.lookStrength]);
    let h1 = 0x811c9dc5, h2 = 0x1b873593;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193); h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13); }
    return 'e' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
/** the look-and-tone part only (no crop, turn or flip): what "apply to all photos" and a saved look carry */
function toneOf(e) { const b = fullEdit(e); return { adj: { ...b.adj }, bw: b.bw, look: b.look, lookStrength: b.lookStrength }; }
function withTone(e, tone) { const b = fullEdit(e), t = fullEdit({ ...tone }); return { ...b, adj: t.adj, bw: t.bw, look: t.look, lookStrength: t.lookStrength }; }

/** the numbers the engine works with: every slider as -1..1 (or 0..1) after the look is added, plus bw (0..1) and fade (0..1) */
function effective(e) {
    const b = fullEdit(e), look = LOOK_BY_ID[b.look], s = look ? b.lookStrength / 100 : 0, p = {};
    for (const k of SLIDER_KEYS) p[k] = clamp(b.adj[k] + (look && look.adj[k] ? look.adj[k] * s : 0), SLIDERS[k][0], SLIDERS[k][1]) / 100;
    p.bw = Math.max(b.bw ? 1 : 0, look && look.bw ? s : 0);
    p.fade = look && look.fade ? look.fade * s : 0;
    return p;
}

// ---------------------------------------------------------------- geometry
/** size of the picture after the quarter turns */
function frameSize(e, w, h) { return (fullEdit(e).rot % 2) ? [h, w] : [w, h]; }
const rad = (deg) => (deg * Math.PI) / 180;

/** is this crop box (parts of the frame) completely inside the picture when the picture is turned by `deg`? */
function cropValid(c, fw, fh, deg) {
    const eps = 0.75;   // three quarters of a pixel of slack for rounding
    if (!(c.w > 0) || !(c.h > 0)) return false;
    if (!deg) return c.x * fw >= -eps && c.y * fh >= -eps && (c.x + c.w) * fw <= fw + eps && (c.y + c.h) * fh <= fh + eps;
    const cs = Math.cos(rad(deg)), sn = Math.sin(rad(deg));
    for (const [px, py] of [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]]) {
        const dx = (px - 0.5) * fw, dy = (py - 0.5) * fh;
        const fx = dx * cs + dy * sn, fy = -dx * sn + dy * cs;
        if (Math.abs(fx) > fw / 2 + eps || Math.abs(fy) > fh / 2 + eps) return false;
    }
    return true;
}
/** the biggest centered crop of shape `ratio` (width / height in pixels; null = the frame's own shape) */
function maxCrop(ratio, fw, fh, deg) {
    const A = ratio || fw / fh, cs = Math.abs(Math.cos(rad(deg || 0))), sn = Math.abs(Math.sin(rad(deg || 0)));
    const hw = Math.min((fw / 2) / (cs + sn / A), (fh / 2) / (sn + cs / A)) * 0.9995, hh = hw / A;
    return { x: r5(0.5 - hw / fw), y: r5(0.5 - hh / fh), w: r5((2 * hw) / fw), h: r5((2 * hh) / fh) };
}
/** a crop box that is surely inside the picture: the box itself when it is, otherwise it is shrunk and moved toward the middle as little as needed */
function fitCrop(c, fw, fh, deg) {
    if (cropValid(c, fw, fh, deg)) return c;
    const safe = maxCrop((c.w * fw) / (c.h * fh), fw, fh, deg);
    let lo = 0, hi = 1;
    for (let i = 0; i < 22; i++) { const t = (lo + hi) / 2; const m = mix(c, safe, t); if (cropValid(m, fw, fh, deg)) hi = t; else lo = t; }
    const m = mix(c, safe, hi);
    return { x: r5(m.x), y: r5(m.y), w: r5(m.w), h: r5(m.h) };
}
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
const cropOf = (e, fw, fh) => { const b = fullEdit(e); return b.crop || (b.straighten ? maxCrop(null, fw, fh, b.straighten) : { x: 0, y: 0, w: 1, h: 1 }); };

/**
 * The crop in pixels of a source of this size: w and h are whole pixels (the size of the cut-out), xf / yf / wf / hf are the exact,
 * unrounded place and size. The exact numbers are what is sampled, so a small editing copy and the big original show the very same part.
 */
function cropPixels(e, w, h) {
    const [fw, fh] = frameSize(e, w, h), c = cropOf(e, fw, fh);
    return { fw, fh, xf: c.x * fw, yf: c.y * fh, wf: c.w * fw, hf: c.h * fh, w: Math.max(1, Math.round(c.w * fw)), h: Math.max(1, Math.round(c.h * fh)) };
}
/** the size of the finished post picture and the shape warning ('' = allowed), from the ORIGINAL's upright size */
function outputSize(e, origW, origH, postType) {
    const c = cropPixels(e, origW, origH);
    const plan = prep.imagePlan(c.w, c.h, postType);
    return { width: plan.width, height: plan.height, warning: plan.warning, cropW: c.w, cropH: c.h };
}
/** { ok, refused, text } for the live shape check next to the crop frame */
function shapeCheck(e, origW, origH, postType) {
    const o = outputSize(e, origW, origH, postType);
    const r = o.cropW / o.cropH, shape = r >= 1 ? `${r.toFixed(2)}:1` : `1:${(1 / r).toFixed(2)}`;
    if (!o.warning) return { ok: true, refused: false, text: postType === 'story' ? `Shape ${shape}: fills a Story.` : `Shape ${shape}: allowed in the Instagram feed.` };
    return { ok: false, refused: /refuse/.test(o.warning), text: o.warning };
}
/** the nearest shape Instagram allows for this post type, centered, keeping the most picture; null when the shape is already allowed */
function nearestAllowedCrop(e, origW, origH, postType) {
    const b = fullEdit(e), [fw, fh] = frameSize(b, origW, origH), c = cropOf(b, fw, fh), r = (c.w * fw) / (c.h * fh);
    const want = postType === 'story' ? (Math.abs(r - 9 / 16) > 0.02 ? 9 / 16 : null) : r < prep.FEED_MIN_RATIO ? 0.8 : r > prep.FEED_MAX_RATIO ? 1.91 : null;
    if (!want) return null;
    // keep the middle of the present crop when the present crop is a plain box; otherwise the middle of the picture
    if (!b.straighten) {
        let w = c.w * fw, h = c.h * fh;
        if (w / h > want) w = h * want; else h = w / want;
        const cx = (c.x + c.w / 2) * fw, cy = (c.y + c.h / 2) * fh;
        return { crop: fitCrop({ x: r5((cx - w / 2) / fw), y: r5((cy - h / 2) / fh), w: r5(w / fw), h: r5(h / fh) }, fw, fh, 0), ratio: want };
    }
    return { crop: maxCrop(want, fw, fh, b.straighten), ratio: want };
}
/** a quarter turn (dir 1 = clockwise, -1 = the other way); the crop box turns with the picture */
function turned(e, dir) {
    const b = fullEdit(e); const c = b.crop;
    b.rot = (b.rot + (dir > 0 ? 1 : 3)) % 4;
    // the flips are done after the turn, so a turn of a flipped picture swaps which flip is which
    if (b.flipH !== b.flipV) { b.flipH = !b.flipH; b.flipV = !b.flipV; }
    if (c) b.crop = dir > 0 ? { x: r5(1 - c.y - c.h), y: c.x, w: c.h, h: c.w } : { x: c.y, y: r5(1 - c.x - c.w), w: c.h, h: c.w };
    return b;
}
function flipped(e, axis) {
    const b = fullEdit(e); const c = b.crop;
    if (axis === 'h') { b.flipH = !b.flipH; if (c) b.crop = { ...c, x: r5(1 - c.x - c.w) }; } else { b.flipV = !b.flipV; if (c) b.crop = { ...c, y: r5(1 - c.y - c.h) }; }
    b.straighten = -b.straighten;
    return b;
}

/**
 * Turn, flip, straighten and crop: returns the cropped part at the source's own resolution (no resizing yet).
 * @param {Uint8Array|Uint8ClampedArray|Buffer} src upright picture, `channels` (3 or 4) bytes a pixel
 * @returns {{ data: Uint8ClampedArray (4 bytes a pixel), width: number, height: number }}
 */
function geometry(src, sw, sh, channels, e) {
    const b = fullEdit(e), ch = channels === 3 ? 3 : 4;
    if (!geometryChanged(b)) {
        if (ch === 4) return { data: src instanceof Uint8ClampedArray ? src : new Uint8ClampedArray(src.buffer, src.byteOffset, src.length), width: sw, height: sh, same: true };
        const out = new Uint8ClampedArray(sw * sh * 4);
        for (let i = 0, j = 0; j < out.length; i += 3, j += 4) { out[j] = src[i]; out[j + 1] = src[i + 1]; out[j + 2] = src[i + 2]; out[j + 3] = 255; }
        return { data: out, width: sw, height: sh };
    }
    const p = cropPixels(b, sw, sh), W = p.w, H = p.h, out = new Uint8ClampedArray(W * H * 4);
    const cs = Math.cos(rad(b.straighten)), sn = Math.sin(rad(b.straighten)), straight = b.straighten !== 0;
    const fw = p.fw, fh = p.fh, rot = b.rot, fH = b.flipH, fV = b.flipV, maxX = sw - 1, maxY = sh - 1;
    const kx = p.wf / W, ky = p.hf / H, near = (v) => Math.abs(v - Math.round(v)) < 1e-6;
    // when the cut falls exactly on whole pixels the pixels are copied as they are; otherwise each new pixel is mixed from its four neighbours
    const copy = !straight && near(p.xf) && near(p.yf) && near(kx - 1) && near(ky - 1);
    for (let v = 0; v < H; v++) {
        for (let u = 0; u < W; u++) {
            // the point in the turned-and-flipped picture ("frame")
            let fx = p.xf + (u + 0.5) * kx, fy = p.yf + (v + 0.5) * ky;
            if (straight) { const dx = fx - fw / 2, dy = fy - fh / 2; fx = fw / 2 + dx * cs + dy * sn; fy = fh / 2 - dx * sn + dy * cs; }
            if (fV) fy = fh - fy;
            if (fH) fx = fw - fx;
            // back to the upright source
            let sx, sy;
            if (rot === 0) { sx = fx; sy = fy; } else if (rot === 1) { sx = fy; sy = sh - fx; } else if (rot === 2) { sx = sw - fx; sy = sh - fy; } else { sx = sw - fy; sy = fx; }
            sx -= 0.5; sy -= 0.5;
            const o = (v * W + u) * 4;
            if (copy) {
                const ix = sx < 0 ? 0 : sx > maxX ? maxX : Math.round(sx), iy = sy < 0 ? 0 : sy > maxY ? maxY : Math.round(sy), i = (iy * sw + ix) * ch;
                out[o] = src[i]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + 2];
            } else {
                if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
                if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;
                const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = x0 < maxX ? x0 + 1 : x0, y1 = y0 < maxY ? y0 + 1 : y0, ax = sx - x0, ay = sy - y0;
                const i00 = (y0 * sw + x0) * ch, i10 = (y0 * sw + x1) * ch, i01 = (y1 * sw + x0) * ch, i11 = (y1 * sw + x1) * ch;
                const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
                out[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
                out[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
                out[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
            }
            out[o + 3] = 255;
        }
    }
    return { data: out, width: W, height: H };
}

// ---------------------------------------------------------------- resize (Lanczos, the same on every machine)
function contributions(srcN, dstN) {
    const scale = srcN / dstN, fs = Math.max(1, scale), support = 3 * fs, list = new Array(dstN);
    for (let i = 0; i < dstN; i++) {
        const center = (i + 0.5) * scale, lo = Math.max(0, Math.floor(center - support)), hi = Math.min(srcN - 1, Math.ceil(center + support));
        const w = new Float32Array(hi - lo + 1); let sum = 0;
        for (let j = lo; j <= hi; j++) {
            const x = Math.abs((j + 0.5 - center) / fs);
            let k = 0;
            if (x < 1e-6) k = 1; else if (x < 3) { const px = Math.PI * x; k = (3 * Math.sin(px) * Math.sin(px / 3)) / (px * px); }
            w[j - lo] = k; sum += k;
        }
        for (let j = 0; j < w.length; j++) w[j] /= sum;
        list[i] = { lo, w };
    }
    return list;
}
/** resize a 4-bytes-a-pixel picture; returns a new 4-bytes-a-pixel array */
function resize(src, sw, sh, dw, dh) {
    if (sw === dw && sh === dh) return new Uint8ClampedArray(src);
    const cx = contributions(sw, dw), cy = contributions(sh, dh);
    const mid = new Float32Array(dw * sh * 3);
    for (let y = 0; y < sh; y++) {
        const row = y * sw * 4;
        for (let x = 0; x < dw; x++) {
            const c = cx[x], w = c.w; let r = 0, g = 0, b = 0, i = row + c.lo * 4;
            for (let k = 0; k < w.length; k++, i += 4) { const f = w[k]; r += src[i] * f; g += src[i + 1] * f; b += src[i + 2] * f; }
            const o = (y * dw + x) * 3; mid[o] = r; mid[o + 1] = g; mid[o + 2] = b;
        }
    }
    const out = new Uint8ClampedArray(dw * dh * 4);
    for (let y = 0; y < dh; y++) {
        const c = cy[y], w = c.w;
        for (let x = 0; x < dw; x++) {
            let r = 0, g = 0, b = 0, i = (c.lo * dw + x) * 3;
            for (let k = 0; k < w.length; k++, i += dw * 3) { const f = w[k]; r += mid[i] * f; g += mid[i + 1] * f; b += mid[i + 2] * f; }
            const o = (y * dw + x) * 4; out[o] = r + 0.5; out[o + 1] = g + 0.5; out[o + 2] = b + 0.5; out[o + 3] = 255;
        }
    }
    return out;
}

// ---------------------------------------------------------------- light and colour
const s2l = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const l2s = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const LR = 0.2126, LG = 0.7152, LB = 0.0722;

/** one value 0..1 through the light sliders */
function toneCurve(v, p) {
    if (p.exposure) {
        let x = s2l(v) * Math.pow(2, p.exposure * 2);
        if (x > 0.7) x = 0.7 + 0.3 * (1 - Math.exp(-(x - 0.7) / 0.3));   // a soft shoulder instead of a hard cut at white
        v = l2s(x);
    }
    if (p.brightness) v = Math.pow(v, Math.pow(2, -0.9 * p.brightness));
    if (p.contrast) { const k = Math.pow(2, 1.3 * p.contrast), a = Math.pow(v, k), b = Math.pow(1 - v, k); v = a + b > 0 ? a / (a + b) : v; }
    if (p.highlights) v += 0.9 * p.highlights * (v * v - v * v * v);
    if (p.shadows) v += 0.9 * p.shadows * v * (1 - v) * (1 - v);
    if (p.whites) v += 0.3 * p.whites * v * v * v;
    if (p.blacks) v += 0.2 * p.blacks * (1 - v) * (1 - v) * (1 - v);
    if (p.fade) v = 0.12 * p.fade + v * (1 - 0.16 * p.fade);
    return v < 0 ? 0 : v > 1 ? 1 : v;
}
function buildLuts(p) {
    let gr = 1 + 0.22 * p.temperature + 0.08 * p.tint, gg = 1 - 0.16 * p.tint, gb = 1 - 0.22 * p.temperature + 0.08 * p.tint;
    const n = LR * gr + LG * gg + LB * gb; gr /= n; gg /= n; gb /= n;
    const luts = [new Float32Array(256), new Float32Array(256), new Float32Array(256)], gains = [gr, gg, gb];
    for (let c = 0; c < 3; c++) for (let i = 0; i < 256; i++) luts[c][i] = 255 * toneCurve(Math.min(1, (i / 255) * gains[c]), p);
    return luts;
}
function colourMatrix(p) {
    const S = 1 + p.saturation, a = p.hue * Math.PI, c = Math.cos(a), s = Math.sin(a);
    // hue turn that keeps brightness, then saturation around brightness
    const h = [
        LR + c * (1 - LR) - s * LR, LG - c * LG - s * LG, LB - c * LB + s * (1 - LB),
        LR - c * LR + s * 0.143, LG + c * (1 - LG) + s * 0.140, LB - c * LB - s * 0.283,
        LR - c * LR - s * (1 - LR), LG - c * LG + s * LG, LB + c * (1 - LB) + s * LB,
    ];
    const st = [LR + S * (1 - LR), LG * (1 - S), LB * (1 - S), LR * (1 - S), LG + S * (1 - LG), LB * (1 - S), LR * (1 - S), LG * (1 - S), LB + S * (1 - LB)];
    const m = new Float64Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] = st[i * 3] * h[j] + st[i * 3 + 1] * h[3 + j] + st[i * 3 + 2] * h[6 + j];
    return m;
}

// ---------------------------------------------------------------- blur helpers (one plane of numbers)
function gaussPlane(src, w, h, sigma, tmp, out) {
    const r = Math.max(1, Math.ceil(sigma * 2.5)), k = new Float32Array(2 * r + 1); let sum = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    for (let y = 0; y < h; y++) { const row = y * w; for (let x = 0; x < w; x++) { let a = 0; for (let i = -r; i <= r; i++) { const xx = x + i; a += src[row + (xx < 0 ? 0 : xx >= w ? w - 1 : xx)] * k[i + r]; } tmp[row + x] = a; } }
    for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) { let a = 0; for (let i = -r; i <= r; i++) { const yy = y + i; a += tmp[(yy < 0 ? 0 : yy >= h ? h - 1 : yy) * w + x] * k[i + r]; } out[y * w + x] = a; } }
    return out;
}
function boxPass(src, dst, w, h, r, horizontal) {
    const n = 2 * r + 1;
    if (horizontal) {
        for (let y = 0; y < h; y++) { const row = y * w; let a = 0; for (let i = -r; i <= r; i++) a += src[row + (i < 0 ? 0 : i >= w ? w - 1 : i)];
            for (let x = 0; x < w; x++) { dst[row + x] = a / n; const add = x + r + 1, sub = x - r; a += src[row + (add >= w ? w - 1 : add)] - src[row + (sub < 0 ? 0 : sub)]; } }
    } else {
        for (let x = 0; x < w; x++) { let a = 0; for (let i = -r; i <= r; i++) a += src[(i < 0 ? 0 : i >= h ? h - 1 : i) * w + x];
            for (let y = 0; y < h; y++) { dst[y * w + x] = a / n; const add = y + r + 1, sub = y - r; a += src[(add >= h ? h - 1 : add) * w + x] - src[(sub < 0 ? 0 : sub) * w + x]; } }
    }
}
/** a wide blur (three box passes) for clarity */
function wideBlur(src, w, h, sigma, tmp, out) {
    if (sigma < 2.5) return gaussPlane(src, w, h, Math.max(0.3, sigma), tmp, out);
    const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2 - 0.5));
    boxPass(src, tmp, w, h, r, true); boxPass(tmp, out, w, h, r, false);
    boxPass(out, tmp, w, h, r, true); boxPass(tmp, out, w, h, r, false);
    boxPass(out, tmp, w, h, r, true); boxPass(tmp, out, w, h, r, false);
    return out;
}
function grainAt(x, y) {
    let h = Math.imul(x + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y + 0x7f4a7c15, 0xc2b2ae35);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
    return ((h & 0xffff) + ((h >>> 16) & 0xffff)) / 65535 - 1;   // -1..1, more often near 0
}

/**
 * Light, colour and detail on a picture that already has its post size. Changes `data` (4 bytes a pixel) in place.
 * @param {number} scale 1 for the real post size. A smaller, quick preview passes (its width / the post width) so blur sizes and grain shrink with it.
 * @param {boolean} flat true = leave out vignette and grain (used while the crop frame is shown over the whole picture)
 */
function renderPixels(data, w, h, e, { scale = 1, flat = false } = {}) {
    const b = fullEdit(e);
    if (!toneChanged(b)) return data;
    const p = effective(b), n = w * h;
    const luts = buildLuts(p), lr = luts[0], lg = luts[1], lb = luts[2];
    const useMatrix = p.saturation !== 0 || p.hue !== 0, m = useMatrix ? colourMatrix(p) : null;
    const vib = p.vibrance, bw = p.bw;
    let tr = 1, tg = 1, tb = 1;
    if (bw) { tr = 1 + 0.2 * p.bwTone; tg = 1 + 0.02 * p.bwTone; tb = 1 - 0.24 * p.bwTone; const k = LR * tr + LG * tg + LB * tb; tr /= k; tg /= k; tb /= k; }
    for (let i = 0, o = 0; i < n; i++, o += 4) {
        let r = lr[data[o]], g = lg[data[o + 1]], bl = lb[data[o + 2]];
        if (useMatrix) { const r2 = m[0] * r + m[1] * g + m[2] * bl, g2 = m[3] * r + m[4] * g + m[5] * bl, b2 = m[6] * r + m[7] * g + m[8] * bl; r = r2; g = g2; bl = b2; }
        if (vib) {
            const mx = r > g ? (r > bl ? r : bl) : (g > bl ? g : bl), mn = r < g ? (r < bl ? r : bl) : (g < bl ? g : bl);
            let sat = (mx - mn) / 255; if (sat > 1) sat = 1; else if (sat < 0) sat = 0;
            const f = 1 + vib * (1 - sat), y = LR * r + LG * g + LB * bl;
            r = y + (r - y) * f; g = y + (g - y) * f; bl = y + (bl - y) * f;
        }
        if (bw) { const y = LR * r + LG * g + LB * bl; r += (y * tr - r) * bw; g += (y * tg - g) * bw; bl += (y * tb - bl) * bw; }
        data[o] = r + 0.5; data[o + 1] = g + 0.5; data[o + 2] = bl + 0.5;
    }

    const doNoise = p.noise > 0, doClarity = p.clarity !== 0, doSharp = p.sharpen > 0, doVig = !flat && p.vignette !== 0, doGrain = !flat && p.grain > 0;
    if (!doNoise && !doClarity && !doSharp && !doVig && !doGrain) return data;
    const long = Math.max(w, h);
    let A = null, B = null, C = null;
    if (doNoise || doClarity || doSharp) { A = new Float32Array(n); B = new Float32Array(n); C = new Float32Array(n); }

    if (doNoise) {
        // smooth each colour where the change is small (noise), keep it where the change is big (an edge)
        const sigma = Math.max(0.35, 1.6 * scale), t = 6 + 16 * p.noise, wl = new Float32Array(256);
        for (let d = 0; d < 256; d++) wl[d] = p.noise * Math.exp(-(d * d) / (t * t));
        for (let c = 0; c < 3; c++) {
            for (let i = 0; i < n; i++) A[i] = data[i * 4 + c];
            gaussPlane(A, w, h, sigma, B, C);
            for (let i = 0; i < n; i++) { const d = C[i] - A[i], ad = d < 0 ? -d : d; data[i * 4 + c] = A[i] + d * wl[ad > 255 ? 255 : Math.round(ad)] + 0.5; }
        }
    }
    if (doClarity || doSharp) {
        const D = new Float32Array(n);   // what is added to every colour of a pixel
        for (let i = 0, o = 0; i < n; i++, o += 4) A[i] = LR * data[o] + LG * data[o + 1] + LB * data[o + 2];
        if (doClarity) {
            wideBlur(A, w, h, Math.max(0.6, 0.02 * long), B, C);   // the blur is a part of the picture's size, so it is the same at any size
            const k = 0.7 * p.clarity;
            for (let i = 0; i < n; i++) { const y = A[i] / 255, mid = 1 - (2 * y - 1) * (2 * y - 1); D[i] += k * (A[i] - C[i]) * mid; }
        }
        if (doSharp) {
            gaussPlane(A, w, h, Math.max(0.3, 1.0 * scale), B, C);
            const k = 1.6 * p.sharpen;
            for (let i = 0; i < n; i++) D[i] += k * (A[i] - C[i]);
        }
        for (let i = 0, o = 0; i < n; i++, o += 4) { const d = D[i]; data[o] = data[o] + d + 0.5; data[o + 1] = data[o + 1] + d + 0.5; data[o + 2] = data[o + 2] + d + 0.5; }
    }
    if (doVig || doGrain) {
        const cx = w / 2, cy = h / 2, v = p.vignette, amp = 28 * p.grain * Math.min(1, scale), inv = 1 / scale;
        for (let y = 0; y < h; y++) {
            const ny = (y + 0.5 - cy) / cy, gy = Math.floor(y * inv);
            for (let x = 0; x < w; x++) {
                const o = (y * w + x) * 4; let r = data[o], g = data[o + 1], bl = data[o + 2];
                if (doVig) {
                    const nx = (x + 0.5 - cx) / cx; let f = (Math.sqrt((nx * nx + ny * ny) / 2) - 0.3) / 0.7; f = f < 0 ? 0 : f > 1 ? 1 : f; f *= f;
                    if (v < 0) { const k = 1 + 0.75 * v * f; r *= k; g *= k; bl *= k; } else { const k = 0.6 * v * f; r += (255 - r) * k; g += (255 - g) * k; bl += (255 - bl) * k; }
                }
                if (doGrain) {
                    const yv = (LR * r + LG * g + LB * bl) / 255, q = 2 * yv - 1, d = grainAt(Math.floor(x * inv), gy) * amp * (1 - 0.6 * q * q);
                    r += d; g += d; bl += d;
                }
                data[o] = r + 0.5; data[o + 1] = g + 0.5; data[o + 2] = bl + 0.5;
            }
        }
    }
    return data;
}

/**
 * The whole job: from an upright source picture to the finished post picture.
 * @param src upright pixels (`channels` 3 or 4 bytes a pixel), any size  @param opts { origW, origH: the ORIGINAL's upright size (it sets the post size), postType }
 * @returns {{ data: Uint8ClampedArray (4 bytes a pixel), width, height, warning }}
 */
function renderFromSource(src, sw, sh, channels, e, { origW = sw, origH = sh, postType = 'photo' } = {}) {
    const size = outputSize(e, origW, origH, postType);
    if (!size.width) throw new Error(size.warning || 'The picture size could not be read.');
    const g = geometry(src, sw, sh, channels, e);
    const base = resize(g.data, g.width, g.height, size.width, size.height);
    renderPixels(base, size.width, size.height, e, { scale: 1 });
    return { data: base, width: size.width, height: size.height, warning: size.warning };
}

/**
 * Auto enhance: reads the picture (already cropped, 4 bytes a pixel) and returns slider values for exposure, contrast, blacks, whites,
 * temperature, tint and vibrance. They are ordinary slider values, so they can be undone and changed like any other.
 */
function autoEnhance(data, w, h) {
    const hist = new Uint32Array(256); let sr = 0, sg = 0, sb = 0, cnt = 0;
    const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 60000)));
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
        const o = (y * w + x) * 4, r = data[o], g = data[o + 1], b = data[o + 2];
        hist[Math.round(LR * r + LG * g + LB * b)]++; sr += r; sg += g; sb += b; cnt++;
    }
    const pct = (q) => { let a = 0; for (let i = 0; i < 256; i++) { a += hist[i]; if (a >= cnt * q) return i / 255; } return 1; };
    const p1 = pct(0.01), p50 = clamp(pct(0.5), 0.02, 0.98), p99 = pct(0.99);
    const out = { exposure: 0, contrast: 0, blacks: 0, whites: 0, temperature: 0, tint: 0, vibrance: 12 };
    if (p1 > 0.04) out.blacks = Math.round(clamp((-(p1 - 0.02) / (0.2 * Math.pow(1 - p1, 3))) * 100, -60, 0));
    if (p99 < 0.95 && p99 > 0.2) out.whites = Math.round(clamp(((0.97 - p99) / (0.3 * p99 * p99 * p99)) * 100, 0, 60));
    const target = 0.46;
    out.exposure = Math.round(clamp((Math.log2(s2l(target) / s2l(p50)) / 2) * 100 * 0.6, -45, 45));
    if (Math.abs(out.exposure) < 3) out.exposure = 0;
    out.contrast = p99 - p1 < 0.6 ? 15 : 6;
    if (cnt && sr > 0 && sg > 0 && sb > 0) {
        const q = Math.pow(sb / sr, 0.25);   // a part of the way to neutral, never the whole way (a red rim should stay red)
        out.temperature = Math.round(clamp(((q - 1) / (0.22 * (q + 1))) * 100, -20, 20));
        const qg = Math.pow((sr + sb) / 2 / sg, 0.25);
        out.tint = Math.round(clamp(((1 - qg) / (0.16 + 0.08 * qg)) * -100, -15, 15));
        if (Math.abs(out.temperature) < 3) out.temperature = 0;
        if (Math.abs(out.tint) < 3) out.tint = 0;
    }
    return out;
}

/** saved looks as stored: [{ name, tone }] (tone = sliders, bw, look, strength; never a crop) */
function cleanSavedLooks(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).map((l) => ({ name: String((l && l.name) || '').trim().slice(0, 40), tone: toneOf(l && l.tone) }))
        .filter((l) => l.name && !seen.has(l.name) && seen.add(l.name)).slice(0, 40);
}

module.exports = {
    SLIDERS, SLIDER_KEYS, SLIDER_HINTS, LOOKS, LOOK_BY_ID, ASPECTS, blankEdit, fullEdit, cleanEdit, editKey, toneOf, withTone, effective, geometryChanged, toneChanged,
    frameSize, cropValid, maxCrop, fitCrop, cropOf, cropPixels, outputSize, shapeCheck, nearestAllowedCrop, turned, flipped,
    geometry, resize, renderPixels, renderFromSource, autoEnhance, cleanSavedLooks, toneCurve,
};
