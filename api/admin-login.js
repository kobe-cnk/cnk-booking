// POST { email, password } -> sets the admin session cookie.
// POST { logout: true }    -> clears it.
// GET                      -> { authed } so pages can tell if the session is still valid.
const auth = require('./_lib/auth');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') { res.status(200).json({ ok: true, authed: auth.isAdmin(req), configured: auth.configured() }); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } } body = body || {};
  if (body.logout) { auth.clearSession(res); res.status(200).json({ ok: true }); return; }
  if (!auth.configured()) { res.status(503).json({ ok: false, error: 'not_configured' }); return; }
  if (!auth.checkLogin(body.email, body.password)) {
    await new Promise(r => setTimeout(r, 900)); // slow down guessing
    res.status(401).json({ ok: false, error: 'bad_login' }); return;
  }
  auth.setSession(res);
  res.status(200).json({ ok: true });
};
