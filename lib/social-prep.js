// lib/social-prep.js
// PURE planning for the NAS job's photo and video prep (no file access here, so it can be tested anywhere).
// Instagram's requirements as read from Meta's IG User Media reference on Dec 13 2026:
//   photo: JPEG only, 8 MB max, width 320 to 1440, shape between 4:5 (0.8) and 1.91:1 for the feed; a Story is best at 9:16
//   video: MP4 or MOV with the index at the front, H264 (or HEVC), 4:2:0, 23 to 60 frames a second, width up to 1920, up to 25 Mbps,
//          AAC audio up to 48 kHz at 128 kbps; Reel 3 seconds to 15 minutes and 300 MB; Story video 3 to 60 seconds and 100 MB
// The dashboard's file storage takes 50 MB per file (Supabase free plan), so a prepared video is also made to fit under that.

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'heic', 'heif', 'avif'];
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mts', 'm2ts', 'avi', 'mkv'];
const RAW_EXT = ['rw2', 'raw', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'orf'];
const IMAGE_MAX_BYTES = 8 * 1024 * 1024, IMAGE_MAX_WIDTH = 1440, IMAGE_MIN_WIDTH = 320;
const FEED_MIN_RATIO = 0.8, FEED_MAX_RATIO = 1.91;
const STORAGE_MAX_BYTES = 50 * 1024 * 1024;          // per file, dashboard storage
const VIDEO_TARGET_BYTES = 46 * 1024 * 1024;         // aim a little under the storage limit
const VIDEO_LIMITS = { reel: { minSec: 3, maxSec: 900 }, story: { minSec: 3, maxSec: 60 }, carousel: { minSec: 3, maxSec: 900 } };

const extOf = (name) => { const m = /\.([A-Za-z0-9]+)$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
/** 'image' | 'video' | 'raw' | null (hidden files and anything else are ignored) */
function kindOf(name) {
    const n = String(name || '');
    if (!n || n.startsWith('.') || n.startsWith('~') || /^thumbs\.db$|^desktop\.ini$/i.test(n)) return null;
    const e = extOf(n);
    return IMAGE_EXT.includes(e) ? 'image' : VIDEO_EXT.includes(e) ? 'video' : RAW_EXT.includes(e) ? 'raw' : null;
}

/**
 * What to do with a photo of this size for this post type.
 * @returns {{ width:number, height:number, warning:string }} the size to resize to (never enlarged past the original unless under 320) and a warning for Jerry ('' = fine)
 */
function imagePlan(width, height, postType) {
    const w = Number(width), h = Number(height);
    if (!(w > 0) || !(h > 0)) return { width: 0, height: 0, warning: 'The picture size could not be read.' };
    const scale = w > IMAGE_MAX_WIDTH ? IMAGE_MAX_WIDTH / w : w < IMAGE_MIN_WIDTH ? IMAGE_MIN_WIDTH / w : 1;
    const out = { width: Math.round(w * scale), height: Math.round(h * scale), warning: '' };
    const ratio = w / h;
    if (postType === 'story') {
        if (Math.abs(ratio - 9 / 16) > 0.02) out.warning = `Shape ${ratioText(ratio)}: a Story fills the screen at 9:16 (upright). Instagram will add bars or crop.`;
    } else if (ratio < FEED_MIN_RATIO - 0.005) out.warning = `Shape ${ratioText(ratio)} is taller than Instagram allows in the feed (4:5 at most). Crop it, or Instagram will refuse it.`;
    else if (ratio > FEED_MAX_RATIO + 0.005) out.warning = `Shape ${ratioText(ratio)} is wider than Instagram allows in the feed (1.91:1 at most). Crop it, or Instagram will refuse it.`;
    return out;
}
function ratioText(r) { return r >= 1 ? `${r.toFixed(2)}:1` : `1:${(1 / r).toFixed(2)}`; }

/** JPEG quality steps to try until the file is under 8 MB */
const JPEG_QUALITIES = [90, 84, 78, 70, 62];

/**
 * ffmpeg arguments and warnings for a video.
 * @param {object} info { width, height, durationSec, fps } from ffprobe  @param {string} postType 'reel' | 'story' | 'carousel'
 * @returns {{ ok:boolean, error?:string, args?:string[], warning:string, videoKbps?:number }} args do NOT include input and output (the job adds -i <in> ... <out>)
 */
function videoPlan(info, postType) {
    const w = Number(info.width), h = Number(info.height), dur = Number(info.durationSec), fps = Number(info.fps) || 30;
    if (!(w > 0) || !(h > 0) || !(dur > 0)) return { ok: false, error: 'The video could not be read (no size or length).', warning: '' };
    const lim = VIDEO_LIMITS[postType] || VIDEO_LIMITS.reel;
    if (dur < lim.minSec) return { ok: false, error: `The video is ${dur.toFixed(1)} seconds; Instagram needs at least ${lim.minSec}.`, warning: '' };
    if (dur > lim.maxSec) return { ok: false, error: `The video is ${fmtDur(dur)}; a ${postType === 'story' ? 'Story' : 'Reel'} can be ${fmtDur(lim.maxSec)} at most.`, warning: '' };
    // long side at most 1920, so an upright 9:16 clip becomes 1080 x 1920
    const long = Math.max(w, h), scale = long > 1920 ? 1920 / long : 1;
    const outW = even(w * scale), outH = even(h * scale);
    const outFps = Math.min(60, Math.max(23, Math.round(fps > 60 ? 30 : fps)));
    // bitrate: good quality by default (8 Mbps at 1080p), lowered so the whole file fits the storage limit
    const audioKbps = 128;
    const fitKbps = Math.floor((VIDEO_TARGET_BYTES * 8) / dur / 1000) - audioKbps;
    const wantKbps = Math.min(25000, outW * outH >= 1920 * 1080 ? 8000 : 5000);
    const videoKbps = Math.max(300, Math.min(wantKbps, fitKbps));
    const warnings = [];
    if (videoKbps < wantKbps * 0.5) warnings.push(`To fit the 50 MB storage limit this ${fmtDur(dur)} video is compressed harder than usual (${(videoKbps / 1000).toFixed(1)} Mbps). It may look soft; a shorter clip keeps full quality.`);
    const ratio = w / h;
    if ((postType === 'reel' || postType === 'story') && Math.abs(ratio - 9 / 16) > 0.02) warnings.push(`Shape ${ratioText(ratio)}: Reels and Stories fill the screen at 9:16 (upright). Instagram will show bars.`);
    const args = [
        '-vf', `scale=${outW}:${outH},format=yuv420p`,
        '-r', String(outFps),
        '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'medium',
        '-b:v', `${videoKbps}k`, '-maxrate', `${Math.round(videoKbps * 1.5)}k`, '-bufsize', `${videoKbps * 2}k`,
        '-g', String(outFps * 2), '-keyint_min', String(outFps * 2), '-sc_threshold', '0', '-flags', '+cgop',
        '-c:a', 'aac', '-b:a', `${audioKbps}k`, '-ar', '48000', '-ac', '2',
        '-movflags', '+faststart', '-map_metadata', '-1', '-f', 'mp4',
    ];
    return { ok: true, args, warning: warnings.join(' '), videoKbps, width: outW, height: outH, fps: outFps };
}
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
function fmtDur(s) { const m = Math.floor(s / 60), r = Math.round(s % 60); return m ? `${m} min ${r} s` : `${r} s`; }

/** a file name safe for a web address (Meta wants plain ASCII addresses) */
const asciiName = (n) => String(n || 'file').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').slice(-90) || 'file';

module.exports = { IMAGE_EXT, VIDEO_EXT, RAW_EXT, IMAGE_MAX_BYTES, IMAGE_MAX_WIDTH, IMAGE_MIN_WIDTH, FEED_MIN_RATIO, FEED_MAX_RATIO, STORAGE_MAX_BYTES, VIDEO_TARGET_BYTES, VIDEO_LIMITS, JPEG_QUALITIES, extOf, kindOf, imagePlan, videoPlan, asciiName };
