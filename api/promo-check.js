// Public: checks ONE promo code at checkout without ever listing codes.
// GET /api/promo-check?code=LUCKY-ABC123 -> { valid, reason, promo }
const { sql } = require('@vercel/postgres');
const norm = c => String(c || '').trim().toUpperCase().replace(/\s+/g, '');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const code = norm(req.query && req.query.code);
    if (!code || code.length > 40) { res.status(200).json({ ok: true, valid: false, reason: 'Enter a code' }); return; }
    const { rows } = await sql`SELECT data FROM bookings WHERE id LIKE '__PROMO__%'`;
    const p = rows.map(r => r.data).filter(d => d && norm(d.code) === code)[0];
    if (!p) { res.status(200).json({ ok: true, valid: false, reason: 'Code not found' }); return; }
    const used = await sql`SELECT COUNT(*)::int AS n FROM bookings WHERE id LIKE 'CNK-%' AND upper(data->>'promoCode') = ${code} AND lower(coalesce(data->>'status','')) <> 'cancelled'`;
    const uses = (used.rows[0] && used.rows[0].n) || 0;
    const promo = { id: p.id, code: norm(p.code), type: p.type, value: p.value, expires: p.expires || '', maxUses: p.maxUses || 0, uses, active: p.active !== false, status: 'promo' };
    let reason = '';
    if (!promo.active) reason = 'Code is inactive';
    else if (promo.expires) { const ex = new Date(String(promo.expires) + 'T23:59:59'); if (!isNaN(ex) && Date.now() > ex.getTime()) reason = 'Code expired'; }
    if (!reason && promo.maxUses && Number(promo.maxUses) > 0 && uses >= Number(promo.maxUses)) reason = 'Usage limit reached';
    res.status(200).json({ ok: true, valid: !reason, reason, promo });
  } catch (e) {
    res.status(500).json({ ok: false, valid: false, reason: 'Could not check code' });
  }
};
