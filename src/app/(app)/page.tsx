import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { fmtLong, fmtService, fmtShort } from "@/lib/tz";
import { Empty, Flash, StatusBadge } from "@/components/ui";
import { acceptAction, cancelSwapAction, declineAction, respondSwapAction } from "@/app/actions/volunteer";

export default async function MySchedule({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const tz = u.organization.timezone;
  const now = new Date();

  const [mine, askedOfMe, sentByMe] = await Promise.all([
    db.assignment.findMany({
      where: { personId: u.id, status: { not: "DECLINED" }, service: { startsAt: { gt: now } } },
      include: { position: { include: { team: true } }, service: true, swapsFrom: { where: { status: "PENDING" }, include: { targetPerson: true } } },
      orderBy: { service: { startsAt: "asc" } },
    }),
    db.swapRequest.findMany({
      where: { targetPersonId: u.id, status: "PENDING", expiresAt: { gt: now } },
      include: { requester: true, fromAssignment: { include: { position: true, service: true } }, toAssignment: { include: { position: true, service: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.swapRequest.findMany({
      where: { requesterId: u.id, status: "PENDING", type: "TRADE" },
      include: { targetPerson: true, fromAssignment: { include: { position: true, service: true } } },
    }),
  ]);

  return (
    <main className="narrow">
      <div className="page-head">
        <div>
          <h1>Hi {u.firstName}</h1>
          <p className="muted" style={{ margin: 0 }}>Here&apos;s where you&apos;re serving.</p>
        </div>
      </div>
      <Flash sp={sp} />

      {askedOfMe.length > 0 && (
        <section className="card alert">
          <h2>Asked of you <span className="badge red">{askedOfMe.length}</span></h2>
          <ul className="list">
            {askedOfMe.map((s) => (
              <li key={s.id}>
                <div className="grow">
                  {s.type === "COVER" ? (
                    <><strong>{s.requester.firstName}</strong> asked you to cover <strong>{s.fromAssignment.position.name}</strong> – {fmtService(s.fromAssignment.service.startsAt, tz)}</>
                  ) : (
                    <><strong>{s.requester.firstName}</strong> wants to trade: you take <strong>{s.fromAssignment.position.name}</strong> {fmtService(s.fromAssignment.service.startsAt, tz)}, they take your <strong>{s.toAssignment?.position.name}</strong> {s.toAssignment && fmtService(s.toAssignment.service.startsAt, tz)}</>
                  )}
                  <div className="hint">Answer by {fmtShort(s.expiresAt, tz)}</div>
                </div>
                <form action={respondSwapAction} className="row">
                  <input type="hidden" name="swapId" value={s.id} />
                  <button className="btn sm" name="answer" value="yes">Yes, I&apos;ll take it</button>
                  <button className="btn secondary sm" name="answer" value="no">No</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <h2>Upcoming</h2>
        {mine.length === 0 ? (
          <Empty>You&apos;re not scheduled for anything yet. <Link href="/services">See upcoming services</Link></Empty>
        ) : (
          <ul className="list">
            {mine.map((a) => {
              const declining = !!a.declineRequestedAt;
              return (
                <li key={a.id} style={{ alignItems: "flex-start" }}>
                  <div className="grow">
                    <div className="spread">
                      <strong>{a.position.name}</strong>
                      <StatusBadge status={declining ? "DECLINING" : a.status} />
                    </div>
                    <div>{fmtLong(a.service.startsAt, tz)}</div>
                    <div className="hint">{a.service.name} · {a.position.team.name} · <Link href={`/services/${a.serviceId}`}>Who else is serving</Link></div>
                    {declining && (
                      <div className="card tint" style={{ marginTop: 10, marginBottom: 0, padding: 12 }}>
                        {a.swapsFrom.length ? (
                          <>Waiting on {a.swapsFrom.map((s) => s.targetPerson.firstName).join(", ")} to answer.</>
                        ) : (
                          <>You asked to be released. <strong>Pick a backup by {fmtShort(a.declineDeadline!, tz)}</strong> — you stay on the schedule until someone accepts.</>
                        )}
                        <div className="row" style={{ marginTop: 8 }}>
                          <Link className="btn sm" href={`/r/${a.refCode}`}>{a.swapsFrom.length ? "Ask someone else" : "Pick a backup"}</Link>
                          <form action={acceptAction}>
                            <input type="hidden" name="assignmentId" value={a.id} />
                            <button className="btn ghost sm">Actually, I can make it</button>
                          </form>
                        </div>
                      </div>
                    )}
                    {!declining && (
                      <div className="row" style={{ marginTop: 10 }}>
                        {a.status === "PENDING" && (
                          <form action={acceptAction}>
                            <input type="hidden" name="assignmentId" value={a.id} />
                            <button className="btn sm">Accept</button>
                          </form>
                        )}
                        <form action={declineAction}>
                          <input type="hidden" name="assignmentId" value={a.id} />
                          <button className="btn secondary sm">{a.status === "PENDING" ? "I can't make it" : "Request a swap"}</button>
                        </form>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {sentByMe.length > 0 && (
        <section className="card">
          <h2>Trade requests you sent</h2>
          <ul className="list">
            {sentByMe.map((s) => (
              <li key={s.id}>
                <div className="grow">Waiting on <strong>{s.targetPerson.firstName}</strong> · your {s.fromAssignment.position.name} {fmtService(s.fromAssignment.service.startsAt, tz)}</div>
                <form action={cancelSwapAction}><input type="hidden" name="swapId" value={s.id} /><button className="btn ghost sm">Cancel</button></form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="hint" style={{ textAlign: "center" }}>
        Tip: you can also just reply <strong>YES</strong> or <strong>NO</strong> to our texts.
      </p>
    </main>
  );
}
