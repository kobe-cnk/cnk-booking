// Seasonal print overlays for the booths.
// An overlay is a full-size (1200x1800) transparent PNG that DSLR Remote Pro
// lays over the whole print ("overlay.png" in the layout folder).
const { sql } = require('@vercel/postgres');

async function ensureOverlays() {
  await sql`CREATE TABLE IF NOT EXISTS booth_overlays (
    id TEXT PRIMARY KEY,
    name TEXT,
    start_md TEXT,      -- 'MM-DD' first day shown (Mountain time)
    end_md TEXT,        -- 'MM-DD' last day shown; may wrap past Dec 31
    enabled BOOLEAN DEFAULT TRUE,
    png TEXT,           -- base64 PNG, 1200x1800, transparent
    design JSONB,       -- how it was built (art key, size, offsets) so it can be re-edited
    created BIGINT,
    updated BIGINT
  )`;
  await sql`ALTER TABLE booth_overlays ADD COLUMN IF NOT EXISTS rule TEXT`;
  await sql`CREATE TABLE IF NOT EXISTS booth_welcome (
    id TEXT PRIMARY KEY,
    png TEXT,
    updated BIGINT
  )`;
  await sql`CREATE TABLE IF NOT EXISTS booth_event_overlays (
    booth TEXT PRIMARY KEY,   -- booth name, e.g. 'Booth 6 - Rentals'
    name TEXT,                -- event label, e.g. 'Smith Wedding'
    png TEXT,                 -- base64 full-strip PNG (1200x1800)
    updated BIGINT,
    fetched_at BIGINT,        -- last time the booth downloaded it
    fetched_version TEXT
  )`;
  await sql`CREATE TABLE IF NOT EXISTS booth_overlay_settings (
    k TEXT PRIMARY KEY,
    v TEXT
  )`;
  await sql`CREATE TABLE IF NOT EXISTS booth_overlay_checkins (
    booth TEXT PRIMARY KEY,
    overlay_id TEXT,
    overlay_name TEXT,
    at BIGINT
  )`;
  await sql`ALTER TABLE booth_overlay_checkins ADD COLUMN IF NOT EXISTS welcome_at BIGINT`;
}

async function getSettings() {
  const { rows } = await sql`SELECT k, v FROM booth_overlay_settings`;
  const s = { mode: 'auto', manual_id: '' };
  rows.forEach(function (r) { s[r.k] = r.v; });
  return s;
}

async function setSetting(k, v) {
  await sql`INSERT INTO booth_overlay_settings (k, v) VALUES (${k}, ${v})
            ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`;
}

// Holidays that land on a different date each year.
// A rule looks like 'easter:7:0' = from 7 days before Easter through 0 days after.
const MOVING = {
  easter: 'Easter Sunday',
  mlk: 'Martin Luther King Jr. Day (3rd Monday of January)',
  presidents: "Presidents' Day (3rd Monday of February)",
  memorial: 'Memorial Day (last Monday of May)',
  labor: 'Labor Day (1st Monday of September)',
  columbus: 'Columbus / Indigenous Peoples\' Day (2nd Monday of October)',
  thanksgiving: 'Thanksgiving (4th Thursday of November)'
};
function nthWeekday(year, month, weekday, n) { // month 1-12, weekday 0=Sun, n>=1 or -1 for last
  if (n === -1) { const d = new Date(Date.UTC(year, month, 0)); while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() - 1); return d; }
  const d = new Date(Date.UTC(year, month - 1, 1)); while (d.getUTCDay() !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCDate(d.getUTCDate() + 7 * (n - 1)); return d;
}
function easter(year) { // Anonymous Gregorian algorithm
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}
function holidayDate(key, year) {
  switch (key) {
    case 'easter': return easter(year);
    case 'mlk': return nthWeekday(year, 1, 1, 3);
    case 'presidents': return nthWeekday(year, 2, 1, 3);
    case 'memorial': return nthWeekday(year, 5, 1, -1);
    case 'labor': return nthWeekday(year, 9, 1, 1);
    case 'columbus': return nthWeekday(year, 10, 1, 2);
    case 'thanksgiving': return nthWeekday(year, 11, 4, 4);
  }
  return null;
}
function md(d) { return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
function parseRule(rule) {
  const p = String(rule || '').split(':');
  if (!MOVING[p[0]]) return null;
  const before = Math.max(0, Math.min(60, parseInt(p[1], 10) || 0)), after = Math.max(0, Math.min(30, parseInt(p[2], 10) || 0));
  return { key: p[0], before, after };
}
// This year's window for a moving holiday, as MM-DD start/end.
function ruleWindow(rule, now) {
  const r = parseRule(rule); if (!r) return null;
  const year = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', year: 'numeric' }).format(now || new Date()));
  const h = holidayDate(r.key, year);
  const s = new Date(h); s.setUTCDate(s.getUTCDate() - r.before);
  const e = new Date(h); e.setUTCDate(e.getUTCDate() + r.after);
  return { start_md: md(s), end_md: md(e), holiday_md: md(h) };
}
// Resolve the dates an overlay uses this year (fixed dates, or computed for moving holidays).
function withDates(row, now) {
  const w = row.rule ? ruleWindow(row.rule, now) : null;
  return w ? Object.assign({}, row, { start_md: w.start_md, end_md: w.end_md, holiday_md: w.holiday_md }) : row;
}

// Today's date in Mountain time as 'MM-DD'.
function todayMD(now) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', month: '2-digit', day: '2-digit' })
    .formatToParts(now || new Date());
  const get = function (t) { return (p.find(function (x) { return x.type === t; }) || {}).value; };
  return get('month') + '-' + get('day');
}

function inRange(md, start, end) {
  if (!start || !end) return false;
  if (start <= end) return md >= start && md <= end;
  return md >= start || md <= end; // wraps the new year, e.g. 12-26 .. 01-02
}

// Length of a range in days (approx, for picking the most specific match).
function spanDays(start, end) {
  const d = function (md) { const a = md.split('-'); return (Number(a[0]) - 1) * 31 + Number(a[1]); };
  let n = d(end) - d(start);
  if (n < 0) n += 372;
  return n;
}

// Which overlay should the booths show right now? Returns a row (without png) or null.
async function currentOverlay(now) {
  const s = await getSettings();
  if (s.mode === 'manual') {
    if (!s.manual_id) return { none: true, mode: 'manual' };
    const { rows } = await sql`SELECT id, name, start_md, end_md, rule, updated FROM booth_overlays WHERE id=${s.manual_id}`;
    return rows[0] ? Object.assign({ mode: 'manual' }, withDates(rows[0], now)) : { none: true, mode: 'manual' };
  }
  const md = todayMD(now);
  const q2 = await sql`SELECT id, name, start_md, end_md, rule, updated FROM booth_overlays WHERE enabled = TRUE`;
  const rows = q2.rows.map(function (r) { return withDates(r, now); });
  const hits = rows.filter(function (r) { return inRange(md, r.start_md, r.end_md); });
  if (!hits.length) return { none: true, mode: 'auto' };
  // If two holidays overlap, the shorter (more specific) window wins.
  hits.sort(function (a, b) { return spanDays(a.start_md, a.end_md) - spanDays(b.start_md, b.end_md); });
  return Object.assign({ mode: 'auto' }, hits[0]);
}

// A fully transparent 1200x1800 PNG, built once, used when no overlay is active.
let BLANK = null;
function blankPng() {
  if (BLANK) return BLANK;
  const zlib = require('zlib');
  const W = 1200, H = 1800;
  const row = Buffer.alloc(1 + W * 4); // filter byte 0 + RGBA zeros
  const raw = Buffer.alloc(row.length * H);
  const idat = zlib.deflateSync(raw, { level: 9 });
  const crcTable = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc = function (buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = function (type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  BLANK = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  return BLANK;
}

module.exports = { ensureOverlays, getSettings, setSetting, todayMD, inRange, currentOverlay, blankPng, MOVING, parseRule, ruleWindow, withDates };
