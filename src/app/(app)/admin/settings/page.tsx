import { requireOrgAdmin } from "@/lib/auth";
import { emailLive, smsLive } from "@/lib/messaging";
import { Flash } from "@/components/ui";
import { saveSettingsAction } from "@/app/actions/admin";

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireOrgAdmin();
  const o = u.organization;
  const hours = Array.from({ length: 24 }, (_, h) => [h, h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`] as const);
  const H = ({ name, value }: { name: string; value: number }) => <select name={name} defaultValue={value}>{hours.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select>;
  return (
    <>
      <div className="page-head"><h1>Settings</h1></div>
      <Flash sp={sp} />
      <form action={saveSettingsAction} className="grid two">
        <section className="card">
          <h2>Church &amp; brand</h2>
          <div className="field"><label>Church name</label><input name="name" defaultValue={o.name} /></div>
          <div className="field"><label>Text prefix</label><input name="smsPrefix" defaultValue={o.smsPrefix} /><div className="hint">Every text starts with this so carriers and people know who&apos;s texting.</div></div>
          <div className="fields">
            <div className="field"><label>Primary (blue)</label><input name="primaryColor" type="color" defaultValue={o.primaryColor} /></div>
            <div className="field"><label>Tint</label><input name="tintColor" type="color" defaultValue={o.tintColor} /></div>
            <div className="field"><label>Alert (red)</label><input name="accentColor" type="color" defaultValue={o.accentColor} /></div>
          </div>
          <div className="field"><label>Logo URL</label><input name="logoUrl" defaultValue={o.logoUrl} /></div>
          <div className="field"><label>Icon URL</label><input name="iconUrl" defaultValue={o.iconUrl} /></div>
          <div className="row"><img src={o.logoUrl} alt="" style={{ height: 70 }} /><img src={o.iconUrl} alt="" style={{ height: 44, borderRadius: 8 }} /></div>
        </section>
        <section className="card">
          <h2>Lineup texts</h2>
          <div className="fields">
            <div className="field"><label>Evening before</label><H name="lineupEveningHour" value={o.lineupEveningHour} /></div>
            <div className="field"><label>Morning of</label><H name="lineupMorningHour" value={o.lineupMorningHour} /></div>
          </div>
          <div className="field"><label>Reminder text before someone serves</label>
            <select name="reminderHoursBefore" defaultValue={o.reminderHoursBefore}>{[[24, "1 day before"], [48, "2 days before"], [72, "3 days before"]].map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select>
            <div className="hint">Goes to everyone on a published service. People who haven&apos;t confirmed get YES/NO; confirmed people can still reply NO to find a backup.</div>
          </div>
          <label className="check"><input type="checkbox" name="morningReminderIfSame" defaultChecked={o.morningReminderIfSame} /> Morning “see you today” reminder when nothing changed</label>
          <label className="check"><input type="checkbox" name="leadSwapSms" defaultChecked={o.leadSwapSms} /> Text team leads on every swap (otherwise in-app only)</label>
          <h2 style={{ marginTop: 16 }}>Monthly availability</h2>
          <div className="fields">
            <div className="field"><label>Ask for next month on day</label><input name="availabilityOpenDay" type="number" min={1} max={28} defaultValue={o.availabilityOpenDay} /></div>
            <div className="field"><label>Due on day</label><input name="availabilityDueDay" type="number" min={1} max={28} defaultValue={o.availabilityDueDay} /></div>
          </div>
          <p className="hint">e.g. ask on the 10th, due the 20th, reminder 2 days before. People who never respond get a courteous note when their month&apos;s schedule is published.</p>
          <h2 style={{ marginTop: 16 }}>Quiet hours</h2>
          <div className="fields">
            <div className="field"><label>From</label><H name="quietStartHour" value={o.quietStartHour} /></div>
            <div className="field"><label>Until</label><H name="quietEndHour" value={o.quietEndHour} /></div>
          </div>
          <p className="hint">Non-urgent texts wait until quiet hours end. Escalations and late declines always go through.</p>
          <h2 style={{ marginTop: 16 }}>Connections</h2>
          <p>SMS (Twilio): {smsLive() ? <span className="badge ok">Live</span> : <span className="badge warn">Not connected — logging to Outbox</span>}</p>
          <p>Email (Resend): {emailLive() ? <span className="badge ok">Live</span> : <span className="badge warn">Not connected</span>}</p>
          <p className="hint">Set these with environment variables in Vercel (see README).</p>
        </section>
        <div><button className="btn">Save settings</button></div>
      </form>
    </>
  );
}
