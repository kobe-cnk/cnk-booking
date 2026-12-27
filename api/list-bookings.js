const { sql } = require('@vercel/postgres');
const auth = require('./_lib/auth');

// What the public booking page may see: dates and status for availability, plus
// non-secret settings records. No names, contact details, prices, tokens, cards or promo codes.
function publicView(d) {
  if (!d || typeof d !== 'object') return null;
  const id = String(d.id || '');
  if (id.indexOf('__PROMO__') === 0 || id.indexOf('__PARTNER__') === 0) return null;
  if (id.indexOf('__') === 0) {
    if (id.indexOf('__BLOCK__') === 0) return { id: d.id, date: d.date, status: d.status, name: d.name, notes: d.notes };
    const o = Object.assign({}, d); ['email','phone','signToken','squareCardId','squareCustomerId','paymentId','paperwork'].forEach(k => delete o[k]); return o;
  }
  return { id: d.id, date: d.date, status: d.status, package: d.package, created: d.created };
}

// Strip heavy base64 signature images from list payloads.
// The image stays in the database (full record still has it); it is simply
// not shipped in bulk list responses, where it is never displayed — only its
// presence matters. This keeps the admin fast instead of moving tens of KB of
// base64 per booking on every refresh. A truthy marker is preserved so the
// "Signed" indicator still works.
function slim(d) {
  if (!d || typeof d !== 'object') return d;
  var hasTop = !!d.signatureImg;
  var pw = d.paperwork;
  var hasPw = pw && typeof pw === 'object' && !!pw.signatureImg;
  if (!hasTop && !hasPw) return d;
  var o;
  try { o = JSON.parse(JSON.stringify(d)); } catch (e) { return d; }
  if (hasTop) { o._hadSignatureImg = true; o.signatureImg = ''; }
  if (hasPw) { o.paperwork.signatureImg = '1'; } // keep truthy, drop the weight
  return o;
}

module.exports = async function handler(req, res) {
  try {
    // --- Partnerships: completely separate list, never mixed with bookings ---
    const admin = auth.isAdmin(req);
    res.setHeader('Cache-Control', 'no-store');
    if (req.query && req.query.type === 'partnerships') {
      if (!auth.requireAdmin(req, res)) return;
      await sql`
        CREATE TABLE IF NOT EXISTS partnerships (
          id TEXT PRIMARY KEY, venue_name TEXT, signer_name TEXT, email TEXT, phone TEXT,
          address TEXT, sign_date TEXT, status TEXT, created BIGINT, data JSONB
        )
      `;
      const { rows } = await sql`SELECT data FROM partnerships ORDER BY created DESC`;
      res.status(200).json({ ok: true, partnerships: rows.map(function(r){ return slim(r.data); }) });
      return;
    }
    // Ensure table exists so a fresh DB doesn't error on first read
    await sql`
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT, event_date TEXT, package TEXT,
        base_price NUMERIC, tax NUMERIC, cc_fee NUMERIC, price NUMERIC, deposit NUMERIC, balance NUMERIC,
        status TEXT, event_type TEXT, location TEXT, guests TEXT, notes TEXT, source TEXT, created BIGINT, data JSONB
      )
    `;
    const { rows } = await sql`SELECT data FROM bookings ORDER BY created DESC`;
    const bookings = admin ? rows.map(function(r){ return slim(r.data); }) : rows.map(function(r){ return publicView(r.data); }).filter(Boolean);
    res.status(200).json({ ok: true, admin: admin, bookings: bookings });
  } catch (e) {
    res.status(500).json({ error: 'List failed', detail: String(e && e.message || e) });
  }
};
