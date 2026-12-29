// Builds the signed rental agreement as a standalone HTML file (attached to the confirmation email).
// Terms text mirrors the printable agreement in the admin panel.
const CLAUSES=[
      ['1. Parties & Equipment','CNK Booths LLC dba Lucky Booths ("Company") agrees to provide photo booth rental services to the Client named below for the event described herein.'],
      ['2. Rental Period','The rental period and event timing are as specified below. Additional hours are billed at $200/hour.'],
      ['3. Payment','Full payment is due at the time of booking to reserve the event date. Fifty percent (50%) of the total is refundable if the client cancels more than fourteen (14) days before the event; see Cancellation below. Prices include applicable sales tax; card payments include a 3% processing fee.'],
      ['4. Delivery & Travel','Delivery within 50 miles round-trip is included. Beyond that, travel is billed at $1.25 per mile, or a custom agreed amount as noted.'],
      ['5. Setup & Space','Client must provide adequate space, a level surface, and access to a standard power outlet within 15 feet, unless otherwise arranged.'],
      ['6. Cancellation','Full payment is due at the time of booking to reserve the event date. If the client cancels more than 14 days before the event, one-half (50%) of the total payment is refundable and the remaining half is non-refundable. If the client cancels 14 days or fewer before the event, the entire payment is final and non-refundable for any reason. By booking, the client authorizes Lucky Booths to charge the card on file for the full amount at the time of booking under these terms.'],
      ['7. Damage','Client is responsible for any damage to the booth or equipment caused by guests during the event. Damage beyond normal wear and tear is billed at repair or replacement cost. Client authorizes the Company to charge the card kept on file for such amounts, and for any additional time used beyond the booked hours at the additional-hour rate then in effect. The Company will document damage with photographs and will notify Client by email before charging the card.'],
      ['8. Media Release','If agreed, the Company may use photos taken at the event for promotional purposes.'],
      ['9. Liability','The Company\u2019s liability is limited to the total amount paid for the rental. The Company is not liable for circumstances beyond its control.'],
      ['10. Weather (Outdoor)','For outdoor events, Client must provide shelter/shade for the booth. The Company may decline setup in unsafe conditions.'],
      ['11. Force Majeure','Neither party is liable for failure to perform due to events beyond reasonable control.'],
      ['12. Governing Law','This agreement is governed by the laws of the State of Utah, with venue in the courts of Utah County, Utah.']
    ];

function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function money(n){ return '$' + (Number(n)||0).toFixed(2); }
function row(k, v){ if (v === undefined || v === null || v === '') return ''; return '<tr><td style="padding:3px 14px 3px 0;color:#777;">' + esc(k) + '</td><td style="padding:3px 0;">' + esc(v) + '</td></tr>'; }

module.exports = function agreementHtml(b){
  const pw = b.paperwork || {};
  const sig = String(b.signatureImg || pw.signatureImg || '');
  return '<!doctype html><html><head><meta charset="utf-8"><title>Lucky Booths Rental Agreement ' + esc(b.id) + '</title>'
    + '<style>body{font-family:Georgia,serif;max-width:760px;margin:32px auto;padding:0 24px;color:#1a1a1a;line-height:1.5}h1{font-size:22px;color:#A51C24}h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#888;margin:24px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}table{border-collapse:collapse;font-size:14px}.clause{margin:10px 0;font-size:13.5px}.clause b{display:block}.muted{color:#777;font-size:12px}</style></head><body>'
    + '<h1>CNK Booths LLC dba Lucky Booths &mdash; Photo Booth Rental Agreement</h1>'
    + '<div class="muted">Reference ' + esc(b.id) + '</div>'
    + '<h2>Client &amp; Event</h2><table>' + row('Client', b.name) + row('Email', b.email) + row('Phone', b.phone)
    + row('Event date', b.date) + row('Event type', b.eventType) + row('Location', b.location) + row('Guests', b.guests)
    + row('Package', b.packageLabel || b.package) + row('Start / End', (pw.startTime || pw.endTime) ? ((pw.startTime||'—') + ' – ' + (pw.endTime||'—')) : '')
    + row('Media release', pw.mediaRelease ? 'Yes — granted' : (pw.signature ? 'No' : '')) + '</table>'
    + '<h2>Pricing</h2><table>' + row('Base price', money(b.basePrice)) + (Number(b.extraCost)>0 ? row('Extra hours', money(b.extraCost)) : '')
    + row('Sales tax', money(b.tax)) + (Number(b.deliveryFee||b.delivery)>0 ? row('Delivery', money(b.deliveryFee||b.delivery)) : '')
    + (Number(b.ccFee)>0 ? row('Card fee (3%)', money(b.ccFee)) : '')
    + (Number(b.discount)>0 ? row('Discount', '-' + money(b.discount)) : '')
    + (Number(b.promoDiscount)>0 ? row('Promo' + (b.promoCode ? ' ' + b.promoCode : ''), '-' + money(b.promoDiscount)) : '')
    + row('Total', money(b.price)) + row('Paid', money(b.deposit)) + row('Balance due', money(b.balance)) + '</table>'
    + '<h2>Terms &amp; Conditions</h2>' + CLAUSES.map(function(c){ return '<div class="clause"><b>' + esc(c[0]) + '</b>' + esc(c[1]) + '</div>'; }).join('')
    + '<h2>Signature</h2><table>' + row('Signed by', pw.signature || '') + row('Agreed at', pw.agreedAt ? new Date(pw.agreedAt).toLocaleString('en-US', { timeZone:'America/Denver' }) + ' (Mountain)' : '') + '</table>'
    + (sig.indexOf('data:image/') === 0 ? '<p><img alt="Signature" src="' + sig + '" style="max-width:320px;border-bottom:1px solid #333"></p>' : '')
    + '<p class="muted">Electronically agreed via the Lucky Booths booking system.</p></body></html>';
};
module.exports.CLAUSES = CLAUSES;
