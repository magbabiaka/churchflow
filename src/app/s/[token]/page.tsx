import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { buildRoster, diffRosters, verifyLineupToken, type Roster } from "@/lib/lineup";
import { fmtLong } from "@/lib/tz";

// Public "Today's Lineup" page from the link in lineup texts. Signed; expires 12h after the service.
export default async function PublicLineup({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const id = verifyLineupToken(token);
  if (!id) notFound();
  const s = await db.service.findUnique({ where: { id }, include: { organization: true, snapshots: { where: { kind: { not: "PUBLISHED" } }, orderBy: { sentAt: "desc" }, take: 2 } } });
  if (!s || s.startsAt.getTime() + 12 * 3600 * 1000 < Date.now()) notFound();
  const org = s.organization;
  const roster = await buildRoster(s.id);
  // Highlight what changed since the last lineup text before the most recent one.
  const base = (s.snapshots[1] ?? s.snapshots[0])?.roster as unknown as Roster | undefined;
  const changes = diffRosters(base ?? null, roster);
  const changed = new Set(changes.flatMap((c) => c.addedIds));
  const theme = { "--primary": org.primaryColor, "--tint": org.tintColor, "--accent": org.accentColor } as React.CSSProperties;
  return (
    <div style={theme}>
      <header className="topbar"><div className="topbar-inner"><span className="brand"><img src={org.iconUrl} alt="" /><span>{org.name}<small>Lineup</small></span></span></div></header>
      <main className="narrow">
        <h1>{s.name}</h1>
        <p className="muted">{fmtLong(s.startsAt, org.timezone)}</p>
        {changes.length > 0 && <div className="flash err"><strong>Changed:</strong> {changes.map((c) => c.text).join("; ")}</div>}
        <div className="card">
          <ul className="list">
            {roster.positions.map((p) => {
              const confirmed = p.people.filter((x) => x.status === "ACCEPTED");
              const open = Math.max(p.need, p.people.length) - confirmed.length;
              return (
                <li key={p.id}>
                  <div style={{ width: 150, fontWeight: 700 }}>{p.label}</div>
                  <div className="grow">
                    {confirmed.map((x, i) => <span key={x.id} className={changed.has(x.id) ? "changed" : ""}>{i ? ", " : ""}{x.name}{changed.has(x.id) ? "*" : ""}</span>)}
                    {!confirmed.length && <span className="muted">—</span>}
                  </div>
                  {open > 0 && <span className="badge red">{open} open</span>}
                </li>
              );
            })}
          </ul>
        </div>
        <p className="footer">ChurchFlow · Powered by LeadRushAI</p>
      </main>
    </div>
  );
}
