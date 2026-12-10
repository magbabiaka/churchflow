import Link from "next/link";
import { db } from "@/lib/db";
import { requireOrgAdmin } from "@/lib/auth";
import { buildReport } from "@/lib/testing-report";
import { fmtDateOnly, fmtService, fmtShort, localDate, addDays } from "@/lib/tz";
import { appUrl } from "@/lib/util";
import { Empty, Flash } from "@/components/ui";
import { CopyLink } from "@/components/CopyLink";
import { bugStatusAction, createRoundAction, sendPracticeLineupAction, updateRoundAction } from "@/app/actions/testing";

const fmtDur = (s: number | null) => (s === null ? "—" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
const SEV: Record<string, string> = { BLOCKER: "red", ANNOYING: "warn", COSMETIC: "grey", IDEA: "" };

export default async function Testing({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireOrgAdmin();
  const tz = u.organization.timezone;
  const round = await db.testRound.findFirst({ where: { organizationId: u.organizationId }, orderBy: { createdAt: "desc" } });
  const today = localDate(new Date(), tz);

  if (!round) {
    return (
      <>
        <div className="page-head"><h1>Beta testing</h1></div>
        <Flash sp={sp} />
        <form action={createRoundAction} className="card" style={{ maxWidth: 560 }}>
          <h2>Start a test round</h2>
          <p className="muted">This creates one shareable sign-up link, a <strong>Beta Practice</strong> team, 3 Saturday practice services and a Practice Bot, so testers can try every feature without touching real TKCA schedules.</p>
          <div className="field"><label>Round name</label><input name="name" defaultValue="TKCA Tech beta — round 1" /></div>
          <div className="fields">
            <div className="field"><label>Starts</label><input type="date" name="startDate" defaultValue={today} required /></div>
            <div className="field"><label>Ends</label><input type="date" name="endDate" defaultValue={addDays(today, 14)} required /></div>
          </div>
          <button className="btn">Create round &amp; link</button>
        </form>
      </>
    );
  }

  const r = await buildReport(round.id);
  const practice = await db.service.findMany({ where: { organizationId: u.organizationId, isPractice: true, startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } });
  const link = appUrl(`/join/${round.joinCode}`);

  return (
    <>
      <div className="page-head">
        <div><h1>Beta testing</h1><p className="muted" style={{ margin: 0 }}>{round.name} · {fmtDateOnly(localDate(round.startsAt, tz))} – {fmtDateOnly(localDate(round.endsAt, tz))} {round.active ? <span className="badge ok">Open</span> : <span className="badge grey">Closed</span>}</p></div>
        <div className="row">
          <a className="btn secondary sm" href="/api/testing/export?format=json">Export all (JSON)</a>
          <a className="btn secondary sm" href="/api/testing/export?format=responses.csv">Tasks CSV</a>
          <a className="btn secondary sm" href="/api/testing/export?format=surveys.csv">Survey CSV</a>
          <a className="btn secondary sm" href="/api/testing/export?format=bugs.csv">Bugs CSV</a>
          <Link className="btn sm" href="/admin/testing/finish">Finish the beta</Link>
        </div>
      </div>
      <Flash sp={sp} />

      <section className="card">
        <h2>Share this link with testers</h2>
        <CopyLink url={link} />
        <p className="hint" style={{ marginTop: 8 }}>Anyone with the link can sign up as a tester while the round is open. They get practice assignments, a guided checklist, and a final survey. Answers, timing and device are recorded automatically.</p>
        <details style={{ marginTop: 6 }}><summary>Edit round</summary>
          <form action={updateRoundAction} style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={round.id} />
            <div className="fields">
              <div className="field"><label>Name</label><input name="name" defaultValue={round.name} /></div>
              <div className="field"><label>Starts</label><input type="date" name="startDate" defaultValue={localDate(round.startsAt, tz)} /></div>
              <div className="field"><label>Ends</label><input type="date" name="endDate" defaultValue={localDate(round.endsAt, tz)} /></div>
            </div>
            <label className="check"><input type="checkbox" name="active" defaultChecked={round.active} /> Round open (link accepts sign-ups)</label>
            <button className="btn sm" style={{ marginTop: 8 }}>Save</button>
          </form>
        </details>
      </section>

      <div className="grid three" style={{ marginBottom: 14 }}>
        <div className="card"><div className="stat">{r.summary.testers}</div><div className="muted">Testers joined</div></div>
        <div className="card"><div className="stat">{r.summary.finishedRequired}</div><div className="muted">Finished all required tasks</div></div>
        <div className="card"><div className="stat">{r.summary.surveys}</div><div className="muted">Surveys in</div></div>
        <div className="card"><div className={`stat ${r.summary.blockers ? "red" : ""}`}>{r.summary.openBugs}</div><div className="muted">Open problems · {r.summary.blockers} blocker{r.summary.blockers === 1 ? "" : "s"}</div></div>
        <div className="card"><div className="stat">{r.survey.nps ?? "—"}</div><div className="muted">NPS ({r.survey.npsResponses} answers)</div></div>
      </div>

      <section className="card">
        <h2>Results by task</h2>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Task</th><th>Answers</th><th>Worked</th><th>Problem</th><th>Stuck</th><th>Skipped</th><th>Pass rate</th><th>Ease (1–5)</th><th>Median time</th></tr></thead>
          <tbody>{r.tasks.map((t) => (
            <tr key={t.key}>
              <td><strong>{t.title}</strong>{t.optional && <span className="hint"> · optional</span>}</td>
              <td>{t.responses}</td><td>{t.pass}</td><td>{t.problem || ""}</td><td style={{ color: t.stuck ? "var(--accent)" : undefined, fontWeight: t.stuck ? 700 : 400 }}>{t.stuck || ""}</td><td>{t.skipped || ""}</td>
              <td>{t.passRate === null ? "—" : <span className={`badge ${t.passRate >= 80 ? "ok" : t.passRate >= 50 ? "warn" : "red"}`}>{t.passRate}%</span>}</td>
              <td>{t.avgEase ?? "—"}</td><td>{fmtDur(t.medianSec)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Testers</h2>
          {r.testers.length === 0 ? <Empty>No one has joined yet. Share the link above.</Empty> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Name</th><th>Tasks</th><th>Survey</th><th>Last active</th></tr></thead>
              <tbody>{r.testers.map((t) => (
                <tr key={t.id}><td><Link href={`/admin/people/${t.id}`}>{t.name}</Link><div className="hint">{t.device ?? ""}</div></td>
                  <td>{t.done}/{r.tasks.length}{t.problems ? <span className="badge warn" style={{ marginLeft: 4 }}>{t.problems} issue{t.problems > 1 ? "s" : ""}</span> : null}</td>
                  <td>{t.survey ? "✓" : "—"}</td><td>{fmtShort(t.lastActivity, tz)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
        <section className="card">
          <h2>Survey</h2>
          {r.survey.count === 0 ? <Empty>No surveys yet.</Empty> : (
            <>
              <ul className="list">{r.survey.scale.map((s) => <li key={s.key}><div className="grow">{s.q}</div><strong>{s.avg ?? "—"}</strong><span className="hint">/ 5</span></li>)}</ul>
              <p style={{ marginTop: 10 }}><strong>ChurchFlow vs Planning Center:</strong> {Object.entries(r.survey.vsPco).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(" · ") || "—"}</p>
            </>
          )}
        </section>
      </div>

      <section className="card">
        <h2>What testers said</h2>
        {r.tasks.every((t) => !t.comments.length) && r.survey.text.every((t) => !t.answers.length) ? <Empty>No comments yet.</Empty> : (
          <div className="stack">
            {r.tasks.filter((t) => t.comments.length).map((t) => (
              <div key={t.key}><h3>{t.title}</h3>
                <ul className="list">{t.comments.map((c, i) => <li key={i}><span className={`badge ${c.status === "PASS" ? "ok" : c.status === "SKIPPED" ? "grey" : c.status === "STUCK" ? "red" : "warn"}`}>{c.status.toLowerCase()}</span><div className="grow">{c.comment}<div className="hint">{c.who} · ease {c.ease ?? "—"} · {fmtShort(c.at, tz)}</div></div></li>)}</ul>
              </div>
            ))}
            {r.survey.text.filter((t) => t.answers.length).map((t) => (
              <div key={t.key}><h3>{t.q}</h3>
                <ul className="list">{t.answers.map((a, i) => <li key={i}><div className="grow">{a.text}<div className="hint">{a.who} · {fmtShort(a.at, tz)}</div></div></li>)}</ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card" id="bugs">
        <h2>Problems reported</h2>
        {r.bugs.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="list">{r.bugs.map((b) => (
            <li key={b.id} style={{ opacity: b.status === "OPEN" ? 1 : 0.55 }}>
              <span className={`badge ${SEV[b.severity]}`}>{b.severity.toLowerCase()}</span>
              <div className="grow">{b.description}<div className="hint">{b.who} · {fmtShort(b.at, tz)}{b.path ? ` · ${b.path}` : ""}{b.device ? ` · ${b.device}` : ""}</div></div>
              <form action={bugStatusAction} className="row"><input type="hidden" name="id" value={b.id} />
                <select name="status" defaultValue={b.status} style={{ width: 130 }}><option value="OPEN">Open</option><option value="FIXED">Fixed</option><option value="WONTFIX">Won&apos;t fix</option></select>
                <button className="btn ghost sm">Save</button></form>
            </li>
          ))}</ul>
        )}
      </section>

      <section className="card">
        <h2>Practice services</h2>
        <p className="muted">Testers are scheduled here, never on real services. Lineups for practice services go only to testers and you, never to Leadership.</p>
        <ul className="list">{practice.map((s) => (
          <li key={s.id}><div className="grow"><Link href={`/admin/services/${s.id}`}>{s.name}</Link> <span className="muted">{fmtService(s.startsAt, tz)}</span></div>
            <form action={sendPracticeLineupAction}><input type="hidden" name="serviceId" value={s.id} /><button className="btn secondary sm">Send lineup text now</button></form></li>
        ))}</ul>
      </section>
    </>
  );
}
