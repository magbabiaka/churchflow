import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { Avatar, Empty } from "@/components/ui";

// Directory: name, photo (initials for now), positions. Phone/email stay hidden.
export default async function Team({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const teams = await db.team.findMany({
    where: { organizationId: u.organizationId, archivedAt: null },
    include: { memberships: { where: { person: { active: true } }, include: { person: { include: { qualifications: { include: { position: true } } } } } } },
    orderBy: { sortOrder: "asc" },
  });
  const q = (sp.q ?? "").toLowerCase();
  // People added (e.g. from Planning Center) who haven't been put on a team yet still belong in the directory.
  const unplaced = (await db.person.findMany({
    where: { organizationId: u.organizationId, active: true, isTestBot: false, memberships: { none: {} } },
    orderBy: { firstName: "asc" },
  })).filter((p) => !q || `${p.firstName} ${p.lastName}`.toLowerCase().includes(q));
  return (
    <main className="narrow">
      <div className="page-head"><div><h1>Team</h1><p className="muted" style={{ margin: 0 }}>Tap someone to ask them to cover or trade.</p></div></div>
      <form className="field" action="/team"><input name="q" placeholder="Search by name or position" defaultValue={sp.q ?? ""} /></form>
      {teams.map((t) => {
        const members = t.memberships
          .map((m) => ({ ...m.person, isLead: m.isLead, positions: m.person.qualifications.filter((x) => x.position.teamId === t.id && !x.position.archivedAt).map((x) => x.position.name) }))
          .filter((p) => !q || `${p.firstName} ${p.lastName} ${p.positions.join(" ")}`.toLowerCase().includes(q))
          .sort((a, b) => a.firstName.localeCompare(b.firstName));
        if (!members.length && q) return null;
        return (
          <section className="card" key={t.id}>
            <h2>{t.name} <span className="badge grey">{members.length}</span></h2>
            {members.length === 0 ? <Empty>No members yet.</Empty> : (
              <ul className="list">
                {members.map((p) => (
                  <li key={p.id}>
                    <Avatar p={p} />
                    <div className="grow">
                      <Link href={`/team/${p.id}`}><strong>{p.firstName} {p.lastName}</strong></Link>
                      {p.isLead && <span className="badge" style={{ marginLeft: 6 }}>Lead</span>}
                      {p.id === u.id && <span className="badge grey" style={{ marginLeft: 6 }}>You</span>}
                      <div className="hint">{p.positions.join(" · ") || "No positions yet"}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {unplaced.length > 0 && (
        <section className="card">
          <h2>Not on a team yet <span className="badge grey">{unplaced.length}</span></h2>
          <p className="hint">Their team lead hasn&apos;t given them positions yet. You can still message them.</p>
          <ul className="list">
            {unplaced.map((p) => (
              <li key={p.id}>
                <Avatar p={p} />
                <div className="grow">
                  <Link href={`/team/${p.id}`}><strong>{p.firstName} {p.lastName}</strong></Link>
                  {p.id === u.id && <span className="badge grey" style={{ marginLeft: 6 }}>You</span>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
