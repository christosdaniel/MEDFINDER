// Plain SMTP (for example Gmail with an app password). Some hosts block SMTP ports.
import nodemailer from 'nodemailer';

export function smtpSender({ host, port, user, pass, from }) {
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, auth: user ? { user, pass } : undefined });
  return {
    name: 'smtp',
    async send({ to, subject, text, html }) {
      try { await transport.sendMail({ from: `MedFinder Ghana <${from}>`, to, subject, text, html }); }
      catch (e) { throw new Error(`Email not sent: ${e.message}`); }
    },
  };
}
