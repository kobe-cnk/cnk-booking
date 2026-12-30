// Prospecting rep accounts. Reps can only reach the prospects list; admins can reach everything.
const { sql } = require('@vercel/postgres');
const auth = require('./auth');

async function ensureUsers() {
  await sql`CREATE TABLE IF NOT EXISTS prospect_users (
    username TEXT PRIMARY KEY,
    name TEXT,
    pass_hash TEXT,
    created BIGINT
  )`;
}

function cleanUsername(u) { return String(u || '').trim().toLowerCase().replace(/[^a-z0-9._@+-]/g, ''); }

async function getUser(username) {
  await ensureUsers();
  const { rows } = await sql`SELECT username, name, pass_hash FROM prospect_users WHERE username=${cleanUsername(username)}`;
  return rows[0] || null;
}

// Who is using the prospects page? { admin:true, name:'' } | { admin:false, name, username } | null
async function who(req) {
  if (auth.isAdmin(req)) return { admin: true, name: '', username: '' };
  const u = auth.repUsername(req);
  if (!u) return null;
  const user = await getUser(u); // a removed user loses access right away
  if (!user) return null;
  return { admin: false, name: user.name || user.username, username: user.username };
}

module.exports = { ensureUsers, cleanUsername, getUser, who };
