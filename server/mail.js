import nodemailer from 'nodemailer';

// Any SMTP service works (SMTP2GO, Mailgun, SES, Gmail app password, your own server...).
// Configure it in .env, see .env.example.
export const mailEnabled = () => Boolean(process.env.SMTP_HOST && process.env.MAIL_FROM);

let transport;
export const resetTransport = () => { transport = undefined; }; // settings changed on the Admin page
function getTransport() {
  if (transport) return transport;
  const port = Number(process.env.SMTP_PORT) || 587;
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // true = implicit TLS (port 465). Otherwise STARTTLS is required on 587 / 2525 / 25.
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    requireTLS: process.env.SMTP_SECURE !== 'true' && process.env.SMTP_REQUIRE_TLS !== 'false',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
  });
  return transport;
}

export async function sendMail({ to, subject, text, html }) {
  if (!mailEnabled()) throw new Error('Email is not configured');
  await getTransport().sendMail({ from: process.env.MAIL_FROM, to, subject, text, html });
}

export const appUrl = () => (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
