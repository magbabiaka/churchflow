import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { rotationInsights } from "@/lib/insights";
import { Avatar, Empty, Flash } from "@/components/ui";
import { approvePositionAction, dismissInsightAction, offerPositionAction } from "@/app/actions/admin";

const KIND: Record<string, [string, string]> = { trained: ["Already trained", "ok"], adjacent: ["Next skill", ""], team: ["Same team", "grey"] };

// Admin-only: who keeps getting the same role, and what they could try next.
export default async function Insights({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const days = [60, 120, 180].includes(Number(sp.days)) ? Number(sp.days) : 120;
  const { insights, thin, servicesStudied } = await rotationInsights(u.organizationId, { days, teamIds: u.role === "ORG_ADMIN" ? null : u.leadTeamIds });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Growth &amp; rotation</h1>
          <p className="muted" style={{ margin: 0 }}>Studied {servicesStudied} service{servicesStudied === 1 ? "" : "s"} from the last {days} days. Only admins see this page.</p>
        </div>
        <div className="row">{[60, 120, 180].map((d) => <Link key={d} className={`btn sm ${d === days ? "" : "secondary"}`} href={`/admin/insights?days=${d}`}>{d} days</Link>)}</div>
      </div>
      <Flash sp={sp} />

      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(280px,1fr)" }}>
        <section>
          <h2>Ready for something new <span className="badge plain">{insights.length}</span></h2>
          {insights.length === 0 ? (
            <div className="card"><Empty>Nobody is stuck in one role right now. As services are served, this fills in — it looks for people who served the same position in at least 70% of their dates, or 4 times in a row.</Empty></div>
          ) : insights.map((i) => (
            <article key={i.person.id} className="card">
              <div className="row" style={{ flexWrap: "nowrap" }}>
                <Avatar p={i.person} />
                <div className="grow">
                  <Link href={`/admin/people/${i.person.id}`}><strong style={{ fontSize: 16 }}>{i.person.firstName} {i.person.lastName}</strong></Link>
                  <div className="muted" style={{ fontSize: 14.5 }}>Served <strong>{i.topPosition}</strong> {i.topCount} of their last {i.total} times{i.streak >= 3 ? ` · ${i.streak} in a row` : ""}</div>
                </div>
                <div className="slots" aria-hidden>{Array.from({ length: Math.min(i.total, 10) }).map((_, k) => <span key={k} className={`slot ${k < Math.round((i.topCount / i.total) * Math.min(i.total, 10)) ? "pend" : "on"}`} />)}</div>
              </div>
              {i.suggestions.length === 0 ? <p className="hint" style={{ marginTop: 10 }}>No suggestions — every related position is already covered or hidden.</p> : (
                <ul className="list" style={{ marginTop: 8 }}>
                  {i.suggestions.map((s) => (
                    <li key={s.positionId}>
                      <div className="grow">
                        <strong>Try {s.name}</strong> <span className="hint">· {s.team}</span>
                        <div className="hint">{s.reason}</div>
                      </div>
                      <span className={`badge ${KIND[s.kind][1]}`}>{KIND[s.kind][0]}</span>
                      <div className="row">
                        {s.qualified ? (
                          <Link className="btn sm" href="/admin/schedule">Schedule them</Link>
                        ) : (
                          <>
                            <form action={offerPositionAction}><input type="hidden" name="personId" value={i.person.id} /><input type="hidden" name="positionId" value={s.positionId} />
                              <input type="hidden" name="message" value={`Hi ${i.person.firstName}, you've been doing a great job on ${i.topPosition}. Would you like to try ${s.name}? I can pair you with someone for a service or two so you can learn it. Let me know here.`} />
                              <button className="btn secondary sm">Offer</button></form>
                            <form action={approvePositionAction}><input type="hidden" name="personId" value={i.person.id} /><input type="hidden" name="positionId" value={s.positionId} /><button className="btn ghost sm">Approve now</button></form>
                          </>
                        )}
                        <form action={dismissInsightAction}><input type="hidden" name="personId" value={i.person.id} /><input type="hidden" name="positionId" value={s.positionId} /><button className="btn ghost sm" title="Hide this suggestion for 60 days">Not now</button></form>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </section>

        <section>
          <h2>Thin coverage</h2>
          <div className="card">
            {thin.length === 0 ? <Empty>Every position has at least 3 trained people.</Empty> : (
              <ul className="list">
                {thin.map((p) => (
                  <li key={p.id}>
                    <div className="grow"><strong>{p.name}</strong><div className="hint">{p.team}</div></div>
                    <span className={`badge ${p.trained === 0 ? "red" : "warn"}`}>{p.trained} trained</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint" style={{ marginTop: 10 }}>If only one or two people can do a job, one absence leaves it empty. Cross-train from the suggestions, or tick people in <Link href="/admin/serving">Who serves where</Link>.</p>
          </div>
          <div className="card tint">
            <strong>How auto-fill uses this</strong>
            <p className="hint" style={{ marginBottom: 0 }}>When filling drafts, the board now avoids giving someone the same role if they&apos;ve done it 3 of their last 4 times, as long as someone else qualified is free.</p>
          </div>
        </section>
      </div>
    </>
  );
}
