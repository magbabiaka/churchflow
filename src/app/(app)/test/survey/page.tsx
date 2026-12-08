import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { activeRound, SURVEY } from "@/lib/testing";
import { Empty, Flash } from "@/components/ui";
import { surveyAction } from "@/app/actions/testing";

export default async function Survey({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser("/test/survey");
  const round = await activeRound(u.organizationId);
  if (!round) return <main className="narrow"><div className="card"><Empty>No active test round.</Empty></div></main>;
  const prev = await db.testSurvey.findUnique({ where: { roundId_personId: { roundId: round.id, personId: u.id } } });
  const a = (prev?.answers ?? {}) as Record<string, string | number | null>;
  return (
    <main className="narrow">
      <p><Link href="/test">← Checklist</Link></p>
      <div className="page-head"><div><h1>Final survey</h1><p className="muted" style={{ margin: 0 }}>About 2 minutes. Be honest — the critical answers help the most.</p></div></div>
      <Flash sp={sp} />
      <form action={surveyAction} className="card">
        {SURVEY.scale.map((s) => (
          <div className="field" key={s.key}>
            <label>{s.q}</label>
            <div className="row" style={{ alignItems: "center" }}>
              <span className="hint">{s.low}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="check" style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "6px 12px", margin: 0 }}>
                  <input type="radio" name={s.key} value={n} required defaultChecked={a[s.key] === n} /> {n}
                </label>
              ))}
              <span className="hint">{s.high}</span>
            </div>
          </div>
        ))}
        <div className="field">
          <label>{SURVEY.nps}</label>
          <div className="row">
            {Array.from({ length: 11 }, (_, n) => (
              <label key={n} className="check" style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "5px 9px", margin: 0 }}>
                <input type="radio" name="nps" value={n} required defaultChecked={a.nps === n} /> {n}
              </label>
            ))}
          </div>
        </div>
        <div className="field">
          <label>{SURVEY.choice.q}</label>
          {SURVEY.choice.options.map((o) => <label key={o} className="check"><input type="radio" name={SURVEY.choice.key} value={o} defaultChecked={a[SURVEY.choice.key] === o} /> {o}</label>)}
        </div>
        {SURVEY.text.map((t) => (
          <div className="field" key={t.key}><label>{t.q}</label><textarea name={t.key} defaultValue={(a[t.key] as string) ?? ""} /></div>
        ))}
        <button className="btn block">{prev ? "Update survey" : "Submit survey"}</button>
      </form>
    </main>
  );
}
