import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { availableFor } from "@/lib/engine";
import { fmtLong, fmtService, fmtShort } from "@/lib/tz";
import { Avatar, Empty, Flash } from "@/components/ui";
import { requestCoverAction, respondSwapAction } from "@/app/actions/volunteer";

// Landing page for links in texts: pick a backup, or answer a swap request.
export default async function RefPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<Record<string, string>> }) {
  const { ref } = await params;
  const sp = await searchParams;
  const u = await requireUser(`/r/${ref}`);
  const tz = u.organization.timezone;

  const swap = await db.swapRequest.findFirst({
    where: { refCode: ref, targetPersonId: u.id, organizationId: u.organizationId },
    include: { requester: true, fromAssignment: { include: { position: true, service: true } }, toAssignment: { include: { position: true, service: true } } },
    orderBy: { createdAt: "desc" },
  });
  if (swap) {
    return (
      <main className="narrow">
        <Flash sp={sp} />
        <div className="card">
          <h1>{swap.type === "COVER" ? "Can you cover?" : "Trade request"}</h1>
          {swap.type === "COVER" ? (
            <p><strong>{swap.requester.firstName}</strong> asked if you can take <strong>{swap.fromAssignment.position.name}</strong> on {fmtLong(swap.fromAssignment.service.startsAt, tz)}.</p>
          ) : (
            <p><strong>{swap.requester.firstName}</strong> wants to trade. You&apos;d take <strong>{swap.fromAssignment.position.name}</strong> {fmtService(swap.fromAssignment.service.startsAt, tz)}; they&apos;d take your <strong>{swap.toAssignment?.position.name}</strong> {swap.toAssignment && fmtService(swap.toAssignment.service.startsAt, tz)}.</p>
          )}
          {swap.status === "PENDING" ? (
            <form action={respondSwapAction} className="row">
              <input type="hidden" name="swapId" value={swap.id} />
              <input type="hidden" name="return" value={`/r/${ref}`} />
              <button className="btn" name="answer" value="yes">Yes, I&apos;ll take it</button>
              <button className="btn secondary" name="answer" value="no">No, I can&apos;t</button>
            </form>
          ) : (
            <p className="muted">This request is {swap.status.toLowerCase()}.</p>
          )}
        </div>
      </main>
    );
  }

  const a = await db.assignment.findFirst({
    where: { refCode: ref, personId: u.id, organizationId: u.organizationId },
    include: { position: true, service: true, swapsFrom: { include: { targetPerson: true }, orderBy: { createdAt: "desc" } } },
    orderBy: { createdAt: "desc" },
  });
  if (!a) {
    return <main className="narrow"><div className="card"><Empty>That link doesn&apos;t match anything on your account. <Link href="/">Go to your schedule</Link></Empty></div></main>;
  }
  if (a.status === "DECLINED") {
    return <main className="narrow"><div className="card"><Empty>You&apos;re no longer on {a.position.name} for {fmtService(a.service.startsAt, tz)}. <Link href="/">Back to your schedule</Link></Empty></div></main>;
  }

  const org = u.organization;
  const asked = new Set(a.swapsFrom.filter((s) => s.status === "PENDING").map((s) => s.targetPersonId));
  const declined = new Set(a.swapsFrom.filter((s) => s.status === "DECLINED").map((s) => s.targetPersonId));
  const options = await availableFor(a.positionId, a.service, org, [u.id]);

  return (
    <main className="narrow">
      <Flash sp={sp} />
      <div className="card">
        <h1>Pick a backup</h1>
        <p><strong>{a.position.name}</strong> · {fmtLong(a.service.startsAt, tz)}</p>
        {a.declineDeadline && <p className="muted">Deadline: <strong>{fmtShort(a.declineDeadline, tz)}</strong>. You stay on the schedule until someone accepts. If nobody does, it goes to your team lead.</p>}
        {asked.size > 0 && <div className="flash info">Waiting on: {a.swapsFrom.filter((s) => s.status === "PENDING").map((s) => s.targetPerson.firstName).join(", ")}</div>}
        {options.length === 0 ? (
          <Empty>No one else is qualified and free that day. Your team lead has the full picture — they&apos;ll be alerted at the deadline.</Empty>
        ) : (
          <ul className="list">
            {options.map((p) => (
              <li key={p.id}>
                <Avatar p={p} />
                <div className="grow"><strong>{p.firstName} {p.lastName}</strong>{declined.has(p.id) && <div className="hint">Said no already</div>}</div>
                {asked.has(p.id) ? (
                  <span className="badge warn">Asked</span>
                ) : (
                  <form action={requestCoverAction}>
                    <input type="hidden" name="assignmentId" value={a.id} />
                    <input type="hidden" name="targetPersonId" value={p.id} />
                    <input type="hidden" name="return" value={`/r/${ref}`} />
                    <button className="btn sm" disabled={declined.has(p.id)}>Ask {p.firstName}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="hint">Only people who are qualified for {a.position.name}, don&apos;t have time off, and aren&apos;t already serving at that time are shown.</p>
      </div>
    </main>
  );
}
