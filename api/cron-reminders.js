// Daily cron: find bookings whose event is EXACTLY 14 days away with a balance still owed,
// email a 'collect final payment' reminder to photos@luckybooths.com, and mark them reminded
// so each booking only triggers once. Scheduled via vercel.json crons (runs once/day).
const { sql } = require('@vercel/postgres');

const RESEND_KEY = process.env.RESEND_API_KEY;
const TO = 'photos@luckybooths.com';
const FROM = require('./_lib/from')();
const { timeRange } = require('./_lib/fmt');

function money(n){ n = Number(n)||0; return '$' + n.toFixed(2); }
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
// Date 14 days from 'today' in America/Denver (Utah), as YYYY-MM-DD
function targetDateStr(){
  const now = new Date();
  // shift to Denver time to avoid UTC off-by-one
  const denver = new Date(now.toLocaleString('en-US', { timeZone: 'America/Denver' }));
  denver.setDate(denver.getDate() + 14);
  const y = denver.getFullYear();
  const m = String(denver.getMonth()+1).padStart(2,'0');
  const d = String(denver.getDate()).padStart(2,'0');
  return y + '-' + m + '-' + d;
}

// today in America/Denver as YYYY-MM-DD
function todayDateStr(){
  const now = new Date();
  const denver = new Date(now.toLocaleString('en-US', { timeZone: 'America/Denver' }));
  const y = denver.getFullYear();
  const m = String(denver.getMonth() + 1).padStart(2, '0');
  const d = String(denver.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}


// Denver date N days from today, as YYYY-MM-DD
function daysOut(n){
  const denver = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Denver' }));
  denver.setDate(denver.getDate() + n);
  return denver.getFullYear() + '-' + String(denver.getMonth()+1).padStart(2,'0') + '-' + String(denver.getDate()).padStart(2,'0');
}
function prettyDate(ymd){
  try { const p = String(ymd).split('-').map(Number); return new Date(Date.UTC(p[0], p[1]-1, p[2], 12)).toLocaleDateString('en-US', { weekday:'long', month:'long', day:'numeric', year:'numeric', timeZone:'UTC' }); }
  catch (e) { return String(ymd||''); }
}

const FAILED = [];
// Customer countdown email: which = 'week' (7 days out), 'two' (2 days out) or 'day' (day before).
async function sendCountdownEmail(b, which){
  const to = String(b.email || '').trim();
  if (!to || to.indexOf('@') === -1) return false;
  const first = String(b.first || b.name || 'there').split(' ')[0];
  const when = 'one week away';
  const rows = [
    ['Event date', prettyDate(b.date)], ['Event time', timeRange(b)], ['Event type', b.eventType], ['Venue / location', b.location],
    ['Package', b.packageLabel || b.package], ['Guests', b.guests], ['Reference', b.id],
    (Number(b.balance) > 0.005 ? ['Balance due', money(b.balance)] : null)
  ].filter(Boolean).filter(function(l){ return l[1] !== undefined && l[1] !== null && l[1] !== ''; })
    .map(function(l){ return '<tr><td style="padding:4px 12px 4px 0;color:#888;">' + esc(l[0]) + '</td><td style="padding:4px 0;color:#111;font-weight:600;">' + esc(l[1]) + '</td></tr>'; }).join('');
  const li = function(t){ return '<li style="margin:0 0 8px;">' + t + '</li>'; };
  const weekHtml = '<div style="font-family:Arial,sans-serif;max-width:560px;color:#333;font-size:14px;line-height:1.5;">'
    + '<p>Hey ' + esc(first) + ', this is Lucky Booths! We are excited for your event ' + (which === 'day' ? 'tomorrow' : 'in 2 days') + '!</p>'
    + (which === 'day' && b.twoDayReminderSent ? '<p><em>If you already replied to our email from yesterday, thank you! Please disregard this one. We send it twice just to make sure nothing gets missed.</em></p>' : '')
    + '<p>Here is what we have on file:</p>'
    + '<table style="border-collapse:collapse;font-size:14px;">' + rows + '</table>'
    + '<p style="margin-top:16px;">Here is a list of quick verification questions below. If you want to get back to us on these, that would be fantastic!</p>'
    + '<ul style="padding-left:20px;">'
    + li('What is the exact event address?')
    + li('Who will be our &ldquo;day of event&rdquo; contact, and what&rsquo;s the best phone number to reach them?')
    + li('What time does your event start and end?')
    + li('For the photo strip overlay we include the option of having names/writing, and/or the event date. If you would like a custom logo, image, or design, we offer that as an add-on for $20. (Feel free to send inspiration or a logo if applicable.)')
    + li('Is the event indoor or outdoor?')
    + '</ul>'
    + '<p><strong>A few things to know before your event:</strong></p>'
    + '<ul style="padding-left:20px;">'
    + li('We arrive 30&ndash;40 minutes early to set up so everything is ready before your event starts.')
    + li('If you&rsquo;d like to extend your booth time during the event, additional hours are $200 per hour.')
    + li('We encourage our photo booth to be set up in a shaded/covered area. If shade or cover isn&rsquo;t available, we can provide a 10&prime; &times; 10&prime; canopy for $15.')
    + '</ul>'
    + '<p>Just reply to this email or call us at 385-203-9665. Let us know if you have any questions. We can&rsquo;t wait to celebrate with you!</p>'
    + '<p style="margin-top:20px;font-size:12px;color:#aaa;">Lucky Booths, Photo Booth Rentals, Utah</p></div>';
  const html = (which === 'two' || which === 'day') ? weekHtml : '<div style="font-family:Arial,sans-serif;max-width:560px;">'
    + '<h2 style="color:#A51C24;">' + 'Your event is one week away!' + '</h2>'
    + '<p style="color:#444;">Hi ' + esc(first) + ', your Lucky Booths photo booth is ' + when + ' and we are so excited to be part of it.</p>'
    + '<p style="color:#444;">Please take a quick look at your booking details below and make sure everything is correct:</p>'
    + '<table style="border-collapse:collapse;font-size:14px;">' + rows + '</table>'
    + '<p style="margin-top:16px;font-size:13px;color:#555;">If anything needs to change (time, address, setup spot), just reply to this email or call us at 385-203-9665.</p>'
    + '<p style="margin-top:20px;font-size:12px;color:#aaa;">Lucky Booths, Photo Booth Rentals, Utah</p></div>';
  const subject = which === 'day' ? 'Your Lucky Booths event is tomorrow! A few quick questions' : which === 'two' ? 'Your Lucky Booths event is in 2 days! A few quick questions' : 'One week until your Lucky Booths event';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: TO, subject: subject, html: html })
    });
    if (!r.ok) { let t = ''; try { t = await r.text(); } catch (e) {} console.error('countdown email failed', b.id, which, r.status, t); FAILED.push({ b: b, which: which, error: 'HTTP ' + r.status + ' ' + t.slice(0, 200) }); }
    return r.ok;
  } catch (e) { console.error('countdown email error', b.id, which, e && e.message); FAILED.push({ b: b, which: which, error: String(e && e.message || e) }); return false; }
}

// Card on file -> tell Kobe to charge it. The customer is NOT emailed.
async function sendChargeAlert(b){
  const nm = ((b.first || '') + ' ' + (b.last || '')).trim() || String(b.id || '');
  const bal = money(b.balance);
  const brand = b.cardBrand || 'Card';
  const last4 = b.cardLast4 || '';
  const html = '<div style="font-family:Arial,sans-serif;max-width:560px;">'
    + '<h2 style="color:#A51C24;">Ready to charge &mdash; event in 2 weeks</h2>'
    + '<p style="font-size:16px;"><strong>' + esc(nm) + '</strong><br>Event: <strong>' + esc(b.date) + '</strong></p>'
    + '<p style="font-size:26px;margin:16px 0;color:#A51C24;"><strong>' + esc(bal) + '</strong></p>'
    + '<p style="font-size:14px;">Card on file: <strong>' + esc(brand) + ' &bull;&bull;&bull;&bull; ' + esc(last4) + '</strong></p>'
    + '<p style="margin-top:18px;font-size:14px;border-left:3px solid #C4983A;padding-left:10px;">Admin panel &rarr; <strong>Balances Due</strong> &rarr; click <strong>Charge ' + esc(bal) + '</strong>.</p>'
    + '<p style="margin-top:20px;font-size:12px;color:#999;">Booking ' + esc(b.id) + '. Customer was not emailed &mdash; they authorized this card at booking.</p>'
    + '</div>';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [TO], subject: 'Ready to charge: ' + nm + ' - ' + bal + ' (' + (b.date || '') + ')', html: html })
    });
    return r.ok;
  } catch (e) { return false; }
}

// No card on file -> ask the customer to pay.
async function sendClientEmail(b){
  const to = String(b.email || '').trim();
  if (!to || to.indexOf('@') === -1) return false;
  const first = String(b.first || b.name || 'there').split(' ')[0];
  const bal = money(b.balance);
  const html = '<div style="font-family:Arial,sans-serif;max-width:560px;">'
    + '<h2 style="color:#A51C24;">Your Lucky Booths event is 2 weeks away</h2>'
    + '<p>Hi ' + esc(first) + ', your photo booth rental on <strong>' + esc(prettyDate(b.date)) + '</strong> is coming up.</p>'
    + '<p style="font-size:15px;">Balance due: <strong>' + esc(bal) + '</strong></p>'
    + '<p style="font-size:13px;color:#555;">Please reply to this email and we will send you a payment link.</p>'
    + '<p style="margin-top:20px;font-size:12px;color:#aaa;">Lucky Booths, Photo Booth Rentals, Utah</p>'
    + '</div>';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: TO, subject: 'Final payment due for your Lucky Booths event', html: html })
    });
    return r.ok;
  } catch (e) { return false; }
}

async function sendEmail(b){
  const finalDue = b.date; // event is 14 days out; reminder is to collect now
  const html = '<div style="font-family:Arial,sans-serif;max-width:560px;">'
    + '<h2 style="color:#A51C24;">Final Payment Due — Event in 2 Weeks</h2>'
    + '<p style="color:#444;">' + esc(b.name||'A client') + '\'s event is on <strong>' + esc(b.date) + '</strong> (14 days away). Time to collect the final payment.</p>'
    + '<table style="border-collapse:collapse;font-size:14px;">'
    + '<tr><td style="padding:4px 12px 4px 0;color:#888;">Reference</td><td style="padding:4px 0;font-weight:600;">' + esc(b.id) + '</td></tr>'
    + '<tr><td style="padding:4px 12px 4px 0;color:#888;">Client</td><td style="padding:4px 0;font-weight:600;">' + esc(b.name) + '</td></tr>'
    + '<tr><td style="padding:4px 12px 4px 0;color:#888;">Phone</td><td style="padding:4px 0;font-weight:600;">' + esc(b.phone||'') + '</td></tr>'
    + '<tr><td style="padding:4px 12px 4px 0;color:#888;">Event date</td><td style="padding:4px 0;font-weight:600;">' + esc(b.date) + '</td></tr>'
    + '<tr><td style="padding:4px 12px 4px 0;color:#888;">Total</td><td style="padding:4px 0;font-weight:600;">' + money(b.price) + '</td></tr>'
    + '<tr><td style="padding:4px 12px 4px 0;color:#888;">Paid</td><td style="padding:4px 0;font-weight:600;">' + money(b.deposit) + '</td></tr>'
    + '<tr><td style="padding:4px 12px 4px 0;color:#c0392b;">Balance to collect</td><td style="padding:4px 0;font-weight:700;color:#c0392b;">' + money(b.balance) + '</td></tr>'
    + '</table>'
    + '<p style="margin-top:16px;font-size:13px;color:#555;">Open the booking in the admin dashboard to charge the balance or record payment.</p>'
    + '<p style="margin-top:20px;font-size:12px;color:#aaa;">Lucky Booths booking system · automated reminder</p></div>';
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [TO], subject: 'Final payment due in 2 weeks: ' + (b.name||'') + ' (' + (b.id||'') + ')', html: html })
  });
  return r.ok;
}

module.exports = async function handler(req, res) {
  // Optional shared-secret check (CRON_SECRET) if set, so only Vercel cron can trigger.
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers['authorization'] || '';
    if (auth !== ('Bearer ' + secret)) { res.status(401).json({ ok:false, error:'Unauthorized' }); return; }
  }
  // Runs at 16:00 and 17:00 UTC; only the run that lands at 10 AM Utah time (MST or MDT) does the work.
  const denverHour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Denver', hour: 'numeric', hour12: false }));
  if (denverHour !== 10 && !(req.query && req.query.force === '1')) { res.status(200).json({ ok:true, skipped:'not 10am Mountain', denverHour }); return; }
  if (!RESEND_KEY) { res.status(200).json({ ok:false, error:'Email not configured' }); return; }
  FAILED.length = 0;
  try {
    const target = targetDateStr();
    const todayStr = todayDateStr();
    const { rows } = await sql`SELECT id, data FROM bookings`;
    let sent = 0; const details = [];
    for (const row of rows) {
      let b = row.data; if (typeof b === 'string') { try { b = JSON.parse(b); } catch(e){ continue; } }
      if (!b || !b.date) continue;
      const bal = Number(b.balance)||0;
      const status = (b.status||'').toLowerCase();
      if (b.date <= target && b.date >= todayStr && bal > 0.005 && status !== 'cancelled' && !b.finalReminderSent) {
        const hasCard = !!(b.squareCardId && b.squareCustomerId);
        const ok = hasCard ? await sendChargeAlert(b) : await sendEmail(b);
        if (!hasCard) { try { await sendClientEmail(b); } catch (e) { /* never blocks */ } }
        if (ok) {
          b.finalReminderSent = new Date().toISOString();
          await sql`UPDATE bookings SET data = ${JSON.stringify(b)}::jsonb WHERE id = ${b.id}`;
          sent++; details.push(b.id);
        }
      }
    }
    // 1-week and day-before countdown emails to the customer
    const wk = daysOut(7), twoOut = daysOut(2), dayBefore = daysOut(1); const countdown = [];
    for (const row of rows) {
      let b = row.data; if (typeof b === 'string') { try { b = JSON.parse(b); } catch(e){ continue; } }
      if (!b || !b.date || String(b.id||'').indexOf('CNK-') !== 0) continue;
      if ((b.status||'').toLowerCase() === 'cancelled') continue;
      let which = null, flag = null;
      if (b.date === wk && !b.weekReminderSent) { which = 'week'; flag = 'weekReminderSent'; }
      else if (b.date === twoOut && !b.twoDayReminderSent) { which = 'two'; flag = 'twoDayReminderSent'; }
      else if (b.date === dayBefore && !b.dayBeforeReminderSent) { which = 'day'; flag = 'dayBeforeReminderSent'; }
      if (!which) continue;
      const ok = await sendCountdownEmail(b, which);
      if (ok) {
        try { await sql`UPDATE bookings SET data = data || ${JSON.stringify({ [flag]: new Date().toISOString() })}::jsonb WHERE id = ${b.id}`; } catch (e) {}
        countdown.push(b.id + ':' + which);
      }
    }
    // Tell the team if any customer email did not go out today.
    if (FAILED.length) {
      const label = { week: '1 week before', two: '2 days before', day: 'day before' };
      const list = FAILED.map(function(f){ return '<li>' + esc(f.b.name || '') + ' &lt;' + esc(f.b.email || '') + '&gt; &middot; ' + esc(label[f.which] || f.which) + ' email &middot; event ' + esc(prettyDate(f.b.date)) + ' (' + esc(f.b.id) + ')<br><span style="color:#888;font-size:12px;">' + esc(f.error) + '</span></li>'; }).join('');
      try {
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: FROM, to: [TO], subject: 'Email FAILED: ' + FAILED.length + ' customer reminder' + (FAILED.length > 1 ? 's' : '') + ' did not send',
            html: '<p>These customer emails did not send today. Please reach out to them directly:</p><ul>' + list + '</ul>' })
        });
      } catch (e) {}
    }
    res.status(200).json({ ok:true, target, sent, details, countdown, failed: FAILED.length });
  } catch (e) {
    res.status(200).json({ ok:false, error: String(e && e.message || e) });
  }
};
