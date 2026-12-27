// Lucky scratcher: every Nth scratch (site-wide) wins a one-time promo code.
// Winners get a __PROMO__ record (maxUses 1) that the booking page's promo engine already honours.
const { sql } = require('@vercel/postgres');
const crypto = require('crypto');

const EVERY = parseInt(process.env.SCRATCH_EVERY || '25', 10);
// Each winner gets a random whole-dollar discount between MIN and MAX.
const PRIZE = {
  min: parseInt(process.env.SCRATCH_PRIZE_MIN || '25', 10),
  max: parseInt(process.env.SCRATCH_PRIZE_MAX || '100', 10),
  days: parseInt(process.env.SCRATCH_PRIZE_DAYS || '90', 10)
};
const label = amt => '$' + amt + ' off your booking';
const pickAmount = () => PRIZE.min + crypto.randomInt(PRIZE.max - PRIZE.min + 1);
// Every other ticket still wins a smaller random discount.
const SMALL = { min: parseInt(process.env.SCRATCH_SMALL_MIN || '1', 10), max: parseInt(process.env.SCRATCH_SMALL_MAX || '20', 10) };
const pickSmall = () => SMALL.min + crypto.randomInt(SMALL.max - SMALL.min + 1);
// Every 100th ticket is the grand prize.
const GRAND = { every: parseInt(process.env.SCRATCH_GRAND_EVERY || '100', 10), min: parseInt(process.env.SCRATCH_GRAND_MIN || '75', 10), max: parseInt(process.env.SCRATCH_GRAND_MAX || '150', 10) };
const pickGrand = () => GRAND.min + crypto.randomInt(GRAND.max - GRAND.min + 1);
const RESEND_KEY = process.env.RESEND_API_KEY;
const FROM = process.env.RESEND_FROM || 'Lucky Booths <onboarding@resend.dev>';
const TO = 'photos@cnkbooths.com';
const DAY = 24 * 60 * 60 * 1000;

const hash = s => crypto.createHash('sha256').update('lucky-scratch:' + s).digest('hex').slice(0, 32);
const newCode = () => { const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c = ''; const r = crypto.randomBytes(6); for (let i = 0; i < 6; i++) c += a[r[i] % a.length]; return 'LUCKY-' + c; };

async function ensure() {
  await sql`CREATE TABLE IF NOT EXISTS scratch_plays (id BIGSERIAL PRIMARY KEY, ip_hash TEXT, device TEXT, created BIGINT, win BOOLEAN, code TEXT)`;
  await sql`ALTER TABLE scratch_plays ADD COLUMN IF NOT EXISTS amount INT`;
}

async function notify(code, n, amt) {
  if (!RESEND_KEY) return;
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [TO], subject: 'Scratch-off winner: ' + code,
        html: '<div style="font-family:Arial,sans-serif;color:#3B1414"><h2 style="color:#A51C24">Someone won the Lucky scratcher</h2><p>Scratch #' + n + ' won <b>' + label(amt) + '</b>.</p><p>Code: <b>' + code + '</b> (one use, expires in ' + PRIZE.days + ' days). It is already set up in Promo Codes on the admin dashboard.</p></div>' })
    });
  } catch (e) {}
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  try {
    let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } } body = body || {};
    const ip = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '').split(',')[0].trim() || 'unknown';
    const ipHash = hash(ip), device = String(body.device || '').replace(/[^a-z0-9-]/gi, '').slice(0, 64) || 'none';
    const since = Date.now() - DAY;
    await ensure();
    const prev = await sql`SELECT win, code, created, amount FROM scratch_plays WHERE created > ${since} AND (ip_hash = ${ipHash} OR device = ${device}) ORDER BY created DESC LIMIT 1`;
    if (prev.rows.length) {
      const p = prev.rows[0];
      res.status(200).json({ ok: true, already: true, win: !!p.win, code: p.code || null, prize: p.win ? label(p.amount || SMALL.min) : null, every: EVERY, next: Number(p.created) + DAY });
      return;
    }
    const ins = await sql`INSERT INTO scratch_plays (ip_hash, device, created, win, code) VALUES (${ipHash}, ${device}, ${Date.now()}, false, null) RETURNING id`;
    const n = Number(ins.rows[0].id);
    const grand = n % GRAND.every === 0, big = grand || n % EVERY === 0;
    const code = newCode(), amt = grand ? pickGrand() : big ? pickAmount() : pickSmall();
    const exp = new Date(Date.now() + PRIZE.days * DAY).toISOString().slice(0, 10);
    const rec = { id: '__PROMO__' + code, code, type: 'flat', value: amt, expires: exp, maxUses: 1, uses: 0, active: true, status: 'promo', source: 'scratch', note: (grand ? 'Scratch-off grand prize #' : big ? 'Scratch-off jackpot #' : 'Scratch-off ticket #') + n, created: Date.now() };
    await sql`INSERT INTO bookings (id, name, status, source, created, data) VALUES (${rec.id}, ${''}, ${'promo'}, ${'promo'}, ${rec.created}, ${JSON.stringify(rec)}) ON CONFLICT (id) DO NOTHING`;
    await sql`UPDATE scratch_plays SET win = true, code = ${code}, amount = ${amt} WHERE id = ${n}`;
    if (big) await notify(code, n, amt);
    res.status(200).json({ ok: true, win: true, code, prize: label(amt), amount: amt, big, grand, expires: exp, every: EVERY });
  } catch (e) {
    res.status(500).json({ error: 'scratch_failed' });
  }
};
