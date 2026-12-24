// Development stand-in: prints emails to the server log. In production it never prints
// the message body, so codes can't leak into logs.
export function consoleSender({ isProd }) {
  return {
    name: 'console',
    async send({ to, subject, text }) {
      console.log(isProd ? `[email] (no email provider set) message to ${to} not sent` : `[email] to ${to}: ${subject} | ${text}`);
    },
  };
}
