import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { canManageTeam, requireAdmin } from "@/lib/auth";
import { formatPhone } from "@/lib/util";
import { fmtDateOnly, fmtService } from "@/lib/tz";
import { Avatar, Flash, StatusBadge } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { invitePersonAction, saveMembershipAction, savePersonAction, setActiveAction } from "@/app/actions/admin";

const ROLES: [string, string, string][] = [
  ["VOLUNTEER", "Volunteer", "Self-service portal"],
  ["LEADERSHIP", "Leadership", "Gets day lineups, views schedules"],
  ["TEAM_LEAD", "Team Lead", "Schedules + messages the teams they lead"],
  ["TEAM_ADMIN", "Team Admin", "Team Lead + manages positions on their teams"],
  ["ORG_ADMIN", "Org Admin", "Everything, including roles and settings"],
];

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const p = await db.person.findFirst({
    where: { id, organizationId: u.organizationId },
    include: {
      memberships: true, qualifications: true, blockouts: true,
      assignments: { where: { service: { startsAt: { gt: new Date() } }, status: { not: "DECLINED" } }, include: { position: true, service: true }, orderBy: { service: { startsAt: "asc" } } },
    },
  });
  if (!p) notFound();
  const teams = await db.team.findMany({ where: { organizationId: u.organizationId, archivedAt: null }, include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } }, orderBy: { sortOrder: "asc" } });
  const memberOf = new Map(p.memberships.map((m) => [m.teamId, m]));
  const quals = new Set(p.qualifications.map((q) => q.positionId));

  return (
    <>
      <p><Link href="/admin/people">← People</Link></p>
      <div className="page-head">
        <div className="row"><Avatar p={p} lg /><div><h1 style={{ margin: 0 }}>{p.firstName} {p.lastName}</h1>
          <span className="muted">{formatPhone(p.phone) || "No phone"} · {p.email || "No email"}</span></div></div>
        <div className="row">
          <form action={invitePersonAction}><input type="hidden" name="id" value={p.id} /><button className="btn secondary">{p.passwordHash ? "Send sign-in link" : "Send invite"}</button></form>
        </div>
      </div>
      <Flash sp={sp} />
      <div className="grid two">
        <section className="card">
          <h2>Details &amp; role</h2>
          <form action={savePersonAction}>
            <input type="hidden" name="id" value={p.id} />
            <div className="fields">
              <div className="field"><label>First name</label><input name="firstName" defaultValue={p.firstName} required /></div>
              <div className="field"><label>Last name</label><input name="lastName" defaultValue={p.lastName} required /></div>
            </div>
            <div className="fields">
              <div className="field"><label>Mobile</label><input name="phone" defaultValue={formatPhone(p.phone)} /></div>
              <div className="field"><label>Email</label><input name="email" type="email" defaultValue={p.email ?? ""} /></div>
            </div>
            <div className="field"><label>Role</label>
              <select name="role" defaultValue={p.role} disabled={u.role !== "ORG_ADMIN"}>
                {ROLES.map(([k, l, d]) => <option key={k} value={k}>{l} — {d}</option>)}
              </select>
              {u.role !== "ORG_ADMIN" && <input type="hidden" name="role" value={p.role} />}
            </div>
            <div className="hint" style={{ marginBottom: 10 }}>SMS: {p.smsOptOutAt ? "opted out" : `on (${p.smsConsentSource ?? "consent on file"})`} · Last sign-in: {p.lastLoginAt ? fmtService(p.lastLoginAt, tz) : "never"}</div>
            <button className="btn">Save</button>
          </form>
          {u.role === "ORG_ADMIN" && p.id !== u.id && (
            <form action={setActiveAction} style={{ marginTop: 14 }}>
              <input type="hidden" name="id" value={p.id} /><input type="hidden" name="active" value={p.active ? "0" : "1"} />
              {p.active ? <ConfirmBtn message={`Deactivate ${p.firstName}? They won't be able to sign in or be scheduled.`}>Deactivate</ConfirmBtn> : <button className="btn secondary sm">Reactivate</button>}
            </form>
          )}
        </section>

        <section className="card">
          <h2>Teams &amp; positions</h2>
          <form action={saveMembershipAction}>
            <input type="hidden" name="personId" value={p.id} />
            {teams.filter((t) => canManageTeam(u, t.id)).map((t) => (
              <div key={t.id} style={{ marginBottom: 14 }}>
                <div className="row">
                  <label className="check" style={{ fontWeight: 700 }}><input type="checkbox" name="member" value={t.id} defaultChecked={memberOf.has(t.id)} /> {t.name}</label>
                  {u.role === "ORG_ADMIN" && <label className="check" style={{ marginLeft: "auto" }}><input type="checkbox" name="lead" value={t.id} defaultChecked={memberOf.get(t.id)?.isLead} /> Leads this team</label>}
                </div>
                <div className="check-grid" style={{ paddingLeft: 24 }}>
                  {t.positions.map((pos) => <label key={pos.id} className="check"><input type="checkbox" name="qual" value={pos.id} defaultChecked={quals.has(pos.id)} /> {pos.name}</label>)}
                </div>
              </div>
            ))}
            <button className="btn">Save teams &amp; positions</button>
          </form>
        </section>

        <section className="card">
          <h2>Upcoming</h2>
          {p.assignments.length === 0 ? <p className="muted">Not scheduled.</p> : (
            <ul className="list">{p.assignments.map((a) => <li key={a.id}><div className="grow"><Link href={`/admin/services/${a.serviceId}`}>{a.position.name}</Link> – {fmtService(a.service.startsAt, tz)}</div><StatusBadge status={a.declineRequestedAt ? "DECLINING" : a.status} /></li>)}</ul>
          )}
        </section>
        <section className="card">
          <h2>Time off</h2>
          {p.blockouts.length === 0 ? <p className="muted">None.</p> : (
            <ul className="list">{p.blockouts.map((b) => <li key={b.id}><div className="grow">{b.weekday !== null ? `Repeats on day ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][b.weekday]}${b.nthWeek ? ` (week ${b.nthWeek})` : ""}` : `${fmtDateOnly(b.startDate!)}${b.endDate && b.endDate !== b.startDate ? " – " + fmtDateOnly(b.endDate) : ""}`}{b.note && <div className="hint">{b.note}</div>}</div></li>)}</ul>
          )}
        </section>
      </div>
    </>
  );
}
