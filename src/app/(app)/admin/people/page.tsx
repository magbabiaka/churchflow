import Link from "next/link";
import { db } from "@/lib/db";
import { requireAdmin, canManageTeam } from "@/lib/auth";
import { formatPhone } from "@/lib/util";
import { Avatar, Flash } from "@/components/ui";
import { inviteAllAction, savePersonAction } from "@/app/actions/admin";

const ROLE_LABEL: Record<string, string> = { ORG_ADMIN: "Org Admin", TEAM_ADMIN: "Team Admin", TEAM_LEAD: "Team Lead", LEADERSHIP: "Leadership", VOLUNTEER: "Volunteer" };

export default async function People({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const [people, teams] = await Promise.all([
    db.person.findMany({ where: { organizationId: u.organizationId }, include: { memberships: { include: { team: true } } }, orderBy: [{ active: "desc" }, { firstName: "asc" }] }),
    db.team.findMany({ where: { organizationId: u.organizationId, archivedAt: null }, orderBy: { sortOrder: "asc" } }),
  ]);
  const q = (sp.q ?? "").toLowerCase();
  const shown = people.filter((p) => !q || `${p.firstName} ${p.lastName} ${p.phone ?? ""} ${p.email ?? ""}`.toLowerCase().includes(q));
  return (
    <>
      <div className="page-head"><h1>People</h1>
        <form action={inviteAllAction}><button className="btn secondary">Invite everyone who hasn&apos;t signed in</button></form></div>
      <Flash sp={sp} />
      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(280px,1fr)" }}>
        <section className="card">
          <form action="/admin/people" className="field"><input name="q" placeholder="Search people" defaultValue={sp.q ?? ""} /></form>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Teams</th><th>Role</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
                    <td><div className="row" style={{ flexWrap: "nowrap" }}><Avatar p={p} /><div><Link href={`/admin/people/${p.id}`}><strong>{p.firstName} {p.lastName}</strong></Link><div className="hint">{formatPhone(p.phone) || p.email || "No contact info"}</div></div></div></td>
                    <td>{p.memberships.map((m) => m.team.name + (m.isLead ? " ★" : "")).join(", ") || <span className="muted">—</span>}</td>
                    <td>{ROLE_LABEL[p.role]}</td>
                    <td>{!p.active ? <span className="badge grey">Inactive</span> : p.passwordHash ? <span className="badge ok">Signed up</span> : <span className="badge warn">Not signed in</span>}{p.smsOptOutAt && <span className="badge red" style={{ marginLeft: 4 }}>SMS off</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card">
          <h2>Add a person</h2>
          <form action={savePersonAction}>
            <div className="field"><label>First name</label><input name="firstName" required /></div>
            <div className="field"><label>Last name</label><input name="lastName" required /></div>
            <div className="field"><label>Mobile</label><input name="phone" type="tel" placeholder="(404) 555-0123" /></div>
            <div className="field"><label>Email (optional)</label><input name="email" type="email" /></div>
            <div className="field"><label>Role</label>
              <select name="role" defaultValue="VOLUNTEER">
                {Object.entries(ROLE_LABEL).filter(([k]) => u.role === "ORG_ADMIN" || ["VOLUNTEER", "TEAM_LEAD"].includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="field"><label>Teams</label>
              {teams.filter((t) => canManageTeam(u, t.id)).map((t) => <label key={t.id} className="check"><input type="checkbox" name="teamIds" value={t.id} /> {t.name}</label>)}
            </div>
            <label className="check"><input type="checkbox" name="invite" defaultChecked /> Send them a sign-in link now</label>
            <button className="btn block" style={{ marginTop: 8 }}>Add person</button>
          </form>
        </section>
      </div>
    </>
  );
}
