import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { smsLive } from "@/lib/messaging";
import { fmtShort } from "@/lib/tz";
import { formatPhone } from "@/lib/util";
import { Empty, Flash } from "@/components/ui";
import { sampleLineupAction, testerReplyAction } from "@/app/actions/testing";

// Until real SMS is live, this shows the texts the app "sent" to you, and lets you reply as if from your phone.
export default async function MyTexts({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser("/test/texts");
  const tz = u.organization.timezone;
  const msgs = await db.message.findMany({ where: { personId: u.id, channel: "SMS" }, orderBy: { createdAt: "desc" }, take: 40 });
  const live = smsLive();
  return (
    <main className="narrow">
      <p><Link href="/test">← Checklist</Link></p>
      <div className="page-head"><div><h1>My texts</h1><p className="muted" style={{ margin: 0 }}>{live ? "Texting is live — these went to your phone." : `Texting isn't switched on yet, so this is what would have gone to ${formatPhone(u.phone)}.`}</p></div></div>
      <Flash sp={sp} />
      {live && <div className="card tint"><strong>Texting is live.</strong> Reply from your phone&apos;s Messages app to the TKCA number. The answer comes back as a text and also shows up below.</div>}
      <form action={sampleLineupAction} style={{ marginBottom: 12 }}><button className="btn secondary">Send me a sample lineup</button> <span className="hint">The real one goes out at {u.organization.lineupEveningHour > 12 ? u.organization.lineupEveningHour - 12 : u.organization.lineupEveningHour} PM the evening before you serve.</span></form>
      {!live && (
        <form action={testerReplyAction} className="card tint" style={{ position: "sticky", top: 70, zIndex: 5 }}>
          <label>Reply like you would by text</label>
          <div className="hint" style={{ marginBottom: 6 }}>ChurchFlow&apos;s answer appears in green above and at the top of the list.</div>
          <div className="row" style={{ flexWrap: "nowrap" }}>
            <input name="body" placeholder="YES, NO, or YES 1234" required autoComplete="off" />
            <button className="btn">Send</button>
          </div>
        </form>
      )}
      <section className="card">
        {msgs.length === 0 ? <Empty>No texts yet.</Empty> : (
          <div className="stack">
            {msgs.map((m) => (
              <div key={m.id} style={{ display: "flex", justifyContent: m.direction === "IN" ? "flex-end" : "flex-start" }}>
                <div style={{ maxWidth: "85%" }}>
                  <pre className="sms" style={m.direction === "IN" ? { background: "var(--primary)", color: "#fff", borderColor: "var(--primary)" } : undefined}>{m.body}</pre>
                  <div className="hint" style={{ textAlign: m.direction === "IN" ? "right" : "left" }}>{fmtShort(m.createdAt, tz)}{m.status === "DEFERRED" ? " · held for quiet hours" : ""}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
