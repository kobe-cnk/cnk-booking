// Shared formatting for customer emails and documents.

// "2027-05-15" -> "Saturday, May 15, 2027"
function prettyDate(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(ymd || '');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// "18:30" -> "6:30 PM"
function fmtTime(t) {
  const p = String(t || '').split(':');
  if (p.length < 2) return String(t || '');
  const h = parseInt(p[0], 10);
  if (isNaN(h)) return String(t);
  const hh = h % 12 === 0 ? 12 : h % 12;
  return hh + ':' + p[1].slice(0, 2) + ' ' + (h >= 12 ? 'PM' : 'AM');
}

function startTime(b) { const pw = (b && b.paperwork) || {}; return pw.startTime || (b && b.startTime) || ''; }
function endTime(b) { const pw = (b && b.paperwork) || {}; return pw.endTime || (b && b.endTime) || ''; }

// "6:00 PM – 8:00 PM", "Starts 6:00 PM", or '' when no time is saved
function timeRange(b) {
  const s = startTime(b), e = endTime(b);
  if (s && e) return fmtTime(s) + ' \u2013 ' + fmtTime(e);
  if (s) return 'Starts ' + fmtTime(s);
  if (e) return 'Ends ' + fmtTime(e);
  return '';
}

module.exports = { prettyDate, fmtTime, timeRange };
