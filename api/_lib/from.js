// Sender for all emails: keep whatever address RESEND_FROM uses (it must stay a verified
// Resend domain) but always show "Lucky Booths" as the name.
module.exports = function from() {
  const raw = String(process.env.RESEND_FROM || '').trim();
  const m = raw.match(/<([^>]+)>/);
  const addr = m ? m[1].trim() : (/@/.test(raw) ? raw : 'onboarding@resend.dev');
  return 'Lucky Booths <' + addr + '>';
};
