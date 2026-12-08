import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { fmtService, fmtShort } from "@/lib/tz";
import { Avatar, Flash } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";
import { sendChatAction } from "@/app/actions/chat";
import { respondSwapAction, cancelSwapAction } from "@/app/actions/volunteer";

const STATUS: Record<string, [string, string]> = {
  PENDING: ["Waiting for an answer", "warn"], ACCEPTED: ["Accepted", "ok"], DECLINED: ["Declined", "grey"], EXPIRED: ["Expired", "grey"], CANCELLED: ["Cancelled", "grey"],
};

export default async function Thread({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireUser(`/messages/${id}`);
  const tz = u.organization.timezone;
  const me = await db.conversationMember.findFirst({ where: { conversationId: id, personId: u.id } });
  if (!me) notFound();
  const conv = await db.conversation.findUniqueOrThrow({
    where: { id },
    include: { members: { include: { person: true } }, messages: { orderBy: { createdAt: "asc" }, take: 200, include: { sender: true } } },
  });
  const other = conv.members.find((m) => m.personId !== u.id)?.person;
  const swapIds = conv.messages.map((m) => m.swapRequestId).filter((x): x is string => !!x);
  const swaps = await db.swapRequest.findMany({
    where: { id: { in: swapIds } },
    include: { fromAssignment: { include: { position: true, service: true } }, toAssignment: { include: { position: true, service: true } } },
  });
  await db.conversationMember.update({ where: { id: me.id }, data: { lastReadAt: new Date() } });
  const ret = `/messages/${id}`;

  return (
    <main className="narrow">
      <AutoRefresh seconds={8} scrollId="end" />
      <div className="row" style={{ marginBottom: 14, flexWrap: "nowrap" }}>
        <Link href="/messages" className="btn ghost sm" aria-label="Back to messages">←</Link>
        {other && <><Avatar p={other} /><div style={{ flex: 1, minWidth: 0 }}><h2 style={{ margin: 0 }}>{other.firstName} {other.lastName}</h2>
          <Link href={`/team/${other.id}`} className="hint" style={{ fontWeight: 600 }}>Ask to cover or trade</Link></div></>}
      </div>
      <Flash sp={sp} />
      <section className="card" style={{ minHeight: 280 }}>
        {conv.messages.length === 0 && <p className="muted" style={{ textAlign: "center" }}>Say hello — or ask {other?.firstName} about swapping a date.</p>}
        <div className="stack">
          {conv.messages.map((m) => {
            const mine = m.senderId === u.id;
            const swap = m.swapRequestId ? swaps.find((s) => s.id === m.swapRequestId) : null;
            if (m.system && !swap) {
              return <div key={m.id} className="hint" style={{ textAlign: "center", fontWeight: 560, color: m.body.startsWith("✓") ? "var(--ok)" : undefined }}>{m.body} · {fmtShort(m.createdAt, tz)}</div>;
            }
            if (swap) {
              const [label, cls] = STATUS[swap.status] ?? [swap.status, "grey"];
              const forMe = swap.targetPersonId === u.id;
              return (
                <div key={m.id} style={{ display: "flex", justifyContent: mine ? "flex-end" : "flex-start" }}>
                  <div className="card tint" style={{ maxWidth: "88%", margin: 0, padding: 14 }}>
                    <div className="spread"><strong>{swap.type === "COVER" ? "Cover request" : "Trade request"}</strong><span className={`badge ${cls}`}>{label}</span></div>
                    <p style={{ margin: "6px 0" }}>{m.body}</p>
                    <div className="hint">{swap.fromAssignment.position.name} · {fmtService(swap.fromAssignment.service.startsAt, tz)}{swap.toAssignment ? ` ⇄ ${swap.toAssignment.position.name} · ${fmtService(swap.toAssignment.service.startsAt, tz)}` : ""}</div>
                    {swap.status === "PENDING" && forMe && (
                      <form action={respondSwapAction} className="row" style={{ marginTop: 10 }}>
                        <input type="hidden" name="swapId" value={swap.id} /><input type="hidden" name="return" value={ret} />
                        <button className="btn sm" name="answer" value="yes">{swap.type === "COVER" ? "Yes, I'll cover" : "Yes, trade"}</button>
                        <button className="btn secondary sm" name="answer" value="no">No</button>
                      </form>
                    )}
                    {swap.status === "PENDING" && !forMe && swap.type === "TRADE" && (
                      <form action={cancelSwapAction} style={{ marginTop: 8 }}><input type="hidden" name="swapId" value={swap.id} /><input type="hidden" name="return" value={ret} /><button className="btn ghost sm">Cancel request</button></form>
                    )}
                    {swap.status === "PENDING" && <div className="hint" style={{ marginTop: 6 }}>Answer by {fmtShort(swap.expiresAt, tz)}</div>}
                  </div>
                </div>
              );
            }
            return (
              <div key={m.id} style={{ display: "flex", justifyContent: mine ? "flex-end" : "flex-start" }}>
                <div style={{ maxWidth: "80%" }}>
                  <div style={{
                    background: mine ? "var(--primary)" : "var(--tint)", color: mine ? "#fff" : "var(--ink)",
                    border: mine ? "none" : "1px solid var(--sky-line)", padding: "9px 13px", whiteSpace: "pre-wrap", overflowWrap: "anywhere",
                    borderRadius: mine ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
                  }}>{m.body}</div>
                  <div className="hint" style={{ textAlign: mine ? "right" : "left", marginTop: 2 }}>{fmtShort(m.createdAt, tz)}</div>
                </div>
              </div>
            );
          })}
        </div>
        <div id="end" />
      </section>
      <form action={sendChatAction} className="card" style={{ position: "sticky", bottom: 84, display: "flex", gap: 8, alignItems: "flex-end", padding: 10 }}>
        <input type="hidden" name="conversationId" value={id} />
        <textarea name="body" required placeholder={`Message ${other?.firstName ?? ""}…`} style={{ minHeight: 44, height: 44 }} maxLength={2000} />
        <button className="btn">Send</button>
      </form>
      <p className="hint" style={{ textAlign: "center" }}>Only you and {other?.firstName} can see this conversation.</p>
    </main>
  );
}
