const { sql } = require('@vercel/postgres');

// Employee claim / release for a staffing slot.
// Body: { bookingId, slot (1|2), name }  -> claim
//       { bookingId, slot (1|2), release:true } -> release
// A claim only succeeds if the slot is currently open, so two people can't
// silently overwrite each other. Releasing clears it for anyone to take.

async function ensureTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS staff_signups (
      booking_id TEXT,
      slot INT,
      name TEXT,
      claimed_at BIGINT,
      PRIMARY KEY (booking_id, slot)
    )
  `;
  // Roster of employees we've used, so names are reusable and consistent,
  // and so each person's Venmo is kept on file for payouts.
  await sql`
    CREATE TABLE IF NOT EXISTS staff_people (
      name TEXT PRIMARY KEY,
      venmo TEXT,
      uses INT DEFAULT 0,
      last_used BIGINT
    )
  `;
  await sql`ALTER TABLE staff_people ADD COLUMN IF NOT EXISTS venmo TEXT`;
}

async function rememberPerson(name, venmo) {
  // COALESCE/NULLIF: only overwrite the stored Venmo when a non-empty one is
  // supplied, so a returning claim without Venmo never wipes an existing handle.
  await sql`
    INSERT INTO staff_people (name, venmo, uses, last_used)
    VALUES (${name}, ${venmo || null}, 1, ${Date.now()})
    ON CONFLICT (name) DO UPDATE SET
      uses = staff_people.uses + 1,
      last_used = ${Date.now()},
      venmo = COALESCE(NULLIF(${venmo || ''}, ''), staff_people.venmo)
  `;
}

module.exports = async function handler(req, res) {
  if (!require('./_lib/auth').requireStaff(req, res)) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  try {
    await ensureTable();
    const body = req.body || {};
    const bookingId = String(body.bookingId || '').trim();
    const slot = parseInt(body.slot, 10);

    if (!bookingId || (slot !== 1 && slot !== 2)) {
      res.status(400).json({ error: 'bookingId and slot (1 or 2) are required' });
      return;
    }

    // Release a slot
    if (body.release) {
      await sql`DELETE FROM staff_signups WHERE booking_id=${bookingId} AND slot=${slot}`;
      res.status(200).json({ ok: true, released: true });
      return;
    }

    const name = String(body.name || '').trim();
    const venmo = String(body.venmo || '').trim();
    if (!name) { res.status(400).json({ error: 'name is required to claim a slot' }); return; }

    // Claim only if open. ON CONFLICT DO NOTHING means an already-claimed slot
    // is not overwritten; rowCount tells us whether we got it.
    const r = await sql`
      INSERT INTO staff_signups (booking_id, slot, name, claimed_at)
      VALUES (${bookingId}, ${slot}, ${name}, ${Date.now()})
      ON CONFLICT (booking_id, slot) DO NOTHING
    `;
    if ((r.rowCount || 0) === 0) {
      const cur = await sql`SELECT name FROM staff_signups WHERE booking_id=${bookingId} AND slot=${slot}`;
      const takenBy = (cur.rows[0] && cur.rows[0].name) || 'someone';
      res.status(409).json({ error: 'already_claimed', takenBy: takenBy });
      return;
    }
    try { await rememberPerson(name, venmo); } catch (e) { /* roster is best-effort */ }
    res.status(200).json({ ok: true, claimed: true, name: name });
  } catch (e) {
    res.status(500).json({ error: 'Save failed', detail: String((e && e.message) || e) });
  }
};
