// Sends a booking CONFIRMATION email to the customer via Resend.
// Requires env var RESEND_API_KEY. To send to outside (customer) addresses,
// the cnkbooths.com domain must be verified in Resend; otherwise Resend only
// allows sending to the account owner's address.
// POST { booking: {...} } -> emails the customer at booking.email

const RESEND_KEY = process.env.RESEND_API_KEY;
const { sql } = require('@vercel/postgres');
const auth = require('./_lib/auth');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Look a record up in the database (retrying briefly, since the page saves it a moment before asking for the email).
async function findRecord(kind, id) {
  for (let i = 0; i < 6; i++) {
    const q = kind === 'partner' ? await sql`SELECT data FROM partnerships WHERE id = ${id}` : await sql`SELECT data FROM bookings WHERE id = ${id}`;
    if (q.rows.length) { let d = q.rows[0].data; if (typeof d === 'string') d = JSON.parse(d); return d; }
    await sleep(700);
  }
  return null;
}
const FROM = require('./_lib/from')();
const { prettyDate, timeRange } = require('./_lib/fmt');
const REPLY_TO = 'photos@luckybooths.com';

function money(n){ n = Number(n)||0; return '$' + n.toFixed(2); }
function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  if (!RESEND_KEY) { res.status(200).json({ ok: false, error: 'Email not configured' }); return; }
  try {
    let b = (req.body && req.body.booking) || {};
    const type = (req.body && req.body.type) || 'confirm';
    const admin = auth.isAdmin(req);
    // Public callers can only trigger the one email for a record that really exists, sent to the
    // address stored on that record, using the stored details. Nothing they send is trusted.
    if (!admin) {
      if (type === 'partnership') {
        const sent = (req.body && req.body.partnership) || {};
        const rec = sent.id ? await findRecord('partner', String(sent.id)) : null;
        if (!rec) { res.status(400).json({ ok: false, error: 'not_found' }); return; }
        if (rec.confirmEmailSent) { res.status(200).json({ ok: true, skipped: 'already_sent' }); return; }
        req.body.partnership = rec;
        try { await sql`UPDATE partnerships SET data = data || ${JSON.stringify({ confirmEmailSent: Date.now() })}::jsonb WHERE id = ${rec.id}`; } catch (e) {}
      } else if (type === 'confirm') {
        const id = String(b.id || '');
        const rec = id.indexOf('CNK-') === 0 ? await findRecord('booking', id) : null;
        if (!rec) { res.status(400).json({ ok: false, error: 'not_found' }); return; }
        if (rec.confirmEmailSent) { res.status(200).json({ ok: true, skipped: 'already_sent' }); return; }
        b = rec;
        req.__markConfirmId = id;
      } else {
        if (!auth.requireAdmin(req, res)) return;
      }
    }
    // Admin resend by booking id: start from the stored record so nothing (email, signature) is missing.
    if (admin && type === 'confirm' && b && b.id && String(b.id).indexOf('CNK-') === 0) {
      const rec = await findRecord('booking', String(b.id));
      if (rec) { b = Object.assign({}, rec, b); req.__markConfirmId = String(b.id); }
    }

    // ----- PARTNERSHIP agreement signed: email BOTH the partner and CNK -----
    if (type === 'partnership') {
      const p = (req.body && req.body.partnership) || {};
      const partnerEmail = (p.email || '').trim();
      const intro = '<div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;">'
        + '<p style="color:#444;font-size:14px;">A CNK Booths LLC dba Lucky Booths Venue Partnership Agreement was reviewed and signed electronically by <strong>' + esc(p.signerName || '') + '</strong>'
        + (p.venueName ? (' on behalf of <strong>' + esc(p.venueName) + '</strong>') : '') + '.'
        + (p.agreedAt ? (' Signed at ' + esc(new Date(p.agreedAt).toLocaleString()) + '.') : '')
        + ' The complete signed agreement is reproduced below for both parties\u2019 records.</p>'
        + '<hr style="border:none;border-top:1px solid #ddd;margin:18px 0;">';
      const body = (p.agreementHtml && String(p.agreementHtml).length > 50)
        ? p.agreementHtml
        : ('<p style="color:#444;">Venue: ' + esc(p.venueName||'') + ' &middot; Signer: ' + esc(p.signerName||'') + ' &middot; Email: ' + esc(p.email||'') + ' &middot; Phone: ' + esc(p.phone||'') + ' &middot; Date: ' + esc(p.signDate||'') + '</p>');
      const footer = '<hr style="border:none;border-top:1px solid #ddd;margin:18px 0;">'
        + '<p style="font-size:12px;color:#888;">This copy was generated automatically when the agreement was signed at cnkbooths.com. Questions? Contact photos@luckybooths.com.</p>'
        + '<p style="margin-top:8px;font-size:12px;color:#aaa;">CNK Booths LLC dba Lucky Booths \u2014 Photo Booth Partnerships, Utah</p></div>';
      const html = intro + body + footer;
      const recipients = ['photos@luckybooths.com'];
      if (partnerEmail && partnerEmail.indexOf('@') !== -1) recipients.push(partnerEmail);
      const pr = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM, to: recipients, reply_to: REPLY_TO, subject: 'Signed Venue Partnership Agreement \u2014 ' + (p.venueName || 'Lucky Booths'), html: html })
      });
      const pout = await pr.json();
      if (!pr.ok) { res.status(200).json({ ok: false, error: (pout && pout.message) || ('HTTP ' + pr.status) }); return; }
      res.status(200).json({ ok: true, id: pout.id, type: 'partnership' });
      return;
    }

    const to = (b.email || '').trim();
    if (!to || to.indexOf('@') === -1) { res.status(200).json({ ok: false, error: 'No customer email' }); return; }

    // ----- CANCELLATION email -----
    if (type === 'cancel') {
      const crows = [
        ['Reference', b.id], ['Event date', prettyDate(b.date)], ['Package', b.packageLabel || b.package], ['Location', b.location]
      ].filter(function(l){ return l[1] !== undefined && l[1] !== null && l[1] !== ''; })
        .map(function(l){ return '<tr><td style="padding:4px 12px 4px 0;color:#888;">' + esc(l[0]) + '</td><td style="padding:4px 0;color:#111;font-weight:600;">' + esc(l[1]) + '</td></tr>'; }).join('');
      const chtml = '<div style="font-family:Arial,sans-serif;max-width:560px;">'
        + '<h2 style="color:#A51C24;">Your Lucky Booths reservation has been cancelled</h2>'
        + '<p style="color:#444;">Hi ' + esc((b.name||'there').split(' ')[0]) + ', this confirms your Lucky Booths photo booth reservation has been cancelled. Here are the details:</p>'
        + '<table style="border-collapse:collapse;font-size:14px;">' + crows + '</table>'
        + '<p style="margin-top:16px;font-size:13px;color:#555;">If any deposit you paid is eligible for a refund, it will be returned to your original payment method. If this was a mistake or you\'d like to rebook a different date, just reply to this email or contact us at photos@luckybooths.com.</p>'
        + '<p style="margin-top:16px;font-size:13px;color:#555;">We\'d still love to be part of your next event!</p>'
        + '<p style="margin-top:20px;font-size:12px;color:#aaa;">Lucky Booths — Photo Booth Rentals, Utah</p></div>';
      const cr = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject: 'Your Lucky Booths reservation has been cancelled', html: chtml })
      });
      const cout = await cr.json();
      if (!cr.ok) { res.status(200).json({ ok: false, error: (cout && cout.message) || ('HTTP ' + cr.status) }); return; }
      res.status(200).json({ ok: true, id: cout.id, type: 'cancel' });
      return;
    }

    // ----- CONFIRMATION email (default): booking details + receipt + signed agreement attached -----
    const tr = function(l){ return '<tr><td style="padding:4px 14px 4px 0;color:#888;">' + esc(l[0]) + '</td><td style="padding:4px 0;color:#111;font-weight:600;text-align:right;">' + esc(l[1]) + '</td></tr>'; };
    const keep = function(l){ return l && l[1] !== undefined && l[1] !== null && l[1] !== ''; };
    const details = [
      ['Reference', b.id], ['Event date', prettyDate(b.date)], ['Event time', timeRange(b)], ['Event type', b.eventType], ['Venue / location', b.location],
      ['Guests', b.guests], ['Package', b.packageLabel || b.package]
    ].filter(keep).map(tr).join('');
    const paidWith = b.cardLast4 ? ((b.cardBrand || 'Card') + ' ending ' + b.cardLast4) : '';
    const receipt = [
      ['Base price', money(b.basePrice)],
      (Number(b.extraCost) > 0 ? ['Extra hours', money(b.extraCost)] : null),
      ['Sales tax (7.45%)', money(b.tax)],
      (Number(b.deliveryFee || b.delivery) > 0 ? ['Delivery', money(b.deliveryFee || b.delivery)] : null),
      (Number(b.ccFee) > 0 ? ['Card fee (3%)', money(b.ccFee)] : null),
      (Number(b.discount) > 0 ? ['Discount', '-' + money(b.discount)] : null),
      (Number(b.promoDiscount) > 0 ? ['Promo' + (b.promoCode ? ' ' + b.promoCode : ''), '-' + money(b.promoDiscount)] : null),
      ['Total', money(b.price)], ['Amount paid', money(b.deposit)],
      (paidWith ? ['Paid with', paidWith] : null),
      ['Balance due', money(b.balance)]
    ].filter(keep).map(tr).join('');
    const signed = !!(b.paperwork && (b.paperwork.signature || b.paperwork.agreedAt));
    const html = '<div style="font-family:Arial,sans-serif;max-width:560px;">'
      + '<h2 style="color:#A51C24;">Your Lucky Booths Booking is Confirmed</h2>'
      + '<p style="color:#444;">Hi ' + esc((b.name||'there').split(' ')[0]) + ', thank you for booking with Lucky Booths! We are so excited to be part of your event.</p>'
      + '<h3 style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#888;margin:18px 0 6px;">Event details</h3>'
      + '<table style="border-collapse:collapse;font-size:14px;width:100%;">' + details + '</table>'
      + '<h3 style="font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#888;margin:18px 0 6px;">Receipt</h3>'
      + '<table style="border-collapse:collapse;font-size:14px;width:100%;">' + receipt + '</table>'
      + (signed ? '<p style="margin-top:16px;font-size:13px;color:#555;">Your signed rental agreement is attached to this email for your records.</p>' : '')
      + (Number(b.balance)>0.005 ? ('<p style="margin-top:12px;font-size:13px;color:#555;">Your remaining balance of ' + money(b.balance) + ' will be collected before your event.</p>') : '')
      + '<p style="margin-top:16px;font-size:13px;color:#555;">Questions or changes? Reply to this email or call us at 385-203-9665.</p>'
      + '<p style="margin-top:20px;font-size:12px;color:#aaa;">Lucky Booths — Photo Booth Rentals, Utah</p></div>';
    const subject = 'Your Lucky Booths booking is confirmed (' + (b.id||'') + ')';
    const payload = { from: FROM, to: [to], reply_to: REPLY_TO, subject: subject, html: html };
    if (signed) {
      try {
        const pdf = await require('./_lib/agreement-pdf')(b);
        payload.attachments = [{ filename: 'Lucky-Booths-Rental-Agreement-' + (b.id||'') + '.pdf', content: pdf.toString('base64') }];
      } catch (e) { console.error('agreement attachment failed', b.id, e && e.message); }
    }
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const out = await r.json();
    if (!r.ok) {
      console.error('confirmation email failed', b.id, r.status, JSON.stringify(out));
      // Let the team know a customer did not get their confirmation.
      try {
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + RESEND_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: FROM, to: [REPLY_TO], subject: 'Email FAILED: confirmation for ' + (b.name || b.id || ''),
            html: '<p>The booking confirmation email to <strong>' + esc(to) + '</strong> did not send.</p><p>Booking ' + esc(b.id) + ' (' + esc(prettyDate(b.date)) + ')<br>Error: ' + esc((out && out.message) || ('HTTP ' + r.status)) + '</p><p>Please reach out to the customer directly.</p>' })
        });
      } catch (e2) {}
      res.status(200).json({ ok: false, error: (out && out.message) || ('HTTP ' + r.status) }); return;
    }
    if (req.__markConfirmId) { try { await sql`UPDATE bookings SET data = data || ${JSON.stringify({ confirmEmailSent: Date.now() })}::jsonb WHERE id = ${req.__markConfirmId}`; } catch (e) {} }
    res.status(200).json({ ok: true, id: out.id });
  } catch (e) {
    res.status(200).json({ ok: false, error: String(e && e.message || e) });
  }
};
