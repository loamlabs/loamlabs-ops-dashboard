import { createClient } from '@supabase/supabase-js';

// Shop Health "Abandoned builds": READ ONLY. The real capture lives in the Supabase table abandoned_builds_log (written by loamlabs-data-audit).
// The old version read a separate list that nothing writes to any more. Returns the last 30 days; the page counts 24 h / 7 d / 30 d and drops test rows.
// No names or emails exist in this table: the visitor is only "logged in" or "anonymous" plus a one-way key that is NOT sent to the page.
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabase = (supabaseUrl && supabaseKey) ? createClient(supabaseUrl, supabaseKey) : null;
const COLS = 'build_id, first_seen, last_seen, times_seen, build_type, riding_style, subtotal_cents, visitor_kind, device, components, lead_time_label, purchased_order, is_test, added_to_cart, automation';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (req.headers['x-dashboard-auth']?.trim() !== process.env.DASHBOARD_PASSWORD?.trim()) return res.status(401).json({ error: 'Unauthorized' });
  if (!supabase) return res.status(500).json({ error: 'The database settings are missing on the server.' });
  try {
    const since = new Date(Date.now() - 31 * 86400000).toISOString();
    const { data, error } = await supabase.from('abandoned_builds_log').select(COLS).gte('last_seen', since).order('last_seen', { ascending: false }).limit(1000);
    if (error) return res.status(502).json({ error: 'Could not read the abandoned-build log: ' + String(error.message).slice(0, 120) });
    return res.status(200).json({ rows: data || [] });
  } catch (e) {
    console.error('get-abandoned-builds failed:', e.message);
    return res.status(502).json({ error: 'Could not read the abandoned-build log.' });
  }
}
