import { LegalShell, legalOrg } from "../legal";
export const dynamic = "force-dynamic";

export const metadata = { title: "SMS Terms · ChurchFlow" };

export default async function SmsTerms() {
  const o = await legalOrg();
  return (
    <LegalShell title="SMS Terms" updated="December 8, 2026">
      <h2>Program</h2>
      <p><strong>{o.prefix}</strong> volunteer scheduling texts from {o.name}. Messages include serving assignments and confirmation requests (reply YES or NO), reminders before you serve, the day&rsquo;s serving roster, swap and cover requests, monthly availability requests, and occasional team announcements such as meeting links.</p>

      <h2>How you opt in</h2>
      <p>Volunteers on the church&rsquo;s technical ministry give their mobile number to the ministry when they join the serving team and agree to receive scheduling texts. You can confirm or change your number, or turn texts off, on your ChurchFlow profile at any time.</p>

      <h2>Frequency</h2>
      <p>Message frequency varies with your serving schedule, typically 2&ndash;10 messages per month.</p>

      <h2>Cost</h2>
      <p>Message and data rates may apply. The church does not charge for these messages.</p>

      <h2>Opting out and help</h2>
      <p>Reply <strong>STOP</strong> to any message to stop receiving texts. You&rsquo;ll get one confirmation and no further messages. Reply <strong>START</strong> to resume. Reply <strong>HELP</strong> for help{o.contact ? <>, or email <a href={`mailto:${o.contact}`}>{o.contact}</a></> : null}.</p>

      <h2>Carriers</h2>
      <p>Carriers are not liable for delayed or undelivered messages.</p>

      <h2>Privacy</h2>
      <p>See our <a href="/privacy">Privacy Policy</a>. We do not share your mobile number or opt-in consent with third parties for marketing.</p>
    </LegalShell>
  );
}
