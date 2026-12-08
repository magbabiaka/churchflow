import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { activeRound, TASKS } from "@/lib/testing";
import { fmtDateOnly, localDate } from "@/lib/tz";
import { Empty, Flash } from "@/components/ui";
import { startTaskAction } from "@/app/actions/testing";

const LABEL: Record<string, [string, string]> = {
  PASS: ["Worked", "ok"], PROBLEM: ["Had a problem", "warn"], STUCK: ["Got stuck", "red"], SKIPPED: ["Skipped", "grey"], IN_PROGRESS: ["In progress", ""],
};

export default async function TestHome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser("/test");
  const round = await activeRound(u.organizationId);
  if (!round) return <main className="narrow"><div className="card"><Empty>There&apos;s no active test round right now.</Empty></div></main>;
  const tz = u.organization.timezone;
  const [responses, survey, bugs] = await Promise.all([
    db.testResponse.findMany({ where: { roundId: round.id, personId: u.id } }),
    db.testSurvey.findUnique({ where: { roundId_personId: { roundId: round.id, personId: u.id } } }),
    db.bugReport.count({ where: { roundId: round.id, personId: u.id } }),
  ]);
  const byKey = new Map(responses.map((r) => [r.taskKey, r]));
  const required = TASKS.filter((t) => !t.optional);
  const done = TASKS.filter((t) => byKey.get(t.key)?.submittedAt).length;
  const reqDone = required.filter((t) => byKey.get(t.key)?.submittedAt).length;
  const next = TASKS.find((t) => t.key === sp.next) ?? TASKS.find((t) => !byKey.get(t.key)?.submittedAt);
  const pct = Math.round((done / TASKS.length) * 100);

  return (
    <main className="narrow">
      <div className="page-head"><div><h1>Testing</h1><p className="muted" style={{ margin: 0 }}>{round.name} · ends {fmtDateOnly(localDate(round.endsAt, tz))}</p></div></div>
      <Flash sp={sp} />
      {sp.welcome && <div className="flash info">Welcome, {u.firstName}! You&apos;re signed in and have practice assignments. Start with the first task below. Practice services aren&apos;t real, so nothing you do here changes TKCA&apos;s actual schedule.</div>}

      <section className="card">
        <div className="spread"><strong>{done} of {TASKS.length} tasks done</strong><span className="muted">{reqDone}/{required.length} required</span></div>
        <div style={{ height: 10, background: "var(--tint)", borderRadius: 99, marginTop: 8, overflow: "hidden" }}><div style={{ width: `${pct}%`, height: "100%", background: "var(--primary)" }} /></div>
        <div className="row" style={{ marginTop: 14 }}>
          {next && !survey && (
            <form action={startTaskAction}><input type="hidden" name="task" value={next.key} /><button className="btn">{byKey.get(next.key) ? "Continue" : "Start"}: {next.title}</button></form>
          )}
          <Link className="btn secondary" href="/test/texts">My texts</Link>
          <Link className="btn secondary" href="/test/bug">Report a problem</Link>
          <Link className={`btn ${reqDone === required.length && !survey ? "" : "secondary"}`} href="/test/survey">{survey ? "Edit survey" : "Final survey"}</Link>
        </div>
        {bugs > 0 && <p className="hint" style={{ marginTop: 8 }}>You&apos;ve reported {bugs} problem{bugs > 1 ? "s" : ""}. Thank you!</p>}
      </section>

      <section className="card">
        <h2>Checklist</h2>
        <ol className="list" style={{ paddingLeft: 0 }}>
          {TASKS.map((t, i) => {
            const r = byKey.get(t.key);
            const [label, cls] = r ? (r.submittedAt ? LABEL[r.status] : LABEL.IN_PROGRESS) : ["Not started", "grey"];
            return (
              <li key={t.key}>
                <span className="avatar" style={{ width: 30, height: 30, fontSize: 13 }}>{i + 1}</span>
                <div className="grow">
                  <strong>{t.title}</strong>{t.optional && <span className="hint"> · optional</span>}
                  <div className="hint">{t.goal}</div>
                </div>
                <span className={`badge ${cls}`}>{label}</span>
                <form action={startTaskAction}><input type="hidden" name="task" value={t.key} /><button className="btn ghost sm">{r?.submittedAt ? "Redo" : "Open"}</button></form>
              </li>
            );
          })}
        </ol>
      </section>
    </main>
  );
}
