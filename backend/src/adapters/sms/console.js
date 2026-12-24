// Development stand-in for SMS. Not "available" in production: nothing is really sent.
export function consoleSms({ isProd }) {
  return {
    name: 'console',
    available: !isProd,
    async send({ to, text }) {
      console.log(isProd ? `[sms] (no SMS provider set) message to ${to} not sent` : `[sms] to ${to}: ${text}`);
    },
  };
}
