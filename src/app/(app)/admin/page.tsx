import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { fmtService, fmtShort } from "@/lib/tz";
import { buildRoster } from "@/lib/lineup";
import { DateBlock, Empty, Flash } from "@/components/ui";
import { decidePositionRequestAction } from "@/app/actions/admin";
import { rotationInsights } from "@/lib/insights";

export default async function AdminHome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const org = u.organization;
  const tz = org.timezone;
  const now = new Date();
  const scope = u.role === "ORG_ADMIN" ? {} : { position: { teamId: { in: u.leadTeamIds } } };

  const [services, declining, pendingCount, posReqs, people, notSignedIn] = await Promise.all([
    db.service.findMany({ where: { organizationId: org.id, startsAt: { gt: now } }, orderBy: { startsAt: "asc" }, take: 4 }),
    db.assignment.findMany({ where: { organizationId: org.id, status: { not: "DECLINED" }, declineRequestedAt: { not: null }, service: { startsAt: { gt: now } }, ...scope }, include: { person: true, position: true, service: true, swapsFrom: { where: { status: "PENDING" }, include: { targetPerson: true } } }, orderBy: { declineDeadline: "asc" } }),
    db.assignment.count({ where: { organizationId: org.id, status: "PENDING", declineRequestedAt: null, notifiedAt: { not: null }, service: { startsAt: { gt: now } }, ...scope } }),
    db.positionRequest.findMany({ where: { status: "PENDING", person: { organizationId: org.id }, ...(u.role === "ORG_ADMIN" ? {} : { position: { teamId: { in: u.leadTeamIds } } }) }, include: { person: true, position: { include: { team: true } } } }),
    db.person.count({ where: { organizationId: org.id, active: true } }),
    db.person.count({ where: { organizationId: org.id, active: true, passwordHash: null } }),
  ]);

  const growth = await rotationInsights(org.id, { teamIds: u.role === "ORG_ADMIN" ? null : u.leadTeamIds });
  const health = await Promise.all(services.map(async (s) => {
    const r = await buildRoster(s.id);
    const need = r.positions.reduce((n, p) => n + Math.max(p.need, p.people.length), 0);
    const confirmed = r.positions.reduce((n, p) => n + p.people.filter((x) => x.status === "ACCEPTED").length, 0);
    const open = r.positions.reduce((n, p) => n + Math.max(0, p.need - p.people.length), 0);
    return { s, need, confirmed, open };
  }));

  return (
    <>
      <div className="page-head"><h1>Dashboard</h1></div>
      <Flash sp={sp} />
      <div className="grid three" style={{ marginBottom: 14 }}>
        <div className="card"><div className="stat red">{declining.length}</div><div className="muted">Looking for a backup</div></div>
        <div className="card"><div className="stat">{pendingCount}</div><div className="muted">Haven&apos;t replied yet</div></div>
        <div className="card"><div className="stat">{people}</div><div className="muted">Active people · {notSignedIn} not signed in yet</div></div>
      </div>

      <div className="grid two">
        <section className="card">
          <h2>Upcoming services</h2>
          {health.length === 0 ? <Empty>No services. <Link href="/admin/services">Create one</Link></Empty> : (
            <ul className="list">
              {health.map(({ s, need, confirmed, open }) => (
                <li key={s.id}>
                  <DateBlock date={s.startsAt} tz={tz} />
                  <div className="grow"><Link href={`/admin/services/${s.id}`}><strong>{s.name}</strong></Link><div className="muted">{fmtService(s.startsAt, tz)}</div></div>
                  {!s.publishedAt && <span className="badge grey">Draft</span>}
                  {open > 0 && <span className="badge red">{open} open</span>}
                  <span className={`badge ${need && confirmed >= need ? "ok" : "warn"}`}>{confirmed}/{need}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`card ${declining.length ? "alert" : ""}`}>
          <h2>Declines in progress</h2>
          {declining.length === 0 ? <Empty>Nobody is looking for a backup right now.</Empty> : (
            <ul className="list">
              {declining.map((a) => (
                <li key={a.id}>
                  <div className="grow">
                    <strong>{a.person.firstName} {a.person.lastName}</strong> · {a.position.name} – {fmtService(a.service.startsAt, tz)}
                    <div className="hint">Deadline {fmtShort(a.declineDeadline!, tz)} · {a.swapsFrom.length ? `asked ${a.swapsFrom.map((s) => s.targetPerson.firstName).join(", ")}` : "hasn't asked anyone yet"}</div>
                  </div>
                  <Link className="btn secondary sm" href={`/admin/services/${a.serviceId}`}>Open</Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {(growth.insights.length > 0 || growth.thin.length > 0) && (
        <section className="card tint">
          <div className="spread">
            <div><strong>{growth.insights.length} {growth.insights.length === 1 ? "person keeps" : "people keep"} getting the same role</strong> <span className="muted">· {growth.thin.length} position{growth.thin.length === 1 ? " has" : "s have"} 2 or fewer trained</span></div>
            <Link className="btn sm" href="/admin/insights">See suggestions</Link>
          </div>
        </section>
      )}

      {posReqs.length > 0 && (
        <section className="card">
          <h2>Position requests</h2>
          <ul className="list">
            {posReqs.map((r) => (
              <li key={r.id}>
                <div className="grow"><strong>{r.person.firstName} {r.person.lastName}</strong> wants to serve on <strong>{r.position.name}</strong> <span className="muted">({r.position.team.name})</span></div>
                <form action={decidePositionRequestAction} className="row">
                  <input type="hidden" name="id" value={r.id} />
                  <button className="btn sm" name="decision" value="approve">Approve</button>
                  <button className="btn secondary sm" name="decision" value="deny">Deny</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
