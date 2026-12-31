// Admin API for seasonal booth overlays.
// GET                                  -> { overlays (no png), settings, current, checkins, today }
// GET ?png=<id>                        -> that overlay's PNG (admin preview)
// POST { action:'save', id?, name, start_md, end_md, enabled, png, design }
// POST { action:'delete', id }
// POST { action:'settings', mode:'auto'|'manual', manual_id }
const { sql } = require('@vercel/postgres');
const auth = require('./_lib/auth');
const ov = require('./_lib/overlays');

const MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!auth.requireAdmin(req, res)) return;
  try {
    await ov.ensureOverlays();

    if (req.method === 'GET') {
      const q = req.query || {};
      if (q.png) {
        const { rows } = await sql`SELECT png FROM booth_overlays WHERE id=${String(q.png)}`;
        if (!rows[0] || !rows[0].png) { res.status(404).json({ ok: false }); return; }
        res.setHeader('Content-Type', 'image/png');
        res.status(200).send(Buffer.from(rows[0].png, 'base64'));
        return;
      }
      const { rows } = await sql`SELECT id, name, start_md, end_md, enabled, design, created, updated FROM booth_overlays ORDER BY start_md ASC`;
      const ci = await sql`SELECT booth, overlay_id, overlay_name, at FROM booth_overlay_checkins ORDER BY booth ASC`;
      res.status(200).json({ ok: true, overlays: rows, settings: await ov.getSettings(), current: await ov.currentOverlay(), checkins: ci.rows, today: ov.todayMD() });
      return;
    }

    if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
    let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } } body = body || {};

    if (body.action === 'save') {
      const name = String(body.name || '').trim().slice(0, 60);
      const start = String(body.start_md || ''), end = String(body.end_md || '');
      if (!name) { res.status(400).json({ ok: false, error: 'Give it a name.' }); return; }
      if (!MD.test(start) || !MD.test(end)) { res.status(400).json({ ok: false, error: 'Pick a start and end date.' }); return; }
      let png = body.png ? String(body.png).replace(/^data:image\/png;base64,/, '') : null;
      if (png && png.length > 4000000) { res.status(400).json({ ok: false, error: 'That image is too big. Try a smaller picture.' }); return; }
      const enabled = body.enabled !== false;
      const design = body.design ? JSON.stringify(body.design) : null;
      const now = Date.now();
      let id = String(body.id || '');
      if (id) {
        if (png) await sql`UPDATE booth_overlays SET name=${name}, start_md=${start}, end_md=${end}, enabled=${enabled}, png=${png}, design=${design}, updated=${now} WHERE id=${id}`;
        else await sql`UPDATE booth_overlays SET name=${name}, start_md=${start}, end_md=${end}, enabled=${enabled}, design=COALESCE(${design}::jsonb, design), updated=${now} WHERE id=${id}`;
      } else {
        if (!png) { res.status(400).json({ ok: false, error: 'Add some art first.' }); return; }
        id = 'ov_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
        await sql`INSERT INTO booth_overlays (id, name, start_md, end_md, enabled, png, design, created, updated) VALUES (${id}, ${name}, ${start}, ${end}, ${enabled}, ${png}, ${design}, ${now}, ${now})`;
      }
      res.status(200).json({ ok: true, id });
      return;
    }
    if (body.action === 'delete') {
      await sql`DELETE FROM booth_overlays WHERE id=${String(body.id || '')}`;
      const s = await ov.getSettings();
      if (s.manual_id === String(body.id || '')) await ov.setSetting('manual_id', '');
      res.status(200).json({ ok: true });
      return;
    }
    if (body.action === 'settings') {
      const mode = body.mode === 'manual' ? 'manual' : 'auto';
      await ov.setSetting('mode', mode);
      if (body.manual_id !== undefined) await ov.setSetting('manual_id', String(body.manual_id || ''));
      res.status(200).json({ ok: true, settings: await ov.getSettings(), current: await ov.currentOverlay() });
      return;
    }
    res.status(400).json({ ok: false, error: 'Unknown action' });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Server error', detail: String(e && e.message || e) });
  }
};
