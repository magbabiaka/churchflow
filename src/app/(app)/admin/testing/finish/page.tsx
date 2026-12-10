import Link from "next/link";
import { db } from "@/lib/db";
import { requireOrgAdmin } from "@/lib/auth";
import { findDuplicates } from "@/lib/merge";
import { betaSummary } from "@/lib/beta-cleanup";
import { formatPhone } from "@/lib/util";
import { fmtDateOnly, localDate } from "@/lib/tz";
import { Avatar, Empty, Flash } from "@/components/ui";
import { ConfirmBtn } from "@/components/ConfirmBtn";
import { finishBetaAction, mergeAllSureAction, mergePeopleAction } from "@/app/actions/testing";

export const metadata = { title: "Finish beta · ChurchFlow" };

export default async function FinishBeta({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireOrgAdmin();
  const tz = u.organization.timezone;
  const [pairs, s] = await Promise.all([findDuplicates(u.organizationId), betaSummary(u.organizationId)]);
  const ids = [...new Set(pairs.flatMap((p) => [p.keep.id, p.dup.id]))];
  const extra = await db.person.findMany({
    where: { id: { in: ids } },
    include: { memberships: { include: { team: true } }, _count: { select: { assignments: true } } },
  });
  const info = new Map(extra.map((p) => [p.id, p]));
  const sure = pairs.filter((p) => p.sure);
  const nothingLeft = !s.activeRound && !s.services && !s.bots.length && !s.testers.length && !s.practiceTeamIds.length;

  const who = (id: string, label: string) => {
    const p = info.get(id)!;
    const teams = p.memberships.map((m) => m.team.name).filter((n) => n !== "Beta Practice");
    return (
      <div className="merge-side">
        <div className="hint">{label}</div>
        <div className="row" style={{ flexWrap: "nowrap" }}><Avatar p={p} /><div><strong>{p.firstName} {p.lastName}</strong>{p.isTester && <span className="badge grey" style={{ marginLeft: 6 }}>tester sign-up</span>}</div></div>
        <div className="hint">{formatPhone(p.phone) || "No phone"} · {p.email || "No email"}</div>
        <div className="hint">{teams.length ? teams.join(", ") : "No real teams"} · {p._count.assignments} dates · {p.passwordHash ? "has a password" : "never signed in"}</div>
        <div className="hint">Added {fmtDateOnly(localDate(p.createdAt, tz))}</div>
      </div>
    );
  };

  return (
    <>
      <p><Link href="/admin/testing">← Beta testing</Link></p>
      <div className="page-head"><div><h1>Finish the beta</h1><p className="muted" style={{ margin: 0 }}>Two steps: merge anyone who ended up with two accounts, then clear out the practice data.</p></div></div>
      <Flash sp={sp} />

      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 style={{ margin: 0 }}>1. People with two accounts</h2>
          {sure.length > 1 && <form action={mergeAllSureAction}><ConfirmBtn kind="sm" message={`Merge all ${sure.length} exact matches?`}>Merge all {sure.length} exact matches</ConfirmBtn></form>}
        </div>
        <p className="muted">Usually someone who was already on the roster and then signed up again through the tester link. Merging keeps one account with everything from both: teams, positions, dates, time off, messages, test answers, and the phone, email, password and photo if the kept account was missing them.</p>
        {pairs.length === 0 ? <Empty>No duplicates found. Everyone has one account.</Empty> : (
          <ul className="list">
            {pairs.map((p) => (
              <li key={p.keep.id + p.dup.id} style={{ display: "block" }}>
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span className={`badge ${p.sure ? "ok" : "warn"}`}>{p.sure ? "Exact match" : "Check first"} · {p.reason}</span>
                </div>
                <div className="merge-pair">
                  {who(p.keep.id, "Keep")}
                  <div className="merge-arrow" aria-hidden>←</div>
                  {who(p.dup.id, "Merge in, then remove")}
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <form action={mergePeopleAction}>
                    <input type="hidden" name="keepId" value={p.keep.id} /><input type="hidden" name="dupId" value={p.dup.id} />
                    <ConfirmBtn kind="sm" message={`Merge ${p.dup.firstName} ${p.dup.lastName} into ${p.keep.firstName} ${p.keep.lastName}? This can't be undone.`}>Merge</ConfirmBtn>
                  </form>
                  <form action={mergePeopleAction}>
                    <input type="hidden" name="keepId" value={p.dup.id} /><input type="hidden" name="dupId" value={p.keep.id} />
                    <ConfirmBtn kind="ghost sm" message={`Keep ${p.dup.firstName} ${p.dup.lastName}'s account instead, and merge the other one into it?`}>Keep the other one instead</ConfirmBtn>
                  </form>
                  {!p.sure && <span className="hint">Not the same person? Just leave it.</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>2. Clean up and end the beta</h2>
        {nothingLeft ? <Empty>The beta is already closed and the practice data is gone.</Empty> : (
          <form action={finishBetaAction}>
            <p className="muted">This removes:</p>
            <ul>
              <li>{s.services} practice {s.services === 1 ? "date" : "dates"} and everything on {s.services === 1 ? "it" : "them"} (assignments, swaps, lineups)</li>
              <li>The <strong>Beta Practice</strong> team and its {s.positions} positions</li>
              <li>{s.bots.length ? s.bots.map((b) => b.firstName + " " + b.lastName).join(", ") : "No test bot"}{s.bots.length ? " and its chats" : ""}</li>
            </ul>
            <p className="muted">It also ends the test round, closes the tester sign-up link, removes the Testing buttons, and makes the {s.testers.length} testers regular members again. <strong>Their answers, the survey and bug reports are kept</strong> and stay on the Beta testing page.</p>
            {s.timeOff.length > 0 && (
              <div className="field">
                <label>Time off testers added during the beta</label>
                <div className="hint" style={{ marginBottom: 6 }}>Some may be real. Tick only the practice ones to remove them.</div>
                {s.timeOff.map((b) => (
                  <label key={b.id} className="check">
                    <input type="checkbox" name="removeBlockout" value={b.id} /> {b.person.firstName} {b.person.lastName}: {b.weekday !== null ? "repeating" : b.startDate}{b.endDate && b.endDate !== b.startDate ? ` – ${b.endDate}` : ""}{b.note ? ` (${b.note})` : ""}
                  </label>
                ))}
              </div>
            )}
            <ConfirmBtn kind="" message="Remove the practice data and end the beta? This can't be undone.">Clean up and end the beta</ConfirmBtn>
          </form>
        )}
      </section>
    </>
  );
}
