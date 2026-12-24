// Brevo (formerly Sendinblue) transactional email over HTTPS. Free plan: 300 emails/day.
export function brevoSender({ apiKey, from, fetch }) {
  return {
    name: 'brevo',
    async send({ to, subject, text, html }) {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { email: from, name: 'MedFinder Ghana' }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
      });
      if (!res.ok) throw new Error(`Email not sent: Brevo answered ${res.status} ${(await res.text()).slice(0, 200)}`);
    },
  };
}
