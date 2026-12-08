import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { fmtLong, localDate } from "@/lib/tz";
import { DateBlock, Empty, Flash } from "@/components/ui";
import { createServiceAction } from "@/app/actions/admin";

export default async function AdminServices({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const [upcoming, past] = await Promise.all([
    db.service.findMany({ where: { organizationId: u.organizationId, startsAt: { gt: new Date() } }, include: { assignments: { where: { status: { not: "DECLINED" } } }, needs: true }, orderBy: { startsAt: "asc" } }),
    db.service.findMany({ where: { organizationId: u.organizationId, startsAt: { lte: new Date() } }, orderBy: { startsAt: "desc" }, take: 5 }),
  ]);
  return (
    <>
      <div className="page-head"><h1>Services</h1></div>
      <Flash sp={sp} />
      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(280px,1fr)" }}>
        <section className="card">
          <h2>Upcoming</h2>
          {upcoming.length === 0 ? <Empty>No upcoming services.</Empty> : (
            <ul className="list">
              {upcoming.map((s) => {
                const need = s.needs.reduce((n, x) => n + x.count, 0);
                const confirmed = s.assignments.filter((a) => a.status === "ACCEPTED" && !a.declineRequestedAt).length;
                return (
                  <li key={s.id}>
                    <DateBlock date={s.startsAt} tz={tz} />
                    <div className="grow"><Link href={`/admin/services/${s.id}`}><strong>{s.name}</strong></Link><div className="muted">{fmtLong(s.startsAt, tz)}</div></div>
                    {s.publishedAt ? <span className="badge ok">Published</span> : <span className="badge grey">Draft</span>}
                    <span className="badge">{s.assignments.length}/{need} assigned · {confirmed} confirmed</span>
                  </li>
                );
              })}
            </ul>
          )}
          {past.length > 0 && <><h3 style={{ marginTop: 18 }}>Recent</h3><ul className="list">{past.map((s) => <li key={s.id}><Link href={`/admin/services/${s.id}`}>{s.name}</Link><span className="muted">{fmtLong(s.startsAt, tz)}</span></li>)}</ul></>}
        </section>
        <section className="card">
          <h2>New service</h2>
          <form action={createServiceAction}>
            <div className="field"><label>Name</label>
              <input name="name" list="svc-names" defaultValue="Sunday Service" required />
              <datalist id="svc-names"><option value="Sunday Service" /><option value="Wednesday Service" /><option value="Special Program" /><option value="TGS" /></datalist>
            </div>
            <div className="fields">
              <div className="field"><label>Date</label><input type="date" name="date" min={localDate(new Date(), tz)} required /></div>
              <div className="field"><label>Time</label><input type="time" name="time" defaultValue="11:00" required /></div>
            </div>
            <div className="field"><label>Repeat weekly</label>
              <select name="repeat" defaultValue="1"><option value="1">Just once</option>{[2, 3, 4, 6, 8, 12].map((n) => <option key={n} value={n}>{n} weeks</option>)}</select>
            </div>
            <div className="field"><label>Copy positions needed from</label>
              <select name="copyFrom" defaultValue={upcoming[0]?.id ?? ""}><option value="">Start empty</option>{upcoming.map((s) => <option key={s.id} value={s.id}>{s.name} – {fmtLong(s.startsAt, tz)}</option>)}</select>
            </div>
            <div className="field"><label>Notes (optional)</label><input name="notes" /></div>
            <button className="btn block">Create</button>
          </form>
        </section>
      </div>
    </>
  );
}
