import Link from "next/link";
import { db } from "@/lib/db";
import { isAdmin, requireUser } from "@/lib/auth";
import { fmtClock, fmtService, fmtShort } from "@/lib/tz";
import { countdown, DateBlock, Flash, StatusBadge } from "@/components/ui";
import { fmtRange } from "@/lib/series";
import { acceptAction, cancelSwapAction, declineAction, respondSwapAction } from "@/app/actions/volunteer";

type Mine = Awaited<ReturnType<typeof load>>["mine"][number];

async function load(userId: string) {
  const now = new Date();
  const [mine, askedOfMe, sentByMe] = await Promise.all([
    db.assignment.findMany({
      where: { personId: userId, status: { not: "DECLINED" }, service: { startsAt: { gt: now } } },
      include: { position: { include: { team: true } }, service: true, swapsFrom: { where: { status: "PENDING" }, include: { targetPerson: true } } },
      orderBy: { service: { startsAt: "asc" } },
    }),
    db.swapRequest.findMany({
      where: { targetPersonId: userId, status: "PENDING", expiresAt: { gt: now } },
      include: { requester: true, fromAssignment: { include: { position: true, service: true } }, toAssignment: { include: { position: true, service: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.swapRequest.findMany({
      where: { requesterId: userId, status: "PENDING", type: "TRADE" },
      include: { targetPerson: true, fromAssignment: { include: { position: true, service: true } } },
    }),
  ]);
  return { mine, askedOfMe, sentByMe };
}

/** Quick team health for admins: open slots, drafts, pending replies, backup searches (next 4 weeks, real services). */
async function teamPulse(u: { organizationId: string; role: string; leadTeamIds: string[] }) {
  const now = new Date();
  const until = new Date(now.getTime() + 28 * 24 * 3600 * 1000);
  const scope = u.role === "ORG_ADMIN" ? {} : { position: { teamId: { in: u.leadTeamIds } } };
  const services = await db.service.findMany({
    where: { organizationId: u.organizationId, isPractice: false, startsAt: { gt: now, lte: until } },
    include: { needs: { where: u.role === "ORG_ADMIN" ? {} : { position: { teamId: { in: u.leadTeamIds } } } }, assignments: { where: { status: { not: "DECLINED" }, ...scope } } },
  });
  let open = 0, pending = 0, declining = 0;
  for (const s of services) {
    for (const n of s.needs) open += Math.max(0, n.count - s.assignments.filter((a) => a.positionId === n.positionId).length);
    pending += s.publishedAt ? s.assignments.filter((a) => a.status === "PENDING" && !a.declineRequestedAt).length : 0;
    declining += s.assignments.filter((a) => a.declineRequestedAt).length;
  }
  return { open, pending, declining, drafts: services.filter((s) => !s.publishedAt).length };
}

function Actions({ a, size = "" }: { a: Mine; size?: string }) {
  const declining = !!a.declineRequestedAt;
  if (declining) {
    return (
      <>
        <Link className={`btn ${size}`} href={`/r/${a.refCode}`}>{a.swapsFrom.length ? "Ask someone else" : "Pick a backup"}</Link>
        <form action={acceptAction}><input type="hidden" name="assignmentId" value={a.id} /><button className={`btn ghost ${size}`}>I can make it after all</button></form>
      </>
    );
  }
  return (
    <>
      {a.status === "PENDING" && (
        <form action={acceptAction}><input type="hidden" name="assignmentId" value={a.id} /><button className={`btn ${size}`}>Accept</button></form>
      )}
      <form action={declineAction}><input type="hidden" name="assignmentId" value={a.id} /><button className={`btn secondary ${size}`}>{a.status === "PENDING" ? "I can't make it" : "Request a swap"}</button></form>
    </>
  );
}

function DeclineNote({ a, tz }: { a: Mine; tz: string }) {
  if (!a.declineRequestedAt) return null;
  return (
    <p className="hint" style={{ color: "var(--accent)", fontWeight: 560, marginTop: 8 }}>
      {a.swapsFrom.length
        ? `Waiting on ${a.swapsFrom.map((s) => s.targetPerson.firstName).join(", ")} to answer. `
        : `Pick a backup by ${fmtShort(a.declineDeadline!, tz)}. `}
      You stay on the schedule until someone accepts.
    </p>
  );
}

export default async function MySchedule({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const tz = u.organization.timezone;
  const { mine, askedOfMe, sentByMe } = await load(u.id);
  const [next, ...later] = mine;
  const admin = isAdmin(u);
  const team = admin ? await teamPulse(u) : null;

  return (
    <>
      <section className="stage">
        <div className="stage-inner">
          <h1>Hi {u.firstName}</h1>
          <p>{admin && team
            ? `${team.open} open slot${team.open === 1 ? "" : "s"} and ${team.declining} backup search${team.declining === 1 ? "" : "es"} across the next 4 weeks.`
            : mine.length ? `You're on ${mine.length} upcoming ${mine.length === 1 ? "service" : "services"}.` : "Nothing on your schedule yet."}</p>
        </div>
      </section>
      <main className="narrow">
        {admin && team && (
          <article className="callcard">
            <div className="when" style={{ background: "var(--navy-2)" }}>
              <div className="wd">Open</div>
              <div className="dd">{team.open}</div>
              <div className="mo">slots</div>
            </div>
            <div className="what">
              <span className="kicker">Team schedule · next 4 weeks</span>
              <div className="role" style={{ fontSize: "1.45rem" }}>{team.open ? "Slots to fill" : "Fully staffed"}</div>
              <div className="meta">{team.drafts} draft service{team.drafts === 1 ? "" : "s"} not published yet · {team.pending} waiting on a reply · {team.declining} looking for a backup</div>
              <div className="actions">
                <Link className="btn" href="/admin/schedule">Open schedule board</Link>
                <Link className="btn secondary" href="/admin">Admin dashboard</Link>
              </div>
            </div>
          </article>
        )}

        {admin && <h2 style={{ marginTop: 6 }}>Your own serving</h2>}
        {next ? (
          <article className={`callcard ${next.declineRequestedAt ? "declining" : ""}`}>
            <DateBlock date={next.service.startsAt} tz={tz} className="when" />
            <div className="what">
              <div className="spread">
                <span className="kicker">Your next call · <span className="countdown">{countdown(next.service.startsAt, tz)}</span></span>
                <StatusBadge status={next.declineRequestedAt ? "DECLINING" : next.status} />
              </div>
              <div className="role">{next.position.name}</div>
              <div className="meta">{next.service.name} · {fmtRange(next.service.startsAt, next.service.endsAt, tz)} · {next.position.team.name} · <Link href={`/services/${next.serviceId}`}>See who else is on</Link></div>
              <DeclineNote a={next} tz={tz} />
              <div className="actions"><Actions a={next} /></div>
            </div>
          </article>
        ) : (
          admin ? (
            <p className="muted" style={{ marginTop: -4 }}>You&apos;re not on any upcoming service. To serve yourself, add your own name on the schedule board like anyone else.</p>
          ) : (
          <article className="card" style={{ textAlign: "center", padding: "28px 18px" }}>
            <h2 style={{ justifyContent: "center" }}>You&apos;re not scheduled yet</h2>
            <p className="muted">When your team lead schedules you, it shows up here and we&apos;ll text you to confirm.</p>
            <div className="row" style={{ justifyContent: "center" }}>
              <Link className="btn secondary" href="/time-off">Add dates you can&apos;t serve</Link>
              <Link className="btn ghost" href="/services">See upcoming services</Link>
            </div>
          </article>
          )
        )}

        <Flash sp={sp} />

        {askedOfMe.length > 0 && (
          <section className="card alert">
            <h2>Asked of you <span className="badge red plain">{askedOfMe.length}</span></h2>
            <ul className="list">
              {askedOfMe.map((s) => (
                <li key={s.id}>
                  <DateBlock date={s.fromAssignment.service.startsAt} tz={tz} />
                  <div className="grow">
                    {s.type === "COVER" ? (
                      <><strong>{s.requester.firstName}</strong> asked you to cover <strong>{s.fromAssignment.position.name}</strong> at {fmtClock(s.fromAssignment.service.startsAt, tz)}</>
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

        {later.length > 0 && (
          <section className="card">
            <h2>After that</h2>
            <ul className="list">
              {later.map((a) => (
                <li key={a.id} style={{ alignItems: "flex-start" }}>
                  <DateBlock date={a.service.startsAt} tz={tz} />
                  <div className="grow">
                    <div className="spread"><strong style={{ fontSize: 16 }}>{a.position.name}</strong><StatusBadge status={a.declineRequestedAt ? "DECLINING" : a.status} /></div>
                    <div className="muted" style={{ fontSize: 14.5 }}>{a.service.name} · {fmtRange(a.service.startsAt, a.service.endsAt, tz)} · {a.position.team.name}</div>
                    <DeclineNote a={a} tz={tz} />
                    <div className="row" style={{ marginTop: 10 }}><Actions a={a} size="sm" /></div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {sentByMe.length > 0 && (
          <section className="card">
            <h2>Trades you&apos;ve proposed</h2>
            <ul className="list">
              {sentByMe.map((s) => (
                <li key={s.id}>
                  <div className="grow">Waiting on <strong>{s.targetPerson.firstName}</strong> for your {s.fromAssignment.position.name} {fmtService(s.fromAssignment.service.startsAt, tz)}</div>
                  <form action={cancelSwapAction}><input type="hidden" name="swapId" value={s.id} /><button className="btn ghost sm">Cancel</button></form>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!admin && <p className="hint" style={{ textAlign: "center" }}>You can also just reply <strong>YES</strong> or <strong>NO</strong> to our texts.</p>}
      </main>
    </>
  );
}
