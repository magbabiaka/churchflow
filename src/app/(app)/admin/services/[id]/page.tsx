import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { canManageTeam, requireAdmin } from "@/lib/auth";
import { availableFor } from "@/lib/engine";
import { buildRoster, diffRosters, formatFull, lineupLink, type Roster } from "@/lib/lineup";
import { fmtLong, fmtService, fmtShort, localDate, localTime } from "@/lib/tz";
import { fmtRange } from "@/lib/series";
import { Flash, StatusBadge } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { assignAction, deleteServiceAction, markAcceptedAction, publishAction, removeAssignmentAction, saveNeedsAction, sendLineupNowAction, updateServiceDetailsAction } from "@/app/actions/admin";

export default async function ManageService({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireAdmin();
  const org = u.organization;
  const tz = org.timezone;
  const s = await db.service.findFirst({ where: { id, organizationId: org.id }, include: { needs: true, snapshots: { orderBy: { sentAt: "desc" } } } });
  if (!s) notFound();

  const assignments = await db.assignment.findMany({
    where: { serviceId: s.id },
    include: { person: true, swapsFrom: { where: { status: "PENDING" }, include: { targetPerson: true } } },
    orderBy: { createdAt: "asc" },
  });
  const teams = await db.team.findMany({ where: { organizationId: org.id, archivedAt: null }, include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } }, orderBy: { sortOrder: "asc" } });
  const needMap = new Map(s.needs.map((n) => [n.positionId, n.count]));
  const roster = await buildRoster(s.id);
  const last = s.snapshots[0] ? (s.snapshots[0].roster as unknown as Roster) : null;
  const preview = formatFull(org, fmtService(s.startsAt, tz), roster, diffRosters(last, roster), lineupLink(s.id));
  const past = s.startsAt < new Date();

  const positionsInUse = teams.flatMap((t) => t.positions.filter((p) => (needMap.get(p.id) ?? 0) > 0 || assignments.some((a) => a.positionId === p.id && a.status !== "DECLINED")).map((p) => ({ ...p, team: t })));
  const pickers = await Promise.all(positionsInUse.map(async (p) => {
    const onIt = assignments.filter((a) => a.positionId === p.id && a.status !== "DECLINED").map((a) => a.personId);
    return [p.id, await availableFor(p.id, s, org, onIt)] as const;
  }));
  const pickerMap = new Map(pickers);

  return (
    <>
      <p><Link href="/admin/services">← Services</Link></p>
      <div className="page-head">
        <div><h1>{s.name}</h1><p className="muted" style={{ margin: 0 }}>{fmtLong(s.startsAt, tz).replace(/ at .*$/, "")} · {fmtRange(s.startsAt, s.endsAt, tz)}{s.location ? ` · ${s.location}` : ""} {s.kind === "PROGRAM" && <span className="badge plain">Program</span>} {s.publishedAt ? <span className="badge ok">Published</span> : <span className="badge grey">Draft — nobody has been notified</span>}</p></div>
        <div className="row">
          <Link className="btn secondary" href={`/services/${s.id}`}>Volunteer view</Link>
          {!s.publishedAt && !past && (
            <form action={publishAction}><input type="hidden" name="id" value={s.id} />
              <ConfirmBtn kind="" message="Publish and text everyone assigned to confirm?">Publish &amp; notify</ConfirmBtn></form>
          )}
        </div>
      </div>
      <Flash sp={sp} />

      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,3fr) minmax(280px,2fr)" }}>
        <div>
          {positionsInUse.length === 0 && <div className="card"><p className="muted">Set which positions this service needs (right), then assign people here.</p></div>}
          {positionsInUse.map((p) => {
            const rows = assignments.filter((a) => a.positionId === p.id && a.status !== "DECLINED");
            const gone = assignments.filter((a) => a.positionId === p.id && a.status === "DECLINED");
            const need = needMap.get(p.id) ?? 0;
            const open = Math.max(0, need - rows.length);
            const can = canManageTeam(u, p.teamId);
            const avail = pickerMap.get(p.id) ?? [];
            return (
              <section className={`card ${open && s.publishedAt ? "alert" : ""}`} key={p.id}>
                <div className="spread"><h2 style={{ margin: 0 }}>{p.name} <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>{p.team.name}</span></h2>
                  {open > 0 ? <span className="badge red">{open} open</span> : <span className="badge ok">Filled</span>}</div>
                <ul className="list">
                  {rows.map((a) => (
                    <li key={a.id}>
                      <div className="grow">
                        <Link href={`/admin/people/${a.personId}`}><strong>{a.person.firstName} {a.person.lastName}</strong></Link>
                        {a.declineRequestedAt && <div className="hint" style={{ color: "var(--accent)" }}>Declined — backup deadline {fmtShort(a.declineDeadline!, tz)}{a.swapsFrom.length ? ` · asked ${a.swapsFrom.map((x) => x.targetPerson.firstName).join(", ")}` : ""}</div>}
                        {s.publishedAt && !a.notifiedAt && <div className="hint">Not notified yet</div>}
                      </div>
                      <StatusBadge status={a.declineRequestedAt ? "DECLINING" : a.status} />
                      {can && !past && (
                        <div className="row">
                          {(a.status === "PENDING" || a.declineRequestedAt) && <form action={markAcceptedAction}><input type="hidden" name="id" value={a.id} /><button className="btn ghost sm" title="Override: mark as confirmed">✓</button></form>}
                          <form action={removeAssignmentAction}><input type="hidden" name="id" value={a.id} /><ConfirmBtn kind="ghost sm" message={`Remove ${a.person.firstName} from ${p.name}?${s.publishedAt ? " They'll get a text." : ""}`}>Remove</ConfirmBtn></form>
                        </div>
                      )}
                    </li>
                  ))}
                  {gone.length > 0 && <li className="hint">Earlier: {gone.map((g) => `${g.person.firstName} (${g.endedReason ?? "off"})`).join(", ")}</li>}
                </ul>
                {can && !past && (
                  <form action={assignAction} className="row" style={{ marginTop: 10 }}>
                    <input type="hidden" name="serviceId" value={s.id} /><input type="hidden" name="positionId" value={p.id} />
                    <select name="personId" style={{ maxWidth: 260 }} defaultValue="">
                      <option value="">{avail.length ? `Add someone (${avail.length} available)…` : "No one available"}</option>
                      {avail.map((x) => <option key={x.id} value={x.id}>{x.firstName} {x.lastName}</option>)}
                    </select>
                    <button className="btn sm" disabled={!avail.length}>Assign</button>
                  </form>
                )}
              </section>
            );
          })}
        </div>

        <div>
          <section className="card">
            <h2>Details</h2>
            <form action={updateServiceDetailsAction}>
              <input type="hidden" name="id" value={s.id} />
              <div className="field"><label>Title</label><input name="name" defaultValue={s.name} required /></div>
              <div className="fields">
                <div className="field"><label>Date</label><input type="date" name="date" defaultValue={localDate(s.startsAt, tz)} disabled={!!s.publishedAt} /></div>
                <div className="field"><label>Starts</label><input type="time" name="startTime" defaultValue={localTime(s.startsAt, tz)} disabled={!!s.publishedAt} /></div>
                <div className="field"><label>Ends</label><input type="time" name="endTime" defaultValue={s.endsAt ? localTime(s.endsAt, tz) : ""} /></div>
              </div>
              {s.publishedAt && <><input type="hidden" name="date" value={localDate(s.startsAt, tz)} /><input type="hidden" name="startTime" value={localTime(s.startsAt, tz)} /></>}
              <div className="field"><label>Location</label><input name="location" defaultValue={s.location ?? ""} /></div>
              <div className="field"><label>Details for the team</label><textarea name="description" defaultValue={s.notes ?? ""} style={{ minHeight: 60 }} /></div>
              <button className="btn secondary sm" disabled={past}>Save details</button>
            </form>
          </section>
          <section className="card">
            <h2>Positions needed</h2>
            <form action={saveNeedsAction}>
              <input type="hidden" name="serviceId" value={s.id} />
              {teams.filter((t) => canManageTeam(u, t.id)).map((t) => (
                <div key={t.id} style={{ marginBottom: 10 }}>
                  <h3>{t.name}</h3>
                  {t.positions.map((p) => (
                    <div key={p.id} className="spread" style={{ padding: "3px 0" }}>
                      <span>{p.name}</span>
                      <input type="number" name={`need_${p.id}`} min={0} max={20} defaultValue={needMap.get(p.id) ?? 0} style={{ width: 70 }} />
                    </div>
                  ))}
                </div>
              ))}
              <button className="btn secondary sm" disabled={past}>Save</button>
            </form>
          </section>

          <section className="card">
            <h2>Lineup text preview</h2>
            <pre className="sms">{preview.text}</pre>
            <p className="hint" style={{ marginTop: 8 }}>Sent automatically at {org.lineupEveningHour > 12 ? org.lineupEveningHour - 12 : org.lineupEveningHour} PM the night before (full roster, changes marked *) and {org.lineupMorningHour} AM the day of (changes only). Last sent: {s.snapshots.find((x) => x.kind !== "PUBLISHED") ? fmtShort(s.snapshots.find((x) => x.kind !== "PUBLISHED")!.sentAt, tz) : "not yet"}.</p>
            {s.publishedAt && !past && (
              <form action={sendLineupNowAction} className="row">
                <input type="hidden" name="id" value={s.id} />
                <ConfirmBtn kind="secondary sm" name="kind" value="evening" message="Send the full lineup to everyone serving + leadership now?">Send full lineup now</ConfirmBtn>
              </form>
            )}
            <p className="hint">Public lineup link (expires after the service): <a href={lineupLink(s.id)}>open</a></p>
          </section>

          {!s.publishedAt && u.role === "ORG_ADMIN" && (
            <form action={deleteServiceAction}><input type="hidden" name="id" value={s.id} /><ConfirmBtn message="Delete this draft service?">Delete draft service</ConfirmBtn></form>
          )}
        </div>
      </div>
    </>
  );
}
