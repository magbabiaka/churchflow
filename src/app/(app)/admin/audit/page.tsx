import { db } from "@/lib/db";
import { requireOrgAdmin } from "@/lib/auth";
import { fmtShort } from "@/lib/tz";

export default async function Audit() {
  const u = await requireOrgAdmin();
  const [logs, people] = await Promise.all([
    db.auditLog.findMany({ where: { organizationId: u.organizationId }, orderBy: { createdAt: "desc" }, take: 200 }),
    db.person.findMany({ where: { organizationId: u.organizationId }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const names = new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
  return (
    <>
      <div className="page-head"><h1>Audit log</h1></div>
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtShort(l.createdAt, u.organization.timezone)}</td>
                  <td>{l.actorId ? names.get(l.actorId) ?? "—" : "System"}</td>
                  <td><span className="kbd">{l.action}</span></td>
                  <td className="hint" style={{ maxWidth: 460, wordBreak: "break-word" }}>{l.detail ? JSON.stringify(l.detail) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
