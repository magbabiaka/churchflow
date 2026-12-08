import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { previewBroadcast, scopeFor } from "@/lib/broadcast";
import { fmtService } from "@/lib/tz";
import { Flash } from "@/components/ui";
import { cancelBroadcastAction, sendBroadcastAction } from "@/app/actions/admin";

export default async function BroadcastPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const b = await db.broadcast.findFirst({ where: { id, organizationId: u.organizationId }, include: { organization: true } });
  if (!b) notFound();
  const pv = await previewBroadcast(b, await scopeFor(b.authorId));
  const delivery = b.status === "SENT" ? await db.message.groupBy({ by: ["status"], where: { broadcastId: b.id }, _count: true }) : [];
  return (
    <>
      <p><Link href="/admin/messages">← Messages</Link></p>
      <div className="page-head"><h1>{b.status === "DRAFT" ? "Review & send" : b.meetingTitle || "Message"}</h1></div>
      <Flash sp={sp} />
      <div className="grid two">
        <section className="card">
          <h2>What they&apos;ll get</h2>
          <pre className="sms">{pv.text.replace("{first_name}", pv.people[0]?.firstName ?? "Name")}{b.channel !== "EMAIL" ? "\nReply STOP to opt out." : ""}</pre>
          <p className="hint" style={{ marginTop: 8 }}>{pv.segments} SMS segment{pv.segments > 1 ? "s" : ""} per text · channel: {b.channel.toLowerCase()}{b.scheduledAt ? ` · scheduled ${fmtService(b.scheduledAt, tz)}` : ""}{b.reminderMins ? ` · reminder ${b.reminderMins >= 60 ? b.reminderMins / 60 + "h" : b.reminderMins + "m"} before` : ""}</p>
        </section>
        <section className="card">
          <h2>{pv.people.length} recipient{pv.people.length === 1 ? "" : "s"}</h2>
          <ul style={{ margin: "0 0 10px", paddingLeft: 18 }}>
            <li>{pv.smsCount} by text (≈ ${pv.estCost.toFixed(2)} before carrier fees)</li>
            {pv.emailFallback > 0 && <li>{pv.emailFallback} by email (no phone or opted out of texts)</li>}
            {pv.unreachable > 0 && <li style={{ color: "var(--accent)" }}>{pv.unreachable} can&apos;t be reached (no phone or email)</li>}
          </ul>
          <details><summary>See names</summary><p style={{ marginTop: 8 }}>{pv.people.map((p) => `${p.firstName} ${p.lastName}`).join(", ") || "Nobody matches that audience."}</p></details>
          {b.status === "DRAFT" && (
            <div className="row" style={{ marginTop: 14 }}>
              <form action={sendBroadcastAction}><input type="hidden" name="id" value={b.id} /><button className="btn" disabled={!pv.people.length}>{b.scheduledAt && b.scheduledAt > new Date() ? "Schedule it" : `Send to ${pv.people.length}`}</button></form>
              <form action={cancelBroadcastAction}><input type="hidden" name="id" value={b.id} /><button className="btn ghost">Discard</button></form>
            </div>
          )}
          {b.status === "SCHEDULED" && <form action={cancelBroadcastAction} style={{ marginTop: 12 }}><input type="hidden" name="id" value={b.id} /><button className="btn danger sm">Cancel scheduled message</button></form>}
          {b.status === "SENT" && <p className="hint" style={{ marginTop: 10 }}>Delivery: {delivery.map((d) => `${d._count} ${d.status.toLowerCase()}`).join(" · ")}</p>}
        </section>
      </div>
    </>
  );
}
