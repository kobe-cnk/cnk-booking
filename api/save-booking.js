const { sql } = require('@vercel/postgres');

async function ensurePartnerTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS partnerships (
      id TEXT PRIMARY KEY,
      venue_name TEXT,
      signer_name TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      sign_date TEXT,
      status TEXT,
      created BIGINT,
      data JSONB
    )
  `;
}

async function savePartnership(req, res, b) {
  await ensurePartnerTable();
  await sql`
    INSERT INTO partnerships (id, venue_name, signer_name, email, phone, address, sign_date, status, created, data)
    VALUES (${b.id}, ${b.venueName||''}, ${b.signerName||''}, ${b.email||''}, ${b.phone||''}, ${b.address||''}, ${b.signDate||''}, ${b.status||'signed'}, ${b.created||Date.now()}, ${JSON.stringify(b)})
    ON CONFLICT (id) DO UPDATE SET
      venue_name=EXCLUDED.venue_name, signer_name=EXCLUDED.signer_name, email=EXCLUDED.email,
      phone=EXCLUDED.phone, address=EXCLUDED.address, sign_date=EXCLUDED.sign_date,
      status=EXCLUDED.status, data=EXCLUDED.data
  `;
  res.status(200).json({ ok: true, id: b.id });
}

async function ensureTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      name TEXT,
      email TEXT,
      phone TEXT,
      event_date TEXT,
      package TEXT,
      base_price NUMERIC,
      tax NUMERIC,
      cc_fee NUMERIC,
      price NUMERIC,
      deposit NUMERIC,
      balance NUMERIC,
      status TEXT,
      event_type TEXT,
      location TEXT,
      guests TEXT,
      notes TEXT,
      source TEXT,
      created BIGINT,
      data JSONB
    )
  `;
}


// --- Public (non-admin) writes may create a booking, but may not overwrite one ---
// Customers' pages only ever add details to their own fresh booking (card saved, etc.).
// So for non-admin callers: existing bookings older than the checkout window are locked,
// blank values never wipe stored ones, and payment/price/status fields can only be filled in, never changed.
const CHECKOUT_WINDOW_MS = 6 * 60 * 60 * 1000;
const PROTECTED = ['price','basePrice','tax','ccFee','deposit','balance','amountPaid','status','paid','paidAt','paymentId','squarePaymentId','balancePaymentId','balancePaidAt','refunded','refundId','signToken','signed','signedAt','confirmEmailSent','squareCardId','squareCustomerId','cardAuthorized','created','source'];
function blank(v) { return v === undefined || v === null || v === ''; }
function mergePublic(existing, incoming) {
  const out = Object.assign({}, existing);
  Object.keys(incoming || {}).forEach(function (k) {
    const v = incoming[k];
    if (blank(v)) return;
    if (PROTECTED.indexOf(k) !== -1 && !blank(existing[k])) return;
    out[k] = v;
  });
  out.id = existing.id;
  return out;
}
async function findExisting(table, id) {
  const { rows } = table === 'partnerships'
    ? await sql`SELECT data, created FROM partnerships WHERE id = ${id} LIMIT 1`
    : await sql`SELECT data, created FROM bookings WHERE id = ${id} LIMIT 1`;
  if (!rows.length) return null;
  const d = rows[0].data || {};
  return { data: d, created: Number(d.created || rows[0].created || 0) };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  try {
    const b = req.body || {};
    if (!b.id) { res.status(400).json({ error: 'Missing booking id' }); return; }
    // Promo codes, pricing, blocked dates and other settings records can only be written by an admin.
    if (String(b.id).indexOf('__') === 0 && String(b.id).indexOf('__PARTNER__') !== 0 && b.recordType !== 'partnership') {
      if (!require('./_lib/auth').requireAdmin(req, res)) return;
    }
    const __auth = require('./_lib/auth');
    const __trusted = __auth.isAdmin(req) || __auth.isInternal(req);
    // --- Partnership agreements go to a completely separate table (never touch bookings) ---
    if (b.recordType === 'partnership' || String(b.id || '').indexOf('__PARTNER__') === 0) {
      if (!__trusted) {
        await ensurePartnerTable();
        const ex = await findExisting('partnerships', b.id);
        if (ex) {
          if (Date.now() - ex.created > CHECKOUT_WINDOW_MS) { res.status(403).json({ ok: false, error: 'record_locked' }); return; }
          return await savePartnership(req, res, mergePublic(ex.data, b));
        }
      }
      return await savePartnership(req, res, b);
    }
    await ensureTable();
    if (!__trusted && String(b.id).indexOf('__') !== 0) {
      const ex = await findExisting('bookings', b.id);
      if (ex) {
        if (Date.now() - ex.created > CHECKOUT_WINDOW_MS) { res.status(403).json({ ok: false, error: 'booking_locked', message: 'This booking can only be changed by Lucky Booths. Please call or text 385-203-9665.' }); return; }
        const merged = mergePublic(ex.data, Object.assign({}, b));
        Object.keys(b).forEach(function (k) { delete b[k]; });
        Object.assign(b, merged);
      }
    }
    // --- Availability guard ---
    const isSpecial = String(b.id || '').indexOf('__') === 0 || b.status === 'blocked';
    const TOTAL_BOOTHS = parseInt(process.env.TOTAL_BOOTHS || '1', 10);
    if (b && b.date && !isSpecial) {
      // Read the same way list-bookings does (SELECT data) — this path returns fresh rows
      // reliably — then match the date in JS so we don't depend on the event_date column.
      const { rows } = await sql`SELECT data FROM bookings`;
      const __exists = rows.some(function(r){ return r && r.data && String(r.data.id)===String(b.id); }); /*__cnkUpdateSkipsConflict*/
      const sameDate = rows
        .map(function (r) { return r.data || {}; })
        .filter(function (x) { return x && String(x.date || '') === String(b.date) && String(x.id || '') !== String(b.id || ''); });
      // 1) Blocked date (event / trade show)
      if (!__exists && sameDate.some(function (x) { return String(x.status || '').toLowerCase() === 'blocked' || (String(x.id || '').indexOf('__BLOCK__') === 0 && ['cancelled','removed'].indexOf(String(x.status || '').toLowerCase()) === -1); })) {
        res.status(409).json({ error: 'date_unavailable', message: 'That date is unavailable. Please choose another date.', blocked: true });
        return;
      }
      // 2) At booth capacity
      const activeOnDate = sameDate.filter(function (x) {
        var s = String(x.status || '').toLowerCase();
        return ['cancelled', 'canceled', 'declined', 'refunded', 'void', 'blocked'].indexOf(s) === -1
          && String(x.id || '').indexOf('__') !== 0;
      });
      if (!__exists && activeOnDate.length >= TOTAL_BOOTHS) { /*__cnkCapacitySkipsUpdate*/
        res.status(409).json({ error: 'date_unavailable', message: 'That date is already fully booked. Please choose another date.', booked: activeOnDate.length, booths: TOTAL_BOOTHS });
        return;
      }
    }

    await sql`
      INSERT INTO bookings (id, name, email, phone, event_date, package, base_price, tax, cc_fee, price, deposit, balance, status, event_type, location, guests, notes, source, created, data)
      VALUES (${b.id}, ${b.name||''}, ${b.email||''}, ${b.phone||''}, ${b.date||''}, ${b.package||''}, ${b.basePrice||0}, ${b.tax||0}, ${b.ccFee||0}, ${b.price||0}, ${b.deposit||0}, ${b.balance||0}, ${b.status||'confirmed'}, ${b.eventType||''}, ${b.location||''}, ${b.guests||''}, ${b.notes||''}, ${b.source||''}, ${b.created||Date.now()}, ${JSON.stringify(b)})
      ON CONFLICT (id) DO UPDATE SET
        name=EXCLUDED.name, email=EXCLUDED.email, phone=EXCLUDED.phone, event_date=EXCLUDED.event_date,
        package=EXCLUDED.package, base_price=EXCLUDED.base_price, tax=EXCLUDED.tax, cc_fee=EXCLUDED.cc_fee,
        price=EXCLUDED.price, deposit=EXCLUDED.deposit, balance=EXCLUDED.balance, status=EXCLUDED.status,
        event_type=EXCLUDED.event_type, location=EXCLUDED.location, guests=EXCLUDED.guests,
        notes=EXCLUDED.notes, source=EXCLUDED.source, data=EXCLUDED.data
    `;
    res.status(200).json({ ok: true, id: b.id });
  } catch (e) {
    res.status(500).json({ error: 'Save failed', detail: String(e && e.message || e) });
  }
};
