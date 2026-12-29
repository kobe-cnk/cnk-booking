// Builds the signed rental agreement as a PDF (attached to the confirmation email).
// Terms text comes from agreement-doc.js so the PDF and the printable version match.
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { CLAUSES } = require('./agreement-doc');
const { prettyDate, timeRange } = require('./fmt');

const RED = rgb(0.647, 0.11, 0.141);
const GREY = rgb(0.45, 0.45, 0.45);
const BLACK = rgb(0.1, 0.1, 0.1);

function money(n) { return '$' + (Number(n) || 0).toFixed(2); }
// Standard PDF fonts only cover WinAnsi; swap anything else for a safe stand-in.
function clean(s) {
  return String(s == null ? '' : s)
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

module.exports = async function agreementPdf(b) {
  const pw = b.paperwork || {};
  const doc = await PDFDocument.create();
  doc.setTitle('Lucky Booths Rental Agreement ' + (b.id || ''));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 54, CW = W - M * 2;
  let page = doc.addPage([W, H]);
  let y = H - M;

  function need(h) { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } }
  function wrap(text, f, size, width) {
    const out = [];
    clean(text).split('\n').forEach(function (para) {
      let line = '';
      para.split(' ').forEach(function (w) {
        const t = line ? line + ' ' + w : w;
        if (f.widthOfTextAtSize(t, size) > width && line) { out.push(line); line = w; } else { line = t; }
      });
      out.push(line);
    });
    return out;
  }
  function text(t, opts) {
    const o = Object.assign({ f: font, size: 10, color: BLACK, gap: 3, x: M, width: CW }, opts || {});
    wrap(t, o.f, o.size, o.width).forEach(function (ln) {
      need(o.size + o.gap);
      page.drawText(ln, { x: o.x, y: y - o.size, size: o.size, font: o.f, color: o.color });
      y -= o.size + o.gap;
    });
  }
  function heading(t) {
    y -= 10; need(24);
    page.drawText(clean(t).toUpperCase(), { x: M, y: y - 9, size: 9, font: bold, color: GREY });
    y -= 13;
    page.drawLine({ start: { x: M, y: y }, end: { x: W - M, y: y }, thickness: 0.5, color: rgb(0.85, 0.85, 0.85) });
    y -= 8;
  }
  function row(k, v) {
    if (v === undefined || v === null || v === '') return;
    const lines = wrap(v, font, 10, CW - 150);
    need(lines.length * 13);
    page.drawText(clean(k), { x: M, y: y - 10, size: 10, font: font, color: GREY });
    lines.forEach(function (ln, i) { page.drawText(ln, { x: M + 150, y: y - 10 - i * 13, size: 10, font: font, color: BLACK }); });
    y -= lines.length * 13 + 2;
  }

  text('CNK Booths LLC dba Lucky Booths', { f: bold, size: 17, color: RED, gap: 4 });
  text('Photo Booth Rental Agreement', { f: bold, size: 13, gap: 4 });
  text('Reference ' + (b.id || ''), { size: 9, color: GREY });

  heading('Client & Event');
  row('Client', b.name); row('Email', b.email); row('Phone', b.phone);
  row('Event date', prettyDate(b.date)); row('Event time', timeRange(b));
  row('Event type', b.eventType); row('Location', b.location); row('Guests', b.guests);
  row('Package', b.packageLabel || b.package);
  row('Media release', pw.mediaRelease ? 'Yes - granted' : (pw.signature ? 'No' : ''));

  heading('Pricing');
  row('Base price', money(b.basePrice));
  if (Number(b.extraCost) > 0) row('Extra hours', money(b.extraCost));
  row('Sales tax', money(b.tax));
  if (Number(b.deliveryFee || b.delivery) > 0) row('Delivery', money(b.deliveryFee || b.delivery));
  if (Number(b.ccFee) > 0) row('Card fee (3%)', money(b.ccFee));
  if (Number(b.discount) > 0) row('Discount', '-' + money(b.discount));
  if (Number(b.promoDiscount) > 0) row('Promo' + (b.promoCode ? ' ' + b.promoCode : ''), '-' + money(b.promoDiscount));
  row('Total', money(b.price)); row('Paid', money(b.deposit)); row('Balance due', money(b.balance));

  heading('Terms & Conditions');
  CLAUSES.forEach(function (c) { text(c[0], { f: bold, size: 10, gap: 2 }); text(c[1], { size: 9.5, gap: 2.5 }); y -= 4; });

  heading('Signature');
  row('Signed by', pw.signature || '');
  row('Agreed at', pw.agreedAt ? new Date(pw.agreedAt).toLocaleString('en-US', { timeZone: 'America/Denver', dateStyle: 'long', timeStyle: 'short' }) + ' (Mountain)' : '');
  const sig = String(b.signatureImg || pw.signatureImg || '');
  const mm = sig.match(/^data:image\/(png|jpe?g);base64,(.+)$/);
  if (mm) {
    try {
      const bytes = Buffer.from(mm[2], 'base64');
      const img = mm[1] === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const s = img.scaleToFit(220, 80);
      need(s.height + 10);
      page.drawImage(img, { x: M, y: y - s.height, width: s.width, height: s.height });
      y -= s.height + 4;
      page.drawLine({ start: { x: M, y: y }, end: { x: M + 240, y: y }, thickness: 0.7, color: BLACK });
      y -= 6;
    } catch (e) { /* signature image unreadable: typed name above still stands */ }
  }
  y -= 6;
  text('Electronically agreed via the Lucky Booths booking system.', { size: 8.5, color: GREY });

  return Buffer.from(await doc.save());
};
