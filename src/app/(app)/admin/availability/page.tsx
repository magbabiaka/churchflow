import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { blockoutCovers } from "@/lib/engine";
import { dueLabel, missedNoticeText, monthKey, monthName, nextMonthKey, servingPeople } from "@/lib/availability";
import { fmtDateOnly, fmtShort } from "@/lib/tz";
import { Avatar, Flash } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { availabilitySendAction } from "@/app/actions/admin";

export default async function Availability({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const org = u.organization;
  const tz = org.timezone;
  const thisMonth = monthKey(new Date(), tz);
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : nextMonthKey(thisMonth);
  const months = [thisMonth, nextMonthKey(thisMonth), nextMonthKey(nextMonthKey(thisMonth))];
  const people = await servingPeople(org.id);
  const [campaign, subs, blocks] = await Promise.all([
    db.availabilityCampaign.findUnique({ where: { organizationId_month: { organizationId: org.id, month } } }),
    db.availabilitySubmission.findMany({ where: { month, personId: { in: people.map((p) => p.id) } } }),
    db.blockout.findMany({ where: { personId: { in: people.map((p) => p.id) } } }),
  ]);
  const [y, m] = month.split("-").map(Number);
  const days = Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const rows = people.map((p) => {
    const sub = subs.find((s) => s.personId === p.id);
    const off = days.filter((d) => blocks.some((b) => b.personId === p.id && blockoutCovers(b, d)));
    return { p, sub, off };
  });
  const submitted = rows.filter((r) => r.sub?.submitted).length;
  const sample = missedNoticeText(org, { firstName: "Teejay" }, month);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{monthName(month)} availability</h1>
          <p className="muted" style={{ margin: 0 }}>{submitted} of {people.length} submitted · due {dueLabel(org, month)} · {campaign?.requestSentAt ? `asked ${fmtShort(campaign.requestSentAt, tz)}` : `asks automatically on the ${org.availabilityOpenDay}th`}{campaign?.reminderSentAt ? ` · reminded ${fmtShort(campaign.reminderSentAt, tz)}` : ""}</p>
        </div>
        <div className="row">
          {months.map((k) => <Link key={k} className={`btn sm ${k === month ? "" : "secondary"}`} href={`/admin/availability?month=${k}`}>{monthName(k)}</Link>)}
        </div>
      </div>
      <Flash sp={sp} />
      <section className="card tint">
        <div className="spread">
          <div><strong>{campaign?.requestSentAt ? "Request sent." : "Not asked yet."}</strong> <span className="muted">Anyone who hasn&apos;t submitted when a {monthName(month)} service is published gets a courteous note asking them to arrange cover if needed.</span></div>
          <div className="row">
            <form action={availabilitySendAction}><input type="hidden" name="month" value={month} /><input type="hidden" name="kind" value="request" />
              <ConfirmBtn kind="secondary sm" message={`Text everyone who hasn't submitted ${monthName(month)} availability?`}>{campaign?.requestSentAt ? "Ask again" : "Ask now"}</ConfirmBtn></form>
            {campaign?.requestSentAt && <form action={availabilitySendAction}><input type="hidden" name="month" value={month} /><input type="hidden" name="kind" value="reminder" />
              <ConfirmBtn kind="sm" message="Send the reminder to everyone who hasn't submitted?">Send reminder</ConfirmBtn></form>}
          </div>
        </div>
        <details style={{ marginTop: 10 }}><summary>Preview the note for people who don&apos;t submit</summary><pre className="sms" style={{ marginTop: 8 }}>{sample.sms}</pre></details>
      </section>
      <section className="card">
        <ul className="list">
          {rows.map(({ p, sub, off }) => (
            <li key={p.id}>
              <Avatar p={p} />
              <div className="grow">
                <Link href={`/admin/people/${p.id}`}><strong>{p.firstName} {p.lastName}</strong></Link>
                <div className="hint">{off.length ? `Unavailable: ${off.map((d) => fmtDateOnly(d).replace(/, \d{4}$/, "")).join(", ")}` : sub?.submitted ? "Available all month" : "No dates blocked"}{sub?.note ? ` · “${sub.note}”` : ""}</div>
              </div>
              {sub?.submitted ? <span className="badge ok">Submitted {fmtShort(sub.submittedAt, tz)}</span>
                : sub?.missedNoticeAt ? <span className="badge red">Missed · notified {fmtShort(sub.missedNoticeAt, tz)}</span>
                : <span className="badge warn">Waiting</span>}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
