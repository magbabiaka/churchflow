import Link from "next/link";
import { db } from "@/lib/db";
import { canManageTeam, requireAdmin } from "@/lib/auth";
import { Avatar, Flash } from "@/components/ui";
import { saveGridAction } from "@/app/actions/admin";

// Who serves where: everyone × every position, one save.
export default async function Serving({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const onlyEmpty = sp.empty === "1";
  const teams = await db.team.findMany({
    where: { organizationId: u.organizationId, archivedAt: null, NOT: { name: "Beta Practice" } },
    include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } },
    orderBy: { sortOrder: "asc" },
  });
  const myTeams = teams.filter((t) => canManageTeam(u, t.id) && t.positions.length);
  const positions = myTeams.flatMap((t) => t.positions);
  const people = await db.person.findMany({
    where: { organizationId: u.organizationId, active: true, isTestBot: false },
    include: { qualifications: { where: { position: { archivedAt: null } } } },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const has = (p: (typeof people)[number], posId: string) => p.qualifications.some((q) => q.positionId === posId);
  const realQuals = (p: (typeof people)[number]) => p.qualifications.filter((q) => positions.some((x) => x.id === q.positionId)).length;
  const shown = people.filter((p) => !onlyEmpty || realQuals(p) === 0);
  const empties = people.filter((p) => realQuals(p) === 0).length;
  const ret = `/admin/serving${onlyEmpty ? "?empty=1" : ""}`;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Who serves where</h1>
          <p className="muted" style={{ margin: 0 }}>Tick every position each person is trained for. Only ticked people show up when scheduling, swapping or auto-filling.</p>
        </div>
        <div className="row">
          <Link className={`btn sm ${onlyEmpty ? "secondary" : ""}`} href="/admin/serving">Everyone ({people.length})</Link>
          <Link className={`btn sm ${onlyEmpty ? "" : "secondary"}`} href="/admin/serving?empty=1">No positions yet ({empties})</Link>
          <Link className="btn ghost sm" href="/admin/teams">Edit positions</Link>
        </div>
      </div>
      <Flash sp={sp} />
      <form action={saveGridAction}>
        <input type="hidden" name="return" value={ret} />
        {shown.map((p) => <input key={p.id} type="hidden" name="people" value={p.id} />)}
        {positions.map((p) => <input key={p.id} type="hidden" name="positions" value={p.id} />)}
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <div className="table-wrap" style={{ maxHeight: "70vh" }}>
            <table className="table grid-table">
              <thead>
                <tr>
                  <th rowSpan={2} style={{ position: "sticky", left: 0, top: 0, zIndex: 4, minWidth: 190, verticalAlign: "bottom" }}>Person</th>
                  {myTeams.map((t) => (
                    <th key={t.id} colSpan={t.positions.length} style={{ position: "sticky", top: 0, zIndex: 3, textAlign: "center", borderLeft: "2px solid var(--line)", color: "var(--navy)" }}>{t.name}</th>
                  ))}
                </tr>
                <tr>
                  {myTeams.flatMap((t) => t.positions.map((p, i) => (
                    <th key={p.id} style={{ position: "sticky", top: 37, zIndex: 3, borderLeft: i === 0 ? "2px solid var(--line)" : undefined, height: 132, verticalAlign: "bottom", padding: "6px 4px" }}>
                      <span style={{ writingMode: "vertical-rl", transform: "rotate(180deg)", whiteSpace: "nowrap", fontWeight: 620, color: "var(--ink)" }}>{p.name}</span>
                    </th>
                  )))}
                </tr>
              </thead>
              <tbody>
                {shown.map((person) => (
                  <tr key={person.id}>
                    <td style={{ position: "sticky", left: 0, background: "#fff", zIndex: 1 }}>
                      <div className="row" style={{ flexWrap: "nowrap", gap: 9 }}>
                        <Avatar p={person} />
                        <div><Link href={`/admin/people/${person.id}`}>{person.firstName} {person.lastName}</Link>{realQuals(person) === 0 && <div className="hint" style={{ color: "var(--warn)" }}>No positions</div>}</div>
                      </div>
                    </td>
                    {myTeams.flatMap((t) => t.positions.map((p, i) => (
                      <td key={p.id} style={{ textAlign: "center", padding: 6, borderLeft: i === 0 ? "2px solid var(--line)" : undefined }}>
                        <input type="checkbox" name="q" value={`${person.id}:${p.id}`} defaultChecked={has(person, p.id)} aria-label={`${person.firstName} ${person.lastName} – ${p.name}`} />
                      </td>
                    )))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="row" style={{ position: "sticky", bottom: 12, justifyContent: "flex-end" }}>
          <button className="btn" style={{ boxShadow: "var(--lift-strong)" }}>Save all changes</button>
        </div>
      </form>
    </>
  );
}
