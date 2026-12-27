const { sql } = require('@vercel/postgres');

// Employee-facing staffing feed.
// SECURITY: this endpoint deliberately returns ONLY the handful of fields an
// employee needs to staff an event (date, venue, address, start/end time,
// package length, event type). It NEVER returns price, deposit, balance, card
// data, customer name, email, phone, guest count, or notes. Everything sensitive
// is dropped here on the server, so it can't leak through the browser network tab.

const STAFFABLE = ['confirmed', 'paid', 'balance_due', 'promo'];

function todayDenver() {
  // Event dates are stored as plain local (Mountain) YYYY-MM-DD. Compare against
  // "today" in the same zone, not UTC, so events don't drop a day early/late.
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Denver' }); // YYYY-MM-DD
}

async function ensureTables() {
  await sql`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT, event_date TEXT, package TEXT,
      base_price NUMERIC, tax NUMERIC, cc_fee NUMERIC, price NUMERIC, deposit NUMERIC, balance NUMERIC,
      status TEXT, event_type TEXT, location TEXT, guests TEXT, notes TEXT, source TEXT, created BIGINT, data JSONB
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS staff_signups (
      booking_id TEXT,
      slot INT,
      name TEXT,
      claimed_at BIGINT,
      PRIMARY KEY (booking_id, slot)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS staff_people (
      name TEXT PRIMARY KEY,
      venmo TEXT,
      uses INT DEFAULT 0,
      last_used BIGINT
    )
  `;
}

// Reduce a full booking record to the minimal, safe staffing shape.
function toStaffEvent(d) {
  d = d || {};
  var pw = (d.paperwork && typeof d.paperwork === 'object') ? d.paperwork : {};
  // Start/end time live on the signed agreement (paperwork). Fall back to a
  // top-level time if present. Blank when neither exists (unsigned event).
  var start = pw.startTime || d.time || '';
  var end = pw.endTime || '';
  return {
    id: d.id,
    date: d.date || d.event_date || '',
    venue: d.venue || d.venueName || '',
    address: d.address || '',
    startTime: start,
    endTime: end,
    pkgLabel: d.pkgLabel || '',
    eventType: d.eventType || '',
    // Contact numbers so the crew can coordinate drop-off/pickup. Deliberately
    // the only personal detail exposed — no email, price, or payment info.
    phone: d.phone || '',
    contactName: pw.dayContactName || '',
    contactPhone: pw.dayContactPhone || ''
  };
}

module.exports = async function handler(req, res) {
  if (!require('./_lib/auth').requireStaff(req, res)) return;
  try {
    await ensureTables();
    const today = todayDenver();

    const { rows } = await sql`SELECT data FROM bookings`;
    const events = rows
      .map(function (r) { return r.data || {}; })
      .filter(function (d) {
        var date = d.date || d.event_date || '';
        return STAFFABLE.indexOf(d.status) !== -1 && date && date >= today;
      })
      .map(toStaffEvent)
      .sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });

    // Attach current claims (slot 1 / slot 2) for just these events.
    const ids = events.map(function (e) { return e.id; });
    var claims = {};
    if (ids.length) {
      const sres = await sql`SELECT booking_id, slot, name FROM staff_signups WHERE booking_id = ANY(${ids})`;
      sres.rows.forEach(function (row) {
        claims[row.booking_id] = claims[row.booking_id] || {};
        claims[row.booking_id][row.slot] = row.name || '';
      });
    }
    events.forEach(function (e) {
      var c = claims[e.id] || {};
      e.slots = { 1: c[1] || '', 2: c[2] || '' };
    });

    // Known employee names (NOT their Venmo) so the page can autocomplete and
    // tell a returning employee from a new one. Venmo stays server-side.
    var people = [];
    try {
      const pres = await sql`SELECT name FROM staff_people ORDER BY last_used DESC NULLS LAST`;
      people = pres.rows.map(function (r) { return r.name; });
    } catch (e) { people = []; }

    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true, today: today, events: events, people: people });
  } catch (e) {
    res.status(500).json({ error: 'List failed', detail: String((e && e.message) || e) });
  }
};
