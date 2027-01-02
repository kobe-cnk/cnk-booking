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
      if (q.welcome) {
        const { rows } = await sql`SELECT png FROM booth_welcome WHERE id='current'`;
        if (!rows[0] || !rows[0].png) { res.status(404).json({ ok: false }); return; }
        res.setHeader('Content-Type', 'image/png');
        res.status(200).send(Buffer.from(rows[0].png, 'base64'));
        return;
      }
      if (q.event) {
        const { rows } = await sql`SELECT png FROM booth_event_overlays WHERE booth=${String(q.event)}`;
        if (!rows[0] || !rows[0].png) { res.status(404).json({ ok: false }); return; }
        res.setHeader('Content-Type', 'image/png');
        res.status(200).send(Buffer.from(rows[0].png, 'base64'));
        return;
      }
      if (q.png) {
        const { rows } = await sql`SELECT png FROM booth_overlays WHERE id=${String(q.png)}`;
        if (!rows[0] || !rows[0].png) { res.status(404).json({ ok: false }); return; }
        res.setHeader('Content-Type', 'image/png');
        res.status(200).send(Buffer.from(rows[0].png, 'base64'));
        return;
      }
      const q2 = await sql`SELECT id, name, start_md, end_md, rule, enabled, design, created, updated FROM booth_overlays`;
      const rows = q2.rows.map(function (r) { return ov.withDates(r); }).sort(function (a, b) { return a.start_md < b.start_md ? -1 : a.start_md > b.start_md ? 1 : 0; });
      const ci = await sql`SELECT booth, overlay_id, overlay_name, at, welcome_at FROM booth_overlay_checkins ORDER BY booth ASC`;
      const wq = await sql`SELECT updated, length(png) AS n FROM booth_welcome WHERE id='current'`;
      const welcome = wq.rows[0] && Number(wq.rows[0].n) > 0 ? { set: true, updated: Number(wq.rows[0].updated) } : { set: false };
      const eq = await sql`SELECT booth, name, updated, fetched_at, fetched_version FROM booth_event_overlays ORDER BY booth ASC`;
      const events = eq.rows.map(function (r) { return { booth: r.booth, name: r.name, updated: Number(r.updated), fetched_at: r.fetched_at ? Number(r.fetched_at) : null, on_booth: String(r.fetched_version || '') === String(r.updated) }; });
      res.status(200).json({ ok: true, events, moving: ov.MOVING, welcome, overlays: rows, settings: await ov.getSettings(), current: await ov.currentOverlay(), checkins: ci.rows, today: ov.todayMD() });
      return;
    }

    if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
    let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } } body = body || {};

    if (body.action === 'save') {
      const name = String(body.name || '').trim().slice(0, 60);
      const rule = body.rule ? (ov.parseRule(body.rule) ? String(body.rule) : null) : null;
      if (body.rule && !rule) { res.status(400).json({ ok: false, error: 'Unknown holiday.' }); return; }
      let start = String(body.start_md || ''), end = String(body.end_md || '');
      if (rule) { const w = ov.ruleWindow(rule); start = w.start_md; end = w.end_md; }
      if (!name) { res.status(400).json({ ok: false, error: 'Give it a name.' }); return; }
      if (!MD.test(start) || !MD.test(end)) { res.status(400).json({ ok: false, error: 'Pick a start and end date.' }); return; }
      let png = body.png ? String(body.png).replace(/^data:image\/png;base64,/, '') : null;
      if (png && png.length > 4000000) { res.status(400).json({ ok: false, error: 'That image is too big. Try a smaller picture.' }); return; }
      const enabled = body.enabled !== false;
      const design = body.design ? JSON.stringify(body.design) : null;
      const now = Date.now();
      let id = String(body.id || '');
      if (id) {
        if (png) await sql`UPDATE booth_overlays SET name=${name}, start_md=${start}, end_md=${end}, rule=${rule}, enabled=${enabled}, png=${png}, design=${design}, updated=${now} WHERE id=${id}`;
        else await sql`UPDATE booth_overlays SET name=${name}, start_md=${start}, end_md=${end}, rule=${rule}, enabled=${enabled}, design=COALESCE(${design}::jsonb, design), updated=${now} WHERE id=${id}`;
      } else {
        if (!png) { res.status(400).json({ ok: false, error: 'Add some art first.' }); return; }
        id = 'ov_' + now.toString(36) + Math.random().toString(36).slice(2, 6);
        await sql`INSERT INTO booth_overlays (id, name, start_md, end_md, rule, enabled, png, design, created, updated) VALUES (${id}, ${name}, ${start}, ${end}, ${rule}, ${enabled}, ${png}, ${design}, ${now}, ${now})`;
      }
      res.status(200).json({ ok: true, id });
      return;
    }
    if (body.action === 'welcome') {
      const png = String(body.png || '').replace(/^data:image\/png;base64,/, '');
      if (!png || png.length < 200) { res.status(400).json({ ok: false, error: 'Pick a welcome screen image first.' }); return; }
      if (png.length > 4300000) { res.status(400).json({ ok: false, error: 'That image is too big (over about 3 MB). Try a smaller file.' }); return; }
      await sql`INSERT INTO booth_welcome (id, png, updated) VALUES ('current', ${png}, ${Date.now()})
                ON CONFLICT (id) DO UPDATE SET png = EXCLUDED.png, updated = EXCLUDED.updated`;
      res.status(200).json({ ok: true });
      return;
    }
    if (body.action === 'event_save') {
      const booth = String(body.booth || '').replace(/[^\w .,#&'()-]/g, '').trim().slice(0, 80);
      const name = String(body.name || '').trim().slice(0, 80);
      const png = String(body.png || '').replace(/^data:image\/png;base64,/, '');
      if (!booth) { res.status(400).json({ ok: false, error: 'Pick the booth.' }); return; }
      if (!name) { res.status(400).json({ ok: false, error: 'Give the event a name (e.g. Smith Wedding).' }); return; }
      if (!png || png.length < 200) { res.status(400).json({ ok: false, error: 'Pick the event overlay image first.' }); return; }
      if (png.length > 4300000) { res.status(400).json({ ok: false, error: 'That image is too big (over about 3 MB). Try a smaller file.' }); return; }
      await sql`INSERT INTO booth_event_overlays (booth, name, png, updated) VALUES (${booth}, ${name}, ${png}, ${Date.now()})
                ON CONFLICT (booth) DO UPDATE SET name=EXCLUDED.name, png=EXCLUDED.png, updated=EXCLUDED.updated`;
      res.status(200).json({ ok: true });
      return;
    }
    if (body.action === 'event_clear') {
      await sql`DELETE FROM booth_event_overlays WHERE booth=${String(body.booth || '')}`;
      res.status(200).json({ ok: true });
      return;
    }
    if (body.action === 'welcome_clear') {
      await sql`DELETE FROM booth_welcome WHERE id='current'`;
      res.status(200).json({ ok: true });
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
