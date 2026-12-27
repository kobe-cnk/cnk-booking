const { sql } = require('@vercel/postgres');

// Admin-only roster of employees + their Venmo handles, for payouts.
// Not linked from the employee page; reached via the obscure roster route.

module.exports = async function handler(req, res) {
  if (!require('./_lib/auth').requireAdmin(req, res)) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS staff_people (
        name TEXT PRIMARY KEY,
        venmo TEXT,
        uses INT DEFAULT 0,
        last_used BIGINT
      )
    `;
    const { rows } = await sql`SELECT name, venmo, uses, last_used FROM staff_people ORDER BY name ASC`;
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true, people: rows });
  } catch (e) {
    res.status(500).json({ error: 'List failed', detail: String((e && e.message) || e) });
  }
};
