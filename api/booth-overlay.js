// Called by each booth's updater. Returns today's overlay PNG (or a fully
// transparent one when nothing should show) and records that the booth checked in.
// GET /api/booth-overlay?booth=Booth%204%20-%2021%20Mercantile[&info=1]
// The overlay art isn't private, so no login is needed; the booth name is only a label.
const { sql } = require('@vercel/postgres');
const ov = require('./_lib/overlays');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    await ov.ensureOverlays();
    const q = req.query || {};
    const booth = String(q.booth || '').replace(/[^\w .,#&'()-]/g, '').trim().slice(0, 80);
    if (q.asset === 'event') {
      // Event overlay for one booth (e.g. the rental booth). 204 = none set.
      const { rows } = await sql`SELECT name, png, updated FROM booth_event_overlays WHERE booth=${booth}`;
      if (!rows[0] || !rows[0].png) { res.status(204).end(); return; }
      const ver = String(rows[0].updated);
      await sql`UPDATE booth_event_overlays SET fetched_at=${Date.now()}, fetched_version=${ver} WHERE booth=${booth}`;
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('X-Event-Version', ver);
      res.setHeader('X-Event-Name', encodeURIComponent(rows[0].name || ''));
      res.status(200).send(Buffer.from(rows[0].png, 'base64'));
      return;
    }
    if (q.asset === 'welcome') {
      const { rows } = await sql`SELECT png, updated FROM booth_welcome WHERE id='current'`;
      if (!rows[0] || !rows[0].png) { res.status(204).end(); return; }
      if (booth) {
        await sql`INSERT INTO booth_overlay_checkins (booth, welcome_at) VALUES (${booth}, ${Date.now()})
                  ON CONFLICT (booth) DO UPDATE SET welcome_at = EXCLUDED.welcome_at`;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('X-Welcome-Version', String(rows[0].updated));
      res.status(200).send(Buffer.from(rows[0].png, 'base64'));
      return;
    }
    const cur = await ov.currentOverlay();
    let png = null;
    if (!cur.none) {
      const { rows } = await sql`SELECT png FROM booth_overlays WHERE id=${cur.id}`;
      if (rows[0] && rows[0].png) png = Buffer.from(rows[0].png, 'base64');
    }
    const name = png ? cur.name : 'None';
    const version = png ? (cur.id + '-' + cur.updated) : 'none';
    if (booth) {
      await sql`INSERT INTO booth_overlay_checkins (booth, overlay_id, overlay_name, at) VALUES (${booth}, ${png ? cur.id : ''}, ${name}, ${Date.now()})
                ON CONFLICT (booth) DO UPDATE SET overlay_id=EXCLUDED.overlay_id, overlay_name=EXCLUDED.overlay_name, at=EXCLUDED.at`;
    }
    if (q.info) { res.status(200).json({ ok: true, name, version, mode: cur.mode }); return; }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Overlay-Name', name);
    res.setHeader('X-Overlay-Version', version);
    res.status(200).send(png || ov.blankPng());
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Server error', detail: String(e && e.message || e) });
  }
};
