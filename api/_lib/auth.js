// Admin session helpers. The password lives only in the Vercel env var ADMIN_PASSWORD;
// a signed, HttpOnly cookie proves a browser has logged in. Nothing secret reaches page code.
const crypto = require('crypto');

const COOKIE = 'lb_admin';
const TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const adminEmail = () => String(process.env.CNK_ADMIN_EMAIL || 'photos@cnkbooths.com').trim().toLowerCase();
const adminPassword = () => String(process.env.ADMIN_PASSWORD || '');
const secret = () => process.env.ADMIN_SESSION_SECRET ||
  crypto.createHash('sha256').update('lb-session:' + adminEmail() + ':' + adminPassword()).digest('hex');

function sign(payload) { return crypto.createHmac('sha256', secret()).update(payload).digest('base64url'); }
function same(a, b) { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }

function readCookie(req, name) {
  const raw = String((req.headers && req.headers.cookie) || '');
  for (const part of raw.split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return '';
}

function isAdmin(req) {
  if (!adminPassword()) return false;
  const v = readCookie(req, COOKIE); const dot = v.lastIndexOf('.');
  if (dot < 1) return false;
  const payload = v.slice(0, dot), sig = v.slice(dot + 1);
  if (!same(sig, sign(payload))) return false;
  const exp = Number(payload.split(':')[1] || 0);
  return exp > Date.now();
}

function checkLogin(email, password) {
  if (!adminPassword()) return false;
  const okEmail = same(String(email || '').trim().toLowerCase(), adminEmail());
  const okPass = same(crypto.createHash('sha256').update(String(password || '')).digest('hex'), crypto.createHash('sha256').update(adminPassword()).digest('hex'));
  return okEmail && okPass;
}

function setSession(res) {
  const payload = 'v1:' + (Date.now() + TTL_MS) + ':' + crypto.randomBytes(8).toString('hex');
  res.setHeader('Set-Cookie', COOKIE + '=' + encodeURIComponent(payload + '.' + sign(payload)) + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + Math.floor(TTL_MS / 1000));
}
function clearSession(res) { res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'); }

// Use at the top of an admin-only handler: if (!requireAdmin(req, res)) return;
function requireAdmin(req, res) {
  if (isAdmin(req)) return true;
  res.status(401).json({ ok: false, error: 'admin_login_required' });
  return false;
}

// Crew pages: employees enter a shared crew code (Vercel env var STAFF_CODE). Admins always pass.
// The staff page remembers the code on each phone after the first entry.
// Until STAFF_CODE is set the crew pages stay open, so nobody gets locked out mid-setup.
function staffOk(req) {
  if (isAdmin(req)) return true;
  const code = String(process.env.STAFF_CODE || '');
  if (!code) return true;
  const given = String((req.headers && (req.headers['x-staff-code'] || '')) || '');
  return given.length > 0 && same(crypto.createHash('sha256').update(given.trim().toLowerCase()).digest('hex'), crypto.createHash('sha256').update(code.trim().toLowerCase()).digest('hex'));
}
function requireStaff(req, res) {
  if (staffOk(req)) return true;
  res.status(401).json({ ok: false, error: 'staff_code_required' });
  return false;
}

// Server-to-server key: lets our own API (e.g. charge.js) update a booking without an admin cookie.
function internalKey() { return sign('lb-internal-save:v1'); }
function isInternal(req) { const k = String((req.headers && req.headers['x-internal-key']) || ''); return k.length > 0 && same(k, internalKey()); }

// ---- Prospecting rep logins (separate from admin; only open the prospects page) ----
const REP_COOKIE = 'lb_rep';
function hashPass(pw) { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(String(pw), salt, 32).toString('hex'); }
function checkPass(pw, stored) { const i = String(stored || '').indexOf(':'); if (i < 1) return false; const salt = stored.slice(0, i), h = stored.slice(i + 1); return same(crypto.scryptSync(String(pw), salt, 32).toString('hex'), h); }
function setRepSession(res, username) {
  const payload = 'r1:' + (Date.now() + TTL_MS) + ':' + Buffer.from(String(username)).toString('base64url');
  res.setHeader('Set-Cookie', REP_COOKIE + '=' + encodeURIComponent(payload + '.' + sign(payload)) + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + Math.floor(TTL_MS / 1000));
}
function clearAllSessions(res) {
  res.setHeader('Set-Cookie', [COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0', REP_COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0']);
}
function repUsername(req) {
  const v = readCookie(req, REP_COOKIE); const dot = v.lastIndexOf('.');
  if (dot < 1) return '';
  const payload = v.slice(0, dot), sig = v.slice(dot + 1);
  if (!same(sig, sign(payload))) return '';
  const parts = payload.split(':');
  if (!(Number(parts[1] || 0) > Date.now())) return '';
  try { return Buffer.from(parts[2] || '', 'base64url').toString('utf8'); } catch (e) { return ''; }
}

module.exports = { hashPass, checkPass, setRepSession, clearAllSessions, repUsername, internalKey, isInternal, staffOk, requireStaff, isAdmin, checkLogin, setSession, clearSession, requireAdmin, configured: () => !!adminPassword() };
