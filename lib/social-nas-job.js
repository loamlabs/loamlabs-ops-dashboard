// lib/social-nas-job.js   The NAS job of the dashboard's Social tab. Runs forever inside the container (see docker/social/docker-compose.yml).
// Every minute it:
//   1. calls the dashboard's clock ("publish what is due"),
//   2. sends the list of files in the Social folder and its Used subfolder, with a small preview picture for each new file,
//   3. does the work the dashboard answers with: make the editing copy the photo editor asked for, move a picked file to Used,
//      make its post-ready copy (JPEG / MP4; a photo edited in the photo editor is made from the ORIGINAL with the saved settings), upload the copy,
//   4. moves a file back from Used to Social when no post uses it any more (only files this job itself moved there).
// Rules: it NEVER deletes or changes a file in the Social folder. It only MOVES files between Social and Used.
// Post-ready copies are made in /data/work (the job's own folder) and removed from there after the upload.
// Settings (environment): DASHBOARD_URL, SOCIAL_SECRET (the dashboard's clock secret), SOCIAL_DIR (/social), DATA_DIR (/data).
// Test hooks: ONESHOT=1 (one round, then exit), FFMPEG / FFPROBE (program paths), fetchImpl and sharpImpl through runRound().

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const prep = require('./social-prep');
const E = require('./social-edit');

const DASH = String(process.env.DASHBOARD_URL || 'https://loamlabs-ops-dashboard.vercel.app').replace(/\/$/, '');
const SOCIAL = process.env.SOCIAL_DIR || '/social';
const USED = path.join(SOCIAL, 'Used');
const DATA = process.env.DATA_DIR || '/data';
const WORK = path.join(DATA, 'work');
const FFMPEG = process.env.FFMPEG || 'ffmpeg', FFPROBE = process.env.FFPROBE || 'ffprobe';
const MAX_THUMBS_PER_ROUND = 25, MAX_PREP_PER_ROUND = 3, MAX_WORK_COPIES_PER_ROUND = 8;
const JOB = 'social-job 2';   // 2 = knows the photo editor's settings
const WORK_COPY_PX = 2600;   // big enough that a 4:5 or square cut of the copy is still wider than the 1440 px post picture

const log = (...a) => { const line = `${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour12: true })} ${a.join(' ')}`; console.log(line); try { fs.appendFileSync(path.join(DATA, 'job.log'), line + '\n'); } catch (e) { /* the log is best effort */ } };
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 1));
const run = (cmd, args, ms = 20 * 60 * 1000) => new Promise((resolve) => execFile(cmd, args, { timeout: ms, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? String(err.message).slice(0, 300) : '' })));

function makeApi(fetchImpl, secret) {
    return async (body) => {
        const r = await fetchImpl(DASH + '/api/social', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-loam-secret': secret }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({ error: `the dashboard answered ${r.status} without readable text` }));
        if (!r.ok && !j.error) j.error = `the dashboard answered ${r.status}`;
        return j;
    };
}
async function upload(fetchImpl, api, file, name, purpose, type) {
    const bytes = fs.statSync(file).size;
    const u = await api({ action: 'nas_upload_url', name, purpose, size: bytes });
    if (!u.ok) throw new Error(u.error || 'no upload address');
    const put = await fetchImpl(u.uploadUrl, { method: 'PUT', headers: { 'Content-Type': type, 'x-upsert': 'false' }, body: fs.readFileSync(file) });
    if (!put.ok) throw new Error(`upload answered ${put.status}`);
    return { url: u.publicUrl, bytes };
}

function scan() {
    const out = [];
    for (const [dir, where] of [[SOCIAL, 'social'], [USED, 'used']]) {
        let names = [];
        try { names = fs.readdirSync(dir); } catch (e) { continue; }
        for (const name of names) {
            const kind = prep.kindOf(name);
            if (!kind) continue;
            let st; try { st = fs.statSync(path.join(dir, name)); } catch (e) { continue; }
            if (!st.isFile()) continue;
            out.push({ name, kind, bytes: st.size, mtime: st.mtime.toISOString(), where, full: path.join(dir, name), key: `${name}|${st.size}|${Math.round(st.mtimeMs)}` });
        }
    }
    return out;
}
const tmpFile = (name) => (fs.mkdirSync(WORK, { recursive: true }), path.join(WORK, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}-${prep.asciiName(name)}`));

async function probe(file) {
    const r = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate:stream_tags=rotate:stream_side_data=rotation:format=duration', '-of', 'json', file], 60000);
    if (!r.ok) return null;
    try {
        const j = JSON.parse(r.stdout), s = (j.streams || [])[0] || {};
        const [a, b] = String(s.r_frame_rate || '30/1').split('/').map(Number);
        const rot = Math.abs(Number((s.tags && s.tags.rotate) || ((s.side_data_list || [])[0] || {}).rotation || 0)) % 180 === 90;   // a clip filmed upright is stored turned
        return { width: rot ? s.height : s.width, height: rot ? s.width : s.height, durationSec: Number((j.format || {}).duration) || 0, fps: b ? a / b : 30 };
    } catch (e) { return null; }
}

async function makeThumb(f, sharpImpl, hasFfmpeg) {
    const out = tmpFile(f.name.replace(/\.[^.]+$/, '') + '-thumb.jpg');
    if (f.kind === 'image') { await sharpImpl(f.full).rotate().resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toFile(out); return out; }
    if (f.kind === 'video' && hasFfmpeg) {
        const r = await run(FFMPEG, ['-y', '-ss', '1', '-i', f.full, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '5', out], 120000);
        return r.ok && fs.existsSync(out) ? out : null;
    }
    return null;
}

/** the upright pixels of a picture file (3 bytes a pixel, sRGB), read without changing the file */
async function readUpright(full, sharpImpl) {
    const { data, info } = await sharpImpl(full).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    if (info.channels !== 3 && info.channels !== 4) throw new Error('This kind of picture cannot be edited (it is not a colour picture).');
    return { data, width: info.width, height: info.height, channels: info.channels };
}
/**
 * The post-ready copy of an EDITED photo: made from the original at full size with the photo editor's settings, by the same
 * picture engine the browser preview uses (lib/social-edit.js). Also makes a small edited preview. The original is only read.
 */
async function prepareEdited(full, postType, edit, sharpImpl) {
    const src = await readUpright(full, sharpImpl);
    const r = E.renderFromSource(src.data, src.width, src.height, src.channels, edit, { origW: src.width, origH: src.height, postType });
    const raw = { raw: { width: r.width, height: r.height, channels: 4 } }, buf = Buffer.from(r.data.buffer, r.data.byteOffset, r.data.length);
    const name = path.basename(full).replace(/\.[^.]+$/, '');
    const out = tmpFile(name + '-edited.jpg'), thumb = tmpFile(name + '-edited-thumb.jpg');
    await sharpImpl(buf, raw).removeAlpha().resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 72 }).toFile(thumb);
    for (const q of prep.JPEG_QUALITIES) {
        await sharpImpl(buf, raw).removeAlpha().jpeg({ quality: q, mozjpeg: true }).toFile(out);
        if (fs.statSync(out).size <= prep.IMAGE_MAX_BYTES) return { file: out, type: 'image/jpeg', width: r.width, height: r.height, warning: r.warning, thumbFile: thumb };
    }
    throw new Error('The picture stays over 8 MB even at low quality.');
}
/** the smaller copy the photo editor works on (about 2600 px, upright, JPEG); returns { file, width, height, origW, origH } */
async function makeWorkCopy(full, sharpImpl) {
    const meta = await sharpImpl(full).metadata();
    let w = meta.width, h = meta.height;
    if (meta.orientation >= 5) [w, h] = [h, w];
    if (!(w > 0) || !(h > 0)) throw new Error('The picture size could not be read.');
    const out = tmpFile(path.basename(full).replace(/\.[^.]+$/, '') + '-work.jpg');
    const info = await sharpImpl(full).rotate().flatten({ background: '#ffffff' }).resize({ width: WORK_COPY_PX, height: WORK_COPY_PX, fit: 'inside', withoutEnlargement: true }).toColourspace('srgb').jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(out);
    return { file: out, width: info.width, height: info.height, origW: w, origH: h };
}

/** makes the post-ready copy of one file; returns { file, type, width, height, warning } or throws with a plain reason */
async function prepare(full, kind, postType, sharpImpl, hasFfmpeg, edit) {
    if (kind === 'image' && E.cleanEdit(edit)) return prepareEdited(full, postType, edit, sharpImpl);
    if (kind === 'image') {
        const meta = await sharpImpl(full).rotate().metadata().catch(() => null);
        let w = meta && meta.width, h = meta && meta.height;
        if (meta && meta.orientation >= 5) [w, h] = [h, w];   // turned by the camera: the upright size counts
        const plan = prep.imagePlan(w, h, postType);
        if (!plan.width) throw new Error(plan.warning || 'The picture could not be read.');
        const out = tmpFile(path.basename(full).replace(/\.[^.]+$/, '') + '.jpg');
        for (const q of prep.JPEG_QUALITIES) {
            await sharpImpl(full).rotate().resize({ width: plan.width }).toColourspace('srgb').jpeg({ quality: q, mozjpeg: true }).toFile(out);
            if (fs.statSync(out).size <= prep.IMAGE_MAX_BYTES) return { file: out, type: 'image/jpeg', width: plan.width, height: plan.height, warning: plan.warning };
        }
        throw new Error('The picture stays over 8 MB even at low quality.');
    }
    if (!hasFfmpeg) throw new Error('The video tool ffmpeg is missing on the NAS job, so videos cannot be prepared.');
    const info = await probe(full);
    if (!info) throw new Error('The video could not be read.');
    const plan = prep.videoPlan(info, postType);
    if (!plan.ok) throw new Error(plan.error);
    const out = tmpFile(path.basename(full).replace(/\.[^.]+$/, '') + '.mp4');
    const r = await run(FFMPEG, ['-y', '-i', full, ...plan.args, out]);
    if (!r.ok || !fs.existsSync(out)) throw new Error('The video could not be converted: ' + (r.stderr.split('\n').filter(Boolean).pop() || r.error).slice(0, 160));
    if (fs.statSync(out).size > prep.STORAGE_MAX_BYTES) throw new Error('The converted video is still over 50 MB. Use a shorter clip.');
    return { file: out, type: 'video/mp4', width: plan.width, height: plan.height, warning: plan.warning };
}

/**
 * One round. Everything outside comes in as a parameter so it can be tested with a fake dashboard.
 * @returns {Promise<object>} a summary for the log
 */
async function runRound({ fetchImpl = fetch, sharpImpl, secret = process.env.SOCIAL_SECRET, hasFfmpeg = true, tick = true } = {}) {
    for (const d of [USED, WORK]) fs.mkdirSync(d, { recursive: true });
    const api = makeApi(fetchImpl, secret);
    const sum = { tick: null, files: 0, thumbs: 0, workCopies: 0, prepared: 0, prepFailed: 0, movedToUsed: 0, movedBack: 0, problems: [] };

    // 1. the clock, first, so a post goes out at its minute even when a video is being converted below
    if (tick) { const t = await api({ action: 'tick' }).catch((e) => ({ error: e.message })); sum.tick = t.error ? 'FAILED: ' + t.error : `posted ${t.posted}, failed ${t.failed}, missed ${t.missed}`; if (t.error) sum.problems.push('clock: ' + t.error); }

    // 2. the folder list, with a preview for each new file
    const thumbs = readJson(path.join(DATA, 'thumbs.json'), {});
    const files = scan(); sum.files = files.length;
    let made = 0;
    for (const f of files) {
        if (thumbs[f.key] !== undefined || made >= MAX_THUMBS_PER_ROUND || f.kind === 'raw') continue;
        made++;
        try {
            const t = await makeThumb(f, sharpImpl, hasFfmpeg);
            if (!t) { thumbs[f.key] = ''; continue; }
            thumbs[f.key] = (await upload(fetchImpl, api, t, path.basename(t), 'thumb', 'image/jpeg')).url; sum.thumbs++;
            fs.unlinkSync(t);   // the job's own temporary preview, not a file of the Social folder
        } catch (e) { sum.problems.push(`preview of ${f.name}: ${String(e.message).slice(0, 100)}`); }
    }
    const keys = new Set(files.map((f) => f.key));
    for (const k of Object.keys(thumbs)) if (!keys.has(k)) delete thumbs[k];
    writeJson(path.join(DATA, 'thumbs.json'), thumbs);
    const work = await api({ action: 'nas_sync', listing: { ffmpeg: hasFfmpeg, job: JOB, files: files.map((f) => ({ name: f.name, kind: f.kind, bytes: f.bytes, mtime: f.mtime, where: f.where, thumb: thumbs[f.key] || '' })) } }).catch((e) => ({ error: e.message }));
    if (!work.ok) { sum.problems.push('folder list: ' + (work.error || 'no answer')); return sum; }   // without the dashboard's answer nothing is moved

    // 3a. editing copies the photo editor asked for (quick, so they come first)
    for (const name of (work.workCopies || []).slice(0, MAX_WORK_COPIES_PER_ROUND)) {
        try {
            if (name !== path.basename(name)) throw new Error('That is not a plain file name.');
            const full = [path.join(SOCIAL, name), path.join(USED, name)].find((f) => fs.existsSync(f));
            if (!full) throw new Error('The file is no longer in the Social folder.');
            const c = await makeWorkCopy(full, sharpImpl);
            const up = await upload(fetchImpl, api, c.file, path.basename(c.file), 'work', 'image/jpeg');
            fs.unlinkSync(c.file);
            await api({ action: 'nas_work_done', file: name, url: up.url, width: c.width, height: c.height, origW: c.origW, origH: c.origH });
            sum.workCopies++;
        } catch (e) {
            sum.problems.push(`editing copy of ${name}: ${String(e.message).slice(0, 120)}`);
            await api({ action: 'nas_work_done', file: name, error: 'The editing copy could not be made: ' + String(e.message).slice(0, 150) }).catch(() => {});
        }
    }

    // 3b. prepare the picked files (move to Used first)
    const moved = readJson(path.join(DATA, 'moved.json'), {});   // name -> when this job moved it to Used
    for (const w of (work.prepare || []).slice(0, MAX_PREP_PER_ROUND)) {
        const inSocial = path.join(SOCIAL, w.file), inUsed = path.join(USED, w.file);
        try {
            if (w.file !== path.basename(w.file)) throw new Error('That is not a plain file name.');
            if (fs.existsSync(inSocial)) {
                if (fs.existsSync(inUsed)) throw new Error('A file with this name is already in Used. Rename one of them.');
                fs.renameSync(inSocial, inUsed); moved[w.file] = new Date().toISOString(); writeJson(path.join(DATA, 'moved.json'), moved); sum.movedToUsed++;
            }
            if (!fs.existsSync(inUsed)) throw new Error('The file is no longer in the Social folder.');
            const p = await prepare(inUsed, w.kind, w.type, sharpImpl, hasFfmpeg, w.edit);
            const up = await upload(fetchImpl, api, p.file, path.basename(p.file), 'prepared', p.type);
            fs.unlinkSync(p.file);
            let thumb = '';
            if (p.thumbFile) { try { thumb = (await upload(fetchImpl, api, p.thumbFile, path.basename(p.thumbFile), 'thumb', 'image/jpeg')).url; } catch (te) { /* the small edited preview is a nicety */ } try { fs.unlinkSync(p.thumbFile); } catch (te) { /* gone already */ } }
            await api({ action: 'nas_prepared', postId: w.postId, mediaId: w.mediaId, url: up.url, bytes: up.bytes, width: p.width, height: p.height, warning: p.warning, editKey: w.editKey || '', thumb });
            sum.prepared++;
        } catch (e) {
            sum.prepFailed++; sum.problems.push(`${w.file}: ${String(e.message).slice(0, 160)}`);
            await api({ action: 'nas_prepared', postId: w.postId, mediaId: w.mediaId, error: String(e.message).slice(0, 250), editKey: w.editKey || '' }).catch(() => {});
        }
    }

    // 4. give back what no post uses any more (only files this job moved to Used itself)
    const keep = new Set(work.keepUsed || []);
    for (const name of Object.keys(moved)) {
        if (keep.has(name)) continue;
        const inUsed = path.join(USED, name), inSocial = path.join(SOCIAL, name);
        if (!fs.existsSync(inUsed)) { delete moved[name]; continue; }
        if (fs.existsSync(inSocial)) { sum.problems.push(`${name}: cannot go back, a file with this name is in the Social folder`); continue; }
        fs.renameSync(inUsed, inSocial); delete moved[name]; sum.movedBack++;
    }
    writeJson(path.join(DATA, 'moved.json'), moved);
    return sum;
}

async function main() {
    fs.mkdirSync(DATA, { recursive: true });
    if (!process.env.SOCIAL_SECRET || /^TYPE_/.test(process.env.SOCIAL_SECRET)) { log('STOP: SOCIAL_SECRET is not typed in yet (the dashboard clock secret). Nothing is done.'); return; }
    if (!fs.existsSync(SOCIAL)) { log(`STOP: the Social folder is not connected (${SOCIAL}). Check the volume line in the project.`); return; }
    let sharpImpl = null;
    try { sharpImpl = require('sharp'); } catch (e) { log('STOP: the picture tool (sharp) is not installed:', e.message); return; }
    const hasFfmpeg = (await run(FFMPEG, ['-version'], 20000)).ok;
    log(`Social job started. Folder ${SOCIAL}, dashboard ${DASH}, video tool ${hasFfmpeg ? 'found' : 'MISSING (videos cannot be prepared)'}.`);
    let last = '';
    for (;;) {
        const started = Date.now();
        let line;
        try { const s = await runRound({ sharpImpl, hasFfmpeg }); line = `clock: ${s.tick}; files ${s.files}, previews ${s.thumbs}, editing copies ${s.workCopies}, prepared ${s.prepared}, failed ${s.prepFailed}, to Used ${s.movedToUsed}, back ${s.movedBack}${s.problems.length ? ' | PROBLEMS: ' + s.problems.join(' ; ') : ''}`; }
        catch (e) { line = 'ROUND FAILED: ' + String(e.message).slice(0, 200); }
        if (line !== last || /PROBLEMS|FAILED|posted [1-9]|prepared [1-9]|copies [1-9]|Used [1-9]|back [1-9]/.test(line)) log(line);   // quiet minutes are not repeated in the log
        last = line;
        try { fs.writeFileSync(path.join(DATA, 'status.txt'), `${new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour12: true })} Eastern\n${line}\n`); } catch (e) { /* best effort */ }
        if (process.env.ONESHOT === '1') return;
        // next round at the start of the next minute
        const wait = 60000 - (Date.now() % 60000) + 1500;
        await new Promise((r) => setTimeout(r, Math.max(2000, wait - Math.max(0, Date.now() - started - 60000))));
    }
}

if (require.main === module) main();
module.exports = { runRound, scan, prepare, prepareEdited, makeWorkCopy, readUpright, probe, JOB };
