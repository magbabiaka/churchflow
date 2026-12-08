import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { activeRound, TASKS } from "@/lib/testing";
import { Flash } from "@/components/ui";
import { finishTaskAction } from "@/app/actions/testing";

export default async function TaskPage({ params, searchParams }: { params: Promise<{ task: string }>; searchParams: Promise<Record<string, string>> }) {
  const { task } = await params;
  const sp = await searchParams;
  const t = TASKS.find((x) => x.key === task);
  if (!t) notFound();
  const u = await requireUser(`/test/${task}`);
  const round = await activeRound(u.organizationId);
  if (!round) notFound();
  // Opening a task starts its timer (if it wasn't started from the checklist).
  const r = (await db.testResponse.findUnique({ where: { roundId_personId_taskKey: { roundId: round.id, personId: u.id, taskKey: t.key } } }))
    ?? (await db.testResponse.create({ data: { roundId: round.id, personId: u.id, taskKey: t.key, status: "IN_PROGRESS" } }));
  const n = TASKS.indexOf(t) + 1;

  return (
    <main className="narrow">
      <p><Link href="/test">← Checklist</Link></p>
      <Flash sp={sp} />
      <section className="card">
        <p className="muted" style={{ margin: 0 }}>Task {n} of {TASKS.length}{t.optional ? " · optional" : ""}</p>
        <h1>{t.title}</h1>
        <p>{t.goal}</p>
        <h3>Try this</h3>
        <ol style={{ paddingLeft: 20, marginTop: 4 }}>{t.steps.map((s) => <li key={s} style={{ marginBottom: 4 }}>{s}</li>)}</ol>
        <div className="card tint" style={{ marginBottom: 0 }}><strong>What should happen:</strong> {t.expect}</div>
        <p className="hint" style={{ marginTop: 10 }}>Use the tabs at the bottom to do the task, then come back here (Testing button) to answer. Your time on this task is recorded automatically.</p>
      </section>

      <form action={finishTaskAction} className="card">
        <input type="hidden" name="task" value={t.key} />
        <h2>How did it go?</h2>
        <div className="field">
          {[["PASS", "It worked as expected"], ["PROBLEM", "It worked, but something was off or confusing"], ["STUCK", "I couldn't finish it"], ["SKIPPED", "I skipped this one"]].map(([v, l]) => (
            <label key={v} className="check"><input type="radio" name="status" value={v} required defaultChecked={r?.status === v} /> {l}</label>
          ))}
        </div>
        <div className="field">
          <label>How easy was it? (1 = very hard, 5 = very easy)</label>
          <div className="row">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className="check" style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "8px 14px", margin: 0 }}>
                <input type="radio" name="ease" value={n} defaultChecked={r?.ease === n} /> {n}
              </label>
            ))}
          </div>
        </div>
        <div className="field"><label>What happened? (required if something went wrong)</label><textarea name="comment" defaultValue={r?.comment ?? ""} placeholder="What did you expect, and what happened instead?" /></div>
        <button className="btn block">Save &amp; next task</button>
      </form>
    </main>
  );
}
