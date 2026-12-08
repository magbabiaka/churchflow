import { db } from "@/lib/db";
import { canConfigureTeam, requireAdmin } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { archiveTeamAction, deleteTeamAction, reassignPositionAction, removePositionAction, savePositionAction, saveTeamAction } from "@/app/actions/admin";

export default async function Teams({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const teams = await db.team.findMany({
    where: { organizationId: u.organizationId },
    include: {
      positions: { orderBy: { sortOrder: "asc" }, include: { _count: { select: { qualifications: true, assignments: true } } } },
      _count: { select: { memberships: true } },
    },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { sortOrder: "asc" }],
  });
  const active = teams.filter((t) => !t.archivedAt);
  const archived = teams.filter((t) => t.archivedAt);
  const reassign = sp.reassign ? teams.flatMap((t) => t.positions).find((p) => p.id === sp.reassign) : null;
  const allActivePositions = active.flatMap((t) => t.positions.filter((p) => !p.archivedAt && p.id !== sp.reassign).map((p) => ({ ...p, teamName: t.name })));

  return (
    <>
      <div className="page-head"><div><h1>Teams &amp; positions</h1><p className="muted" style={{ margin: 0 }}>Add, rename or remove positions and set how many people each needs by default. To choose who can serve in each, use <a href="/admin/serving">Who serves where</a>.</p></div></div>
      <Flash sp={sp} />

      {reassign && (
        <section className="card alert">
          <h2>Move upcoming assignments off {reassign.name}</h2>
          <form action={reassignPositionAction} className="row">
            <input type="hidden" name="fromPositionId" value={reassign.id} />
            <select name="toPositionId" style={{ maxWidth: 320 }} required>
              <option value="">Move them to…</option>
              {allActivePositions.map((p) => <option key={p.id} value={p.id}>{p.teamName} › {p.name}</option>)}
            </select>
            <button className="btn">Move assignments</button>
          </form>
        </section>
      )}

      {active.map((t) => {
        const editable = canConfigureTeam(u, t.id);
        return (
          <section className="card" key={t.id}>
            <div className="spread">
              {editable ? (
                <form action={saveTeamAction} className="row" style={{ flex: 1 }}>
                  <input type="hidden" name="id" value={t.id} />
                  <input name="name" defaultValue={t.name} style={{ maxWidth: 260, fontWeight: 700 }} />
                  <button className="btn ghost sm">Rename</button>
                </form>
              ) : <h2>{t.name}</h2>}
              <span className="badge grey">{t._count.memberships} members</span>
              {u.role === "ORG_ADMIN" && (
                <form action={archiveTeamAction}><input type="hidden" name="id" value={t.id} /><ConfirmBtn message={`Archive ${t.name}? It's hidden from scheduling; history is kept.`}>Archive team</ConfirmBtn></form>
              )}
            </div>
            <div className="table-wrap">
              <table className="table" style={{ marginTop: 10 }}>
                <thead><tr><th>Position</th><th>Default slots</th><th>Qualified</th><th></th></tr></thead>
                <tbody>
                  {t.positions.map((p) => (
                    <tr key={p.id} style={{ opacity: p.archivedAt ? 0.5 : 1 }}>
                      <td colSpan={editable && !p.archivedAt ? 2 : 1}>
                        {editable && !p.archivedAt ? (
                          <form action={savePositionAction} className="row" style={{ flexWrap: "nowrap" }}>
                            <input type="hidden" name="id" value={p.id} /><input type="hidden" name="teamId" value={t.id} />
                            <input name="name" defaultValue={p.name} style={{ maxWidth: 200 }} />
                            <input name="slots" type="number" min={1} max={20} defaultValue={p.slotsPerService} style={{ width: 72 }} />
                            <button className="btn ghost sm">Save</button>
                          </form>
                        ) : <>{p.name} {p.archivedAt && <span className="badge grey">Archived</span>}</>}
                      </td>
                      {!(editable && !p.archivedAt) && <td>{p.slotsPerService}</td>}
                      <td>{p._count.qualifications}</td>
                      <td style={{ textAlign: "right" }}>
                        {editable && (
                          <form action={removePositionAction}>
                            <input type="hidden" name="id" value={p.id} />
                            {p.archivedAt ? <button className="btn ghost sm" name="restore" value="1">Restore</button> : (
                              <ConfirmBtn message={p._count.assignments ? `${p.name} has serving history, so it will be archived (kept for records). Continue?` : `Delete ${p.name}? It has never been used.`}>
                                {p._count.assignments ? "Archive" : "Delete"}
                              </ConfirmBtn>
                            )}
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {editable && (
              <form action={savePositionAction} className="row" style={{ marginTop: 10 }}>
                <input type="hidden" name="teamId" value={t.id} />
                <input name="name" placeholder="New position (e.g. ProPresenter)" style={{ maxWidth: 260 }} required />
                <input name="slots" type="number" min={1} max={20} defaultValue={1} style={{ width: 72 }} title="Default slots per service" />
                <button className="btn secondary sm">+ Add position</button>
              </form>
            )}
          </section>
        );
      })}

      {u.role === "ORG_ADMIN" && (
        <section className="card">
          <h2>New team</h2>
          <form action={saveTeamAction} className="row"><input name="name" placeholder="Team name" style={{ maxWidth: 300 }} required /><button className="btn">Create team</button></form>
        </section>
      )}

      {archived.length > 0 && (
        <section className="card">
          <h2>Archived teams</h2>
          <p className="muted">Planning Center had these as separate teams with no members. Restore any you actually use.</p>
          <ul className="list">
            {archived.map((t) => (
              <li key={t.id}>
                <div className="grow"><strong>{t.name}</strong><div className="hint">{t.positions.map((p) => p.name).join(", ")}</div></div>
                {u.role === "ORG_ADMIN" && (
                  <div className="row">
                    <form action={archiveTeamAction}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="restore" value="1" /><button className="btn secondary sm">Restore</button></form>
                    <form action={deleteTeamAction}><input type="hidden" name="id" value={t.id} /><ConfirmBtn message={`Delete ${t.name} and its positions permanently?`}>Delete</ConfirmBtn></form>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
