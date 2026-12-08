import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { fmtService, localDate } from "@/lib/tz";
import { fmtRange, ruleText } from "@/lib/series";
import { DateBlock, Empty, Flash } from "@/components/ui";
import { createProgramAction } from "@/app/actions/admin";

export default async function AdminServices({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const now = new Date();
  const [series, upcoming, past] = await Promise.all([
    db.serviceSeries.findMany({ where: { organizationId: u.organizationId }, include: { _count: { select: { services: { where: { startsAt: { gt: now } } } } } }, orderBy: [{ active: "desc" }, { weekday: "asc" }] }),
    db.service.findMany({ where: { organizationId: u.organizationId, startsAt: { gt: now }, isPractice: false }, include: { assignments: { where: { status: { not: "DECLINED" } } }, needs: true }, orderBy: { startsAt: "asc" }, take: 40 }),
    db.service.findMany({ where: { organizationId: u.organizationId, startsAt: { lte: now }, isPractice: false }, orderBy: { startsAt: "desc" }, take: 5 }),
  ]);

  return (
    <>
      <div className="page-head"><div><h1>Services &amp; programs</h1><p className="muted" style={{ margin: 0 }}>Recurring services create their own dates. Add one-off programs for anything else.</p></div>
        <Link className="btn" href="/admin/schedule">Open schedule board</Link></div>
      <Flash sp={sp} />

      <section className="card">
        <div className="spread"><h2 style={{ margin: 0 }}>Recurring services</h2>{u.role === "ORG_ADMIN" && <Link className="btn secondary sm" href="/admin/series/new">+ Add recurring service</Link>}</div>
        {series.length === 0 ? <Empty>No recurring services yet.</Empty> : (
          <ul className="list" style={{ marginTop: 8 }}>
            {series.map((s) => (
              <li key={s.id} style={{ opacity: s.active ? 1 : 0.55 }}>
                <div className="grow">
                  <Link href={`/admin/series/${s.id}`}><strong style={{ fontSize: 16 }}>{s.name}</strong></Link>
                  <div className="muted" style={{ fontSize: 14.5 }}>{ruleText(s)}{s.location ? ` · ${s.location}` : ""}</div>
                </div>
                <span className="badge grey plain">{s._count.services} upcoming</span>
                {s.active ? <span className="badge ok">Active</span> : <span className="badge grey">Paused</span>}
                <Link className="btn ghost sm" href={`/admin/series/${s.id}`}>Edit</Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,3fr) minmax(300px,2fr)" }}>
        <section className="card">
          <h2>Upcoming</h2>
          {upcoming.length === 0 ? <Empty>Nothing scheduled.</Empty> : (
            <ul className="list">
              {upcoming.map((s) => {
                const need = s.needs.reduce((n, x) => n + x.count, 0);
                const confirmed = s.assignments.filter((a) => a.status === "ACCEPTED" && !a.declineRequestedAt).length;
                return (
                  <li key={s.id}>
                    <DateBlock date={s.startsAt} tz={tz} />
                    <div className="grow">
                      <Link href={`/admin/services/${s.id}`}><strong>{s.name}</strong></Link>
                      <div className="muted" style={{ fontSize: 14 }}>{fmtRange(s.startsAt, s.endsAt, tz)}{s.location ? ` · ${s.location}` : ""}</div>
                    </div>
                    {s.kind === "PROGRAM" && <span className="badge plain">Program</span>}
                    {s.publishedAt ? <span className="badge ok">Published</span> : <span className="badge grey">Draft</span>}
                    <span className="badge plain">{s.assignments.length}/{need} · {confirmed} confirmed</span>
                  </li>
                );
              })}
            </ul>
          )}
          {past.length > 0 && <><h3 style={{ marginTop: 18 }}>Recent</h3><ul className="list">{past.map((s) => <li key={s.id}><Link href={`/admin/services/${s.id}`}>{s.name}</Link><span className="muted">{fmtService(s.startsAt, tz)}</span></li>)}</ul></>}
        </section>

        <section className="card">
          <h2>Add a one-off program</h2>
          <p className="muted" style={{ marginTop: -6 }}>Conferences, vigils, special services, rehearsals — anything outside the regular rhythm.</p>
          <form action={createProgramAction}>
            <div className="field"><label>Title</label><input name="name" required placeholder="e.g. Night of Worship" /></div>
            <div className="fields">
              <div className="field"><label>Date</label><input type="date" name="date" min={localDate(now, tz)} required /></div>
              <div className="field"><label>Starts</label><input type="time" name="startTime" defaultValue="19:00" required /></div>
              <div className="field"><label>Ends (optional)</label><input type="time" name="endTime" /></div>
            </div>
            <div className="field"><label>Location (optional)</label><input name="location" placeholder="Main sanctuary" /></div>
            <div className="field"><label>Details for the team (optional)</label><textarea name="description" placeholder="Call time, dress code, run-of-show notes…" style={{ minHeight: 70 }} /></div>
            <div className="field"><label>Positions needed</label>
              <select name="copyFrom" defaultValue={series[0] ? `series:${series[0].id}` : ""}>
                <option value="">Start empty — I&apos;ll choose</option>
                {series.map((s) => <option key={s.id} value={`series:${s.id}`}>Same as {s.name}</option>)}
                {upcoming.filter((s) => s.kind === "PROGRAM").map((s) => <option key={s.id} value={s.id}>Same as {s.name} ({fmtService(s.startsAt, tz)})</option>)}
              </select>
            </div>
            <button className="btn block">Create program</button>
          </form>
        </section>
      </div>
    </>
  );
}
