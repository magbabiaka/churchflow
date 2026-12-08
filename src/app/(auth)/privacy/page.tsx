import { LegalShell, legalOrg } from "../legal";
export const dynamic = "force-dynamic";

export const metadata = { title: "Privacy Policy · ChurchFlow" };

export default async function Privacy() {
  const o = await legalOrg();
  return (
    <LegalShell title="Privacy Policy" updated="December 8, 2026">
      <p>ChurchFlow is the volunteer scheduling tool used by the technical ministry of {o.name} (&ldquo;the church&rdquo;, &ldquo;we&rdquo;). This policy explains what we collect and how we use it.</p>

      <h2>What we collect</h2>
      <ul>
        <li>Your name, mobile number and email address, provided by you or by the ministry when you join the team.</li>
        <li>Your serving positions, schedule, availability, time off and replies to scheduling requests.</li>
        <li>Messages you send to teammates inside ChurchFlow.</li>
        <li>Basic sign-in records (when you last signed in).</li>
      </ul>

      <h2>How we use it</h2>
      <p>Only to run the serving schedule: sending assignments and reminders, collecting availability, arranging swaps and cover, and sharing the day&rsquo;s roster with the people serving and church leadership.</p>

      <h2>Text messages</h2>
      <p>We send scheduling text messages only to volunteers who have agreed to receive them. Reply STOP at any time to stop, or HELP for help. See our <a href="/sms-terms">SMS Terms</a>.</p>
      <p><strong>We do not sell, rent or share your mobile number or personal information with third parties or affiliates for marketing or promotional purposes.</strong> Text messaging originator opt-in data and consent will not be shared with any third parties.</p>

      <h2>Who can see your information</h2>
      <p>Teammates can see your name, photo, positions and the dates you serve. Only ministry admins can see your phone number, email and time-off details. We use service providers to operate ChurchFlow (hosting, database, and Twilio for text messages); they process data only on our behalf.</p>

      <h2>Keeping and removing data</h2>
      <p>We keep your information while you serve on the team. Ask a ministry admin{o.contact ? <> or email <a href={`mailto:${o.contact}`}>{o.contact}</a></> : null} to correct or delete it.</p>

      <h2>Contact</h2>
      <p>{o.name}{o.contact ? <> · <a href={`mailto:${o.contact}`}>{o.contact}</a></> : <> · contact your team lead or the church office</>}</p>
    </LegalShell>
  );
}
