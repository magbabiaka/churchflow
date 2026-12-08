import Link from "next/link";
import { requireAdmin, canManageTeam } from "@/lib/auth";
import { loadBoard } from "@/lib/board";
import { fmtRange } from "@/lib/series";
import { DateBlock, Empty, Flash } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { assignAction, autoFillAction, publishManyAction, removeAssignmentAction } from "@/app/actions/admin";

const DOT: Record<string, string> = { ACCEPTED: "on", PENDING: "pend", DECLINING: "out" };

// Plan several weeks at once: positions down the side, services across the top.
export default async function ScheduleBoard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const org = u.organization;
  const tz = org.timezone;
  const weeks = Math.min(12, Math.max(2, Number(sp.weeks) || 6));
  const practice = sp.practice === "1";
  const { services, rows, cells } = await loadBoard(org, { weeks, includePractice: practice, teamIds: u.role === "ORG_ADMIN" ? null : u.leadTeamIds });
  const shown = practice ? services : services.filter((s) => !s.isPractice);
  const ret = `/admin/schedule?weeks=${weeks}${practice ? "&practice=1" : ""}`;
  const drafts = shown.filter((s) => !s.publishedAt);
  const openTotal = [...cells.entries()].filter(([k]) => shown.some((s) => k.startsWith(s.id))).reduce((n, [, c]) => n + Math.max(0, c.need - c.people.length), 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Schedule board</h1>
          <p className="muted" style={{ margin: 0 }}>Next {weeks} weeks · {openTotal} open slot{openTotal === 1 ? "" : "s"} · {drafts.length} draft service{drafts.length === 1 ? "" : "s"}</p>
        </div>
        <div className="row">
          <form className="row" action="/admin/schedule">
            <select name="weeks" defaultValue={String(weeks)} style={{ width: "auto" }}>{[2, 4, 6, 8, 12].map((w) => <option key={w} value={w}>{w} weeks</option>)}</select>
            <label className="check" style={{ margin: 0 }}><input type="checkbox" name="practice" value="1" defaultChecked={practice} /> Practice</label>
            <button className="btn ghost sm">Show</button>
          </form>
        </div>
      </div>
      <Flash sp={sp} />

      {shown.length === 0 ? (
        <div className="card"><Empty>No services in this window. <Link href="/admin/services">Create services</Link> first (you can repeat weekly).</Empty></div>
      ) : (
        <>
          <section className="card tint">
            <div className="spread">
              <div><strong>Plan the drafts, then publish.</strong> <span className="muted">Nobody is texted until a service is published.</span></div>
              <div className="row">
                <form action={autoFillAction}>
                  {drafts.map((s) => <input key={s.id} type="hidden" name="serviceIds" value={s.id} />)}
                  <input type="hidden" name="return" value={ret} />
                  <button className="btn secondary" disabled={!drafts.length}>Fill open slots automatically</button>
                </form>
                <form action={publishManyAction}>
                  {drafts.map((s) => <input key={s.id} type="hidden" name="serviceIds" value={s.id} />)}
                  <input type="hidden" name="return" value={ret} />
                  <ConfirmBtn kind="" message={`Publish ${drafts.length} draft service(s)? Everyone assigned will be texted to confirm.`}>Publish {drafts.length} draft{drafts.length === 1 ? "" : "s"}</ConfirmBtn>
                </form>
              </div>
            </div>
            <p className="hint" style={{ marginBottom: 0 }}>Auto-fill picks qualified people who are free that day, least-scheduled first, and avoids back-to-back weeks where it can. It only fills drafts.</p>
          </section>

          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            <div className="table-wrap">
              <table className="table board">
                <thead>
                  <tr>
                    <th style={{ minWidth: 150, position: "sticky", left: 0, zIndex: 2 }}>Position</th>
                    {shown.map((s) => (
                      <th key={s.id} style={{ minWidth: 190 }}>
                        <div className="row" style={{ flexWrap: "nowrap", gap: 10 }}>
                          <DateBlock date={s.startsAt} tz={tz} />
                          <div style={{ textTransform: "none", letterSpacing: 0 }}>
                            <Link href={`/admin/services/${s.id}`} style={{ color: "var(--ink)" }}>{s.name}</Link>
                            <div style={{ fontWeight: 500 }}>{fmtRange(s.startsAt, s.endsAt, tz)} · {s.publishedAt ? <span style={{ color: "var(--ok)" }}>Published</span> : "Draft"}</div>
                          </div>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td style={{ position: "sticky", left: 0, background: "#fff", zIndex: 1 }}><strong>{p.name}</strong><div className="hint">{p.team.name}</div></td>
                      {shown.map((s) => {
                        const c = cells.get(`${s.id}:${p.id}`)!;
                        const open = Math.max(0, c.need - c.people.length);
                        const can = canManageTeam(u, p.teamId);
                        return (
                          <td key={s.id} style={{ verticalAlign: "top", background: open && s.publishedAt ? "#fdf4f4" : undefined }}>
                            {c.people.map((x) => (
                              <div key={x.assignmentId} className="spread" style={{ flexWrap: "nowrap", marginBottom: 4 }}>
                                <span className="row" style={{ gap: 6, flexWrap: "nowrap" }}><span className={`slot ${s.publishedAt ? DOT[x.status] ?? "" : ""}`} title={s.publishedAt ? x.status : "Draft — not asked yet"} />{x.name}</span>
                                {can && (
                                  <form action={removeAssignmentAction}>
                                    <input type="hidden" name="id" value={x.assignmentId} /><input type="hidden" name="return" value={ret} />
                                    <ConfirmBtn kind="ghost sm" message={`Remove ${x.name} from ${p.name}?${s.publishedAt ? " They'll get a text." : ""}`}>✕</ConfirmBtn>
                                  </form>
                                )}
                              </div>
                            ))}
                            {Array.from({ length: open }).map((_, i) => (
                              can ? (
                                <form key={i} action={assignAction} className="row" style={{ flexWrap: "nowrap", marginBottom: 4 }}>
                                  <input type="hidden" name="serviceId" value={s.id} /><input type="hidden" name="positionId" value={p.id} /><input type="hidden" name="return" value={ret} />
                                  <select name="personId" defaultValue="" style={{ padding: "6px 8px", fontSize: 13.5 }} required>
                                    <option value="">{c.available.length ? "Open — pick…" : "No one free"}</option>
                                    {c.available.map((a) => <option key={a.id} value={a.id}>{a.firstName} {a.lastName}</option>)}
                                  </select>
                                  <button className="btn sm" disabled={!c.available.length}>Add</button>
                                </form>
                              ) : <div key={i} className="hint">Open</div>
                            ))}
                            {c.need === 0 && c.people.length === 0 && <span className="hint">—</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="hint">Legend: <span className="slot on" style={{ display: "inline-block" }} /> confirmed · <span className="slot pend" style={{ display: "inline-block" }} /> awaiting reply · <span className="slot out" style={{ display: "inline-block" }} /> looking for a backup · <span className="slot" style={{ display: "inline-block" }} /> on a draft (not asked yet). Change how many people a service needs on its own page.</p>
        </>
      )}
    </>
  );
}
