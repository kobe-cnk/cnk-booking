const { sql } = require('@vercel/postgres');

// Admin: fix/add a person's Venmo, or remove a person from the roster.
// Body: { name, venmo }  -> set venmo
//       { name, remove:true } -> delete the person

module.exports = async function handler(req, res) {
  if (!require('./_lib/auth').requireAdmin(req, res)) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS staff_people (
        name TEXT PRIMARY KEY,
        venmo TEXT,
        uses INT DEFAULT 0,
        last_used BIGINT
      )
    `;
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name) { res.status(400).json({ error: 'name required' }); return; }

    if (body.remove) {
      await sql`DELETE FROM staff_people WHERE name=${name}`;
      res.status(200).json({ ok: true, removed: name });
      return;
    }

    const venmo = String(body.venmo || '').trim();
    await sql`
      INSERT INTO staff_people (name, venmo, uses, last_used)
      VALUES (${name}, ${venmo}, 0, ${Date.now()})
      ON CONFLICT (name) DO UPDATE SET venmo = ${venmo}
    `;
    res.status(200).json({ ok: true, name: name, venmo: venmo });
  } catch (e) {
    res.status(500).json({ error: 'Save failed', detail: String((e && e.message) || e) });
  }
};
