const { sql } = require('@vercel/postgres');

async function ensureTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS prospects (
      id TEXT PRIMARY KEY,
      name TEXT,
      website TEXT,
      phone TEXT,
      city TEXT,
      area TEXT,
      venue_type TEXT,
      status TEXT,
      contact TEXT,
      notes TEXT,
      last_contacted TEXT,
      created BIGINT,
      updated BIGINT,
      data JSONB
    )
  `;
}

function norm(p) {
  p = p || {};
  p.id = p.id || ('v-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  p.created = p.created || Date.now();
  p.updated = Date.now();
  return p;
}

async function upsert(p) {
  await sql`
    INSERT INTO prospects (id, name, website, phone, city, area, venue_type, status, contact, notes, last_contacted, created, updated, data)
    VALUES (${p.id}, ${p.name||''}, ${p.website||''}, ${p.phone||''}, ${p.city||''}, ${p.area||''}, ${p.venueType||''}, ${p.status||'Not called'}, ${p.contact||''}, ${p.notes||''}, ${p.lastContacted||''}, ${p.created||Date.now()}, ${p.updated||Date.now()}, ${JSON.stringify(p)})
    ON CONFLICT (id) DO UPDATE SET
      name=EXCLUDED.name, website=EXCLUDED.website, phone=EXCLUDED.phone, city=EXCLUDED.city,
      area=EXCLUDED.area, venue_type=EXCLUDED.venue_type, status=EXCLUDED.status, contact=EXCLUDED.contact,
      notes=EXCLUDED.notes, last_contacted=EXCLUDED.last_contacted, updated=EXCLUDED.updated, data=EXCLUDED.data
  `;
}

module.exports = async function handler(req, res) {
  const who = await require('./_lib/prospect-users').who(req);
  if (!who) { res.status(401).json({ ok: false, error: 'login_required' }); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  try {
    await ensureTable();
    const body = req.body || {};
    // Reps can edit and add venues, but not delete or bulk-load the list.
    if (!who.admin && (body.delete || Array.isArray(body.bulk))) { res.status(403).json({ ok: false, error: 'admin_only' }); return; }
    // A rep's edit always records them as the caller.
    if (!who.admin && !body.delete && !Array.isArray(body.bulk)) { body.caller = who.name; body.lastEditedBy = who.name; }

    // Delete one
    if (body.delete) {
      await sql`DELETE FROM prospects WHERE id=${String(body.delete)}`;
      res.status(200).json({ ok: true, deleted: body.delete });
      return;
    }

    // Bulk seed — insert only if not already present, so it never overwrites live edits
    if (Array.isArray(body.bulk)) {
      let added = 0;
      for (let i = 0; i < body.bulk.length; i++) {
        const p = norm(body.bulk[i]);
        const r = await sql`
          INSERT INTO prospects (id, name, website, phone, city, area, venue_type, status, contact, notes, last_contacted, created, updated, data)
          VALUES (${p.id}, ${p.name||''}, ${p.website||''}, ${p.phone||''}, ${p.city||''}, ${p.area||''}, ${p.venueType||''}, ${p.status||'Not called'}, ${p.contact||''}, ${p.notes||''}, ${p.lastContacted||''}, ${p.created}, ${p.updated}, ${JSON.stringify(p)})
          ON CONFLICT (id) DO NOTHING
        `;
        added += (r.rowCount || 0);
      }
      res.status(200).json({ ok: true, added: added, total: body.bulk.length });
      return;
    }

    // Single upsert
    const p = norm(body);
    await upsert(p);
    res.status(200).json({ ok: true, id: p.id });
  } catch (e) {
    res.status(500).json({ error: 'Save failed', detail: String(e && e.message || e) });
  }
};
