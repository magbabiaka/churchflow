import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { isAdmin, requireUser } from "@/lib/auth";
import { availableFor } from "@/lib/engine";
import { buildRoster } from "@/lib/lineup";
import { fmtLong, localDate } from "@/lib/tz";
import { blockoutCovers } from "@/lib/engine";
import { DateBlock, StatusBadge } from "@/components/ui";
import { fmtRange } from "@/lib/series";

// Service Day: who's serving, who's pending, open slots, and who's available.
export default async function ServiceDay({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser();
  const org = u.organization;
  const s = await db.service.findFirst({ where: { id, organizationId: org.id } });
  if (!s) notFound();
  const roster = await buildRoster(s.id);
  const dateStr = localDate(s.startsAt, org.timezone);

  const rows = await Promise.all(roster.positions.map(async (p) => {
    const onRoster = p.people.map((x) => x.id);
    const available = await availableFor(p.id, s, org, onRoster);
    const quals = await db.qualification.findMany({ where: { positionId: p.id, person: { active: true, id: { notIn: onRoster } } }, include: { person: { include: { blockouts: true } } } });
    const unavailable = quals.filter((q) => !available.find((a) => a.id === q.personId)).length;
    const open = Math.max(0, p.need - p.people.length);
    const anyTimeOff = quals.some((q) => q.person.blockouts.some((b) => blockoutCovers(b, dateStr)));
    return { p, available, unavailable, open, anyTimeOff };
  }));

  return (
    <main>
      <div className="page-head">
        <div className="row" style={{ gap: 14 }}>
          <DateBlock date={s.startsAt} tz={org.timezone} />
          <div>
            <h1>{s.name}</h1>
            <p className="muted" style={{ margin: 0 }}>{fmtLong(s.startsAt, org.timezone).replace(/ at .*$/, "")} · {fmtRange(s.startsAt, s.endsAt, org.timezone)}{s.location ? ` · ${s.location}` : ""}</p>
          </div>
        </div>
        {isAdmin(u) && <Link className="btn secondary" href={`/admin/services/${s.id}`}>Manage roster</Link>}
      </div>
      {s.notes && <div className="card tint" style={{ whiteSpace: "pre-wrap" }}>{s.notes}</div>}
      <div className="legend hint" aria-label="What the coloured squares mean">
        <span><span className="slot on" /> Confirmed</span>
        <span><span className="slot pend" /> Waiting for a reply</span>
        <span><span className="slot out" /> Can&apos;t make it (finding cover)</span>
        <span><span className="slot" /> Open spot</span>
        <span>Everyone listed under a position is serving. There are no backups.</span>
      </div>
      {!s.publishedAt && <div className="flash info">This schedule hasn&apos;t been published yet — it may still change.</div>}
      <div className="grid two">
        {rows.map(({ p, available, unavailable, open }) => (
          <section className="card" key={p.id}>
            <div className="spread">
              <div>
                <h2 style={{ margin: 0 }}>{p.label}</h2>
                <div className="hint">{p.need ? `${p.need} needed` : "Not requested"} · {p.people.length} serving</div>
              </div>
              <span className="row" style={{ gap: 8 }}>
                <span className="slots" role="img" aria-label={`${p.people.filter((x) => x.status === "ACCEPTED").length} confirmed, ${p.people.filter((x) => x.status === "PENDING").length} waiting, ${open} open`}>
                  {p.people.map((x) => <span key={x.id} title={`${x.name}: ${x.status === "ACCEPTED" ? "confirmed" : x.status === "DECLINING" ? "can't make it" : "waiting for a reply"}`} className={`slot ${x.status === "ACCEPTED" ? "on" : x.status === "DECLINING" ? "out" : "pend"}`} />)}
                  {Array.from({ length: open }).map((_, i) => <span key={i} title="Open spot" className="slot" />)}
                </span>
                {open > 0 && <span className="badge red">{open} open</span>}
              </span>
            </div>
            <ul className="list">
              {p.people.map((x) => (
                <li key={x.id}><div className="grow">{x.name}{x.id === u.id && <span className="badge" style={{ marginLeft: 6 }}>You</span>}{x.bot && <span className="badge grey" style={{ marginLeft: 6 }}>Test bot</span>}</div><StatusBadge status={x.status} /></li>
              ))}
              {Array.from({ length: open }).map((_, i) => (
                <li key={`open-${i}`}><div className="grow muted">Open spot</div></li>
              ))}
            </ul>
            <div style={{ marginTop: 10 }}>
              <div className="hint" style={{ fontWeight: 600 }}>Available ({available.length})</div>
              <div className="muted" style={{ fontSize: 14 }}>{available.length ? available.map((a) => /^[A-Za-z]/.test(a.lastName) ? `${a.firstName} ${a.lastName[0]}.` : `${a.firstName} ${a.lastName}`).join(", ") : "No one else free"}</div>
              {unavailable > 0 && <div className="hint">{unavailable} unavailable</div>}
            </div>
          </section>
        ))}
      </div>
      {rows.length === 0 && <div className="card"><p className="muted">No positions set up for this service yet.</p></div>}
    </main>
  );
}
