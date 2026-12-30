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

module.exports = async function handler(req, res) {
  const who = await require('./_lib/prospect-users').who(req);
  if (!who) { res.status(401).json({ ok: false, error: 'login_required' }); return; }
  try {
    await ensureTable();
    const { rows } = await sql`SELECT data FROM prospects ORDER BY (data->>'footTraffic')::float DESC NULLS LAST, name ASC`;
    const prospects = rows.map(function (r) { return r.data; });
    res.status(200).json({ ok: true, prospects: prospects, count: prospects.length });
  } catch (e) {
    res.status(500).json({ error: 'List failed', detail: String(e && e.message || e) });
  }
};
