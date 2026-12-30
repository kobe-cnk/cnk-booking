// Prospecting page sign-in and rep account management.
// GET                                   -> { authed, admin, name }
// POST { action:'login', username, password }  (an email + the admin password signs in as admin)
// POST { action:'logout' }
// Admin only:
// POST { action:'users' }                         -> list reps
// POST { action:'add', name, username, password } -> create a rep
// POST { action:'reset', username, password }     -> new password
// POST { action:'remove', username }              -> delete a rep
const { sql } = require('@vercel/postgres');
const auth = require('./_lib/auth');
const users = require('./_lib/prospect-users');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const w = await users.who(req);
      res.status(200).json({ ok: true, authed: !!w, admin: !!(w && w.admin), name: w ? w.name : '' });
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
    let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } } body = body || {};
    const action = String(body.action || '');

    if (action === 'logout') { auth.clearAllSessions(res); res.status(200).json({ ok: true }); return; }

    if (action === 'login') {
      const login = String(body.username || '').trim();
      const pw = String(body.password || '');
      if (login.indexOf('@') !== -1) {
        if (auth.checkLogin(login, pw)) { auth.setSession(res); res.status(200).json({ ok: true, admin: true, name: '' }); return; }
      } else {
        const u = await users.getUser(login);
        if (u && auth.checkPass(pw, u.pass_hash)) { auth.setRepSession(res, u.username); res.status(200).json({ ok: true, admin: false, name: u.name || u.username }); return; }
      }
      await new Promise(r => setTimeout(r, 900)); // slow down guessing
      res.status(401).json({ ok: false, error: 'bad_login' });
      return;
    }

    // Everything below is admin only.
    if (!auth.requireAdmin(req, res)) return;
    await users.ensureUsers();

    if (action === 'users') {
      const { rows } = await sql`SELECT username, name, created FROM prospect_users ORDER BY name ASC`;
      res.status(200).json({ ok: true, users: rows });
      return;
    }
    if (action === 'add') {
      const username = users.cleanUsername(body.username);
      const name = String(body.name || '').trim().slice(0, 60);
      const pw = String(body.password || '');
      if (!username || !name) { res.status(400).json({ ok: false, error: 'Name and username are required.' }); return; }
      if (pw.length < 6) { res.status(400).json({ ok: false, error: 'Password must be at least 6 characters.' }); return; }
      if (await users.getUser(username)) { res.status(409).json({ ok: false, error: 'That username is already taken.' }); return; }
      await sql`INSERT INTO prospect_users (username, name, pass_hash, created) VALUES (${username}, ${name}, ${auth.hashPass(pw)}, ${Date.now()})`;
      res.status(200).json({ ok: true, username, name });
      return;
    }
    if (action === 'reset') {
      const username = users.cleanUsername(body.username);
      const pw = String(body.password || '');
      if (pw.length < 6) { res.status(400).json({ ok: false, error: 'Password must be at least 6 characters.' }); return; }
      await sql`UPDATE prospect_users SET pass_hash=${auth.hashPass(pw)} WHERE username=${username}`;
      res.status(200).json({ ok: true });
      return;
    }
    if (action === 'remove') {
      await sql`DELETE FROM prospect_users WHERE username=${users.cleanUsername(body.username)}`;
      res.status(200).json({ ok: true });
      return;
    }
    res.status(400).json({ ok: false, error: 'Unknown action' });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Server error', detail: String(e && e.message || e) });
  }
};
