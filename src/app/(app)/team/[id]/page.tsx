import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { checkEligible } from "@/lib/engine";
import { fmtService } from "@/lib/tz";
import { Avatar, Empty, Flash } from "@/components/ui";
import { proposeTradeAction, requestCoverAction } from "@/app/actions/volunteer";
import { startConversationAction } from "@/app/actions/chat";

export default async function Member({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const u = await requireUser();
  const org = u.organization;
  const tz = org.timezone;
  const p = await db.person.findFirst({
    where: { id, organizationId: org.id, active: true },
    include: { qualifications: { include: { position: { include: { team: true } } } }, memberships: { include: { team: true } } },
  });
  if (!p) notFound();
  const now = new Date();
  const include = { position: true, service: true } as const;
  const [mine, theirs] = await Promise.all([
    db.assignment.findMany({ where: { personId: u.id, status: { not: "DECLINED" }, service: { startsAt: { gt: now } } }, include, orderBy: { service: { startsAt: "asc" } } }),
    db.assignment.findMany({ where: { personId: p.id, status: { not: "DECLINED" }, service: { startsAt: { gt: now } } }, include, orderBy: { service: { startsAt: "asc" } } }),
  ]);
  const self = p.id === u.id;

  // Which of my dates could they cover? Which trades are valid both ways?
  const coverable = self ? [] : (await Promise.all(mine.map(async (a) => ({ a, e: await checkEligible(p, a.positionId, a.service, org) })))).filter((x) => x.e.ok).map((x) => x.a);
  const trades: { mine: typeof mine[number]; theirs: typeof theirs[number] }[] = [];
  if (!self) {
    const me = await db.person.findUniqueOrThrow({ where: { id: u.id } });
    for (const m of mine) for (const t of theirs) {
      const ex = [m.id, t.id];
      const [x, y] = await Promise.all([checkEligible(p, m.positionId, m.service, org, ex), checkEligible(me, t.positionId, t.service, org, ex)]);
      if (x.ok && y.ok) trades.push({ mine: m, theirs: t });
    }
  }

  return (
    <main className="narrow">
      <p><Link href="/team">← Team</Link></p>
      <Flash sp={sp} />
      <div className="card">
        <div className="row"><Avatar p={p} lg /><div><h1 style={{ margin: 0 }}>{p.firstName} {p.lastName}</h1>
          <div className="muted">{p.memberships.map((m) => m.team.name + (m.isLead ? " (Lead)" : "")).join(" · ")}</div></div></div>
        <div style={{ marginTop: 12 }}>{p.qualifications.filter((q) => !q.position.archivedAt).map((q) => <span key={q.id} className="badge" style={{ marginRight: 6 }}>{q.position.name}</span>)}</div>
        {!self && <form action={startConversationAction} style={{ marginTop: 12 }}><input type="hidden" name="personId" value={p.id} /><button className="btn secondary sm">Message {p.firstName}</button></form>}
        <p className="hint" style={{ marginTop: 10, marginBottom: 0 }}>Contact details are private. Message {p.firstName} here, or send a cover/trade request below.</p>
      </div>

      {!self && (
        <>
          <section className="card">
            <h2>Ask {p.firstName} to cover</h2>
            {coverable.length === 0 ? <Empty>{mine.length ? `${p.firstName} isn't qualified or free for any of your dates.` : "You don't have any upcoming dates."}</Empty> : (
              <ul className="list">
                {coverable.map((a) => (
                  <li key={a.id}>
                    <div className="grow"><strong>{a.position.name}</strong> – {fmtService(a.service.startsAt, tz)}</div>
                    <form action={requestCoverAction}>
                      <input type="hidden" name="assignmentId" value={a.id} />
                      <input type="hidden" name="targetPersonId" value={p.id} />
                      <input type="hidden" name="return" value={`/team/${p.id}`} />
                      <button className="btn sm">Ask to cover</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card">
            <h2>Propose a trade</h2>
            {trades.length === 0 ? <Empty>No valid trades right now — you&apos;d each need to be qualified and free for the other&apos;s date.</Empty> : (
              <ul className="list">
                {trades.map(({ mine: m, theirs: t }) => (
                  <li key={m.id + t.id}>
                    <div className="grow">You take <strong>{t.position.name}</strong> {fmtService(t.service.startsAt, tz)}<br /><span className="muted">{p.firstName} takes your {m.position.name} {fmtService(m.service.startsAt, tz)}</span></div>
                    <form action={proposeTradeAction}>
                      <input type="hidden" name="myAssignmentId" value={m.id} />
                      <input type="hidden" name="theirAssignmentId" value={t.id} />
                      <input type="hidden" name="return" value={`/team/${p.id}`} />
                      <button className="btn secondary sm">Propose trade</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
