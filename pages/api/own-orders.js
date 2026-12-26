import { Resend } from 'resend';
import { loadView, previewNote, writeNote, emailReport } from '../../lib/own-orders.js';

// /api/own-orders   (dashboard password only)
//   POST { action: 'load' }                              orders (Backend 1's private API) matched with Jerry's saved Bench builds. Reads only.
//   POST { action: 'preview', orderId, build }           the exact note text (reads only)
//   POST { action: 'note', orderId, build, confirm:true } writes the note, ONLY after the page's confirm
//   POST { action: 'email', order, build }               the report to Jerry's own address (REPORT_EMAIL), never a customer
// Nothing here stores customer data; nothing runs by itself.
export default async function handler(req, res) {
    const auth = (req.headers['x-dashboard-auth'] || req.headers['x-loam-secret'] || '').trim();
    if (!auth || auth !== process.env.DASHBOARD_PASSWORD?.trim()) return res.status(401).json({ error: 'Unauthorized' });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const body = req.body || {};
    try {
        if (body.action === 'load') return res.status(200).json(await loadView(process.env, fetch));
        if (body.action === 'preview') return res.status(200).json(await previewNote(process.env, fetch, { orderId: String(body.orderId || ''), build: body.build }));
        if (body.action === 'note') return res.status(200).json(await writeNote(process.env, fetch, { orderId: String(body.orderId || ''), build: body.build, confirm: body.confirm }));
        if (body.action === 'email') {
            if (!process.env.RESEND_API_KEY || !process.env.REPORT_EMAIL) return res.status(409).json({ error: 'The email settings are not set up on the server.' });
            const mail = async ({ subject, text }) => { await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Watcher <system@loamlabsusa.com>', to: process.env.REPORT_EMAIL, subject, text }); };
            return res.status(200).json(await emailReport({ order: body.order, build: body.build, mail }));
        }
        return res.status(400).json({ error: 'Unknown action' });
    } catch (e) { return res.status(502).json({ error: String(e.message || e).slice(0, 200) }); }
}
