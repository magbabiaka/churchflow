import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireOrgAdmin } from "@/lib/auth";
import { ruleText } from "@/lib/series";
import { Flash } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { deleteSeriesAction, saveSeriesAction } from "@/app/actions/admin";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default async function SeriesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireOrgAdmin();
  const s = id === "new" ? null : await db.serviceSeries.findFirst({ where: { id, organizationId: u.organizationId }, include: { needs: true } });
  if (id !== "new" && !s) notFound();
  const teams = await db.team.findMany({ where: { organizationId: u.organizationId, archivedAt: null, NOT: { name: "Beta Practice" } }, include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } }, orderBy: { sortOrder: "asc" } });
  const need = new Map(s?.needs.map((n) => [n.positionId, n.count]) ?? []);
  const isNew = !s;

  return (
    <>
      <p><Link href="/admin/services">← Services &amp; programs</Link></p>
      <div className="page-head"><div><h1>{s?.name ?? "New recurring service"}</h1>{s && <p className="muted" style={{ margin: 0 }}>{ruleText(s)}</p>}</div></div>
      <Flash sp={sp} />
      <form action={saveSeriesAction} className="grid two" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
        {s && <input type="hidden" name="id" value={s.id} />}
        <section className="card">
          <h2>When</h2>
          <div className="field"><label>Name</label><input name="name" required defaultValue={s?.name ?? ""} placeholder="e.g. Mid-Week Service" /></div>
          <div className="fields">
            <div className="field"><label>Repeats</label>
              <select name="nthWeek" defaultValue={s?.nthWeek ? String(s.nthWeek) : ""}>
                <option value="">Every week</option>
                <option value="1">First … of the month</option><option value="2">Second … of the month</option>
                <option value="3">Third … of the month</option><option value="4">Fourth … of the month</option><option value="5">Fifth … of the month</option>
              </select>
            </div>
            <div className="field"><label>Day</label><select name="weekday" defaultValue={String(s?.weekday ?? 0)}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></div>
          </div>
          <div className="fields">
            <div className="field"><label>Starts</label><input type="time" name="startTime" required defaultValue={s?.startTime ?? "11:00"} /></div>
            <div className="field"><label>Ends (optional)</label><input type="time" name="endTime" defaultValue={s?.endTime ?? ""} /></div>
          </div>
          <div className="field"><label>Location (optional)</label><input name="location" defaultValue={s?.location ?? ""} /></div>
          <div className="field"><label>Details for the team (optional)</label><textarea name="description" defaultValue={s?.description ?? ""} placeholder="Call time, notes…" style={{ minHeight: 70 }} /></div>
          <div className="field"><label>Create dates this far ahead</label>
            <select name="weeksAhead" defaultValue={String(s?.weeksAhead ?? 8)}>{[4, 6, 8, 12, 16, 26].map((w) => <option key={w} value={w}>{w} weeks</option>)}</select>
            <div className="hint">New dates appear as drafts automatically. Nobody is texted until you publish.</div>
          </div>
          {s && <label className="check"><input type="checkbox" name="active" defaultChecked={s.active} /> Active (uncheck to pause — stops creating new dates)</label>}
        </section>
        <section className="card">
          <h2>Positions needed each time</h2>
          <p className="muted" style={{ marginTop: -6 }}>Set 0 for positions this service doesn&apos;t use. Saving updates upcoming <em>draft</em> dates too.</p>
          {teams.map((t) => (
            <div key={t.id} style={{ marginBottom: 10 }}>
              <h3>{t.name}</h3>
              {t.positions.map((p) => (
                <div key={p.id} className="spread" style={{ padding: "3px 0" }}>
                  <span>{p.name}</span>
                  <input type="number" name={`need_${p.id}`} min={0} max={20} defaultValue={need.get(p.id) ?? (isNew ? p.slotsPerService : 0)} style={{ width: 72 }} />
                </div>
              ))}
            </div>
          ))}
        </section>
        <div className="row"><button className="btn">{isNew ? "Create recurring service" : "Save changes"}</button></div>
      </form>
      {s && (
        <form action={deleteSeriesAction} style={{ marginTop: 18 }}>
          <input type="hidden" name="id" value={s.id} />
          <ConfirmBtn message={`Delete ${s.name}? Empty draft dates are removed; published or staffed dates are kept.`}>Delete this recurring service</ConfirmBtn>
        </form>
      )}
    </>
  );
}
