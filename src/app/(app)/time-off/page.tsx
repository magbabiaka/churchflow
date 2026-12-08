import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { blockoutConflicts } from "@/lib/engine";
import { fmtDateOnly, fmtLong, localDate } from "@/lib/tz";
import { Empty, Flash } from "@/components/ui";
import { addBlockoutAction, deleteBlockoutAction, submitAvailabilityAction } from "@/app/actions/volunteer";
import { blockoutCovers } from "@/lib/engine";
import { dueLabel, monthKey, monthName, nextMonthKey } from "@/lib/availability";
import { ConfirmBtn } from "@/components/ConfirmBtn";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NTH = ["", "1st", "2nd", "3rd", "4th", "5th"];

function describe(b: { startDate: string | null; endDate: string | null; weekday: number | null; nthWeek: number | null }) {
  if (b.weekday !== null) {
    const base = b.nthWeek ? `Every ${NTH[b.nthWeek]} ${DAYS[b.weekday]}` : `Every ${DAYS[b.weekday]}`;
    return b.endDate ? `${base} until ${fmtDateOnly(b.endDate)}` : base;
  }
  if (!b.startDate) return "";
  return b.endDate && b.endDate !== b.startDate ? `${fmtDateOnly(b.startDate)} – ${fmtDateOnly(b.endDate)}` : fmtDateOnly(b.startDate);
}

export default async function TimeOff({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const tz = u.organization.timezone;
  const today = localDate(new Date(), tz);
  const blocks = await db.blockout.findMany({ where: { personId: u.id }, orderBy: { createdAt: "desc" } });
  // Monthly availability: the month being asked about (next month, or ?month=).
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : nextMonthKey(monthKey(new Date(), tz));
  const [campaign, submission] = await Promise.all([
    db.availabilityCampaign.findUnique({ where: { organizationId_month: { organizationId: u.organizationId, month } } }),
    db.availabilitySubmission.findUnique({ where: { personId_month: { personId: u.id, month } } }),
  ]);
  const [my, mm] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(my, mm, 0)).getUTCDate();
  const offDays = Array.from({ length: daysInMonth }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`).filter((d) => blocks.some((b) => blockoutCovers(b, d)));
  const active = blocks.filter((b) => b.weekday !== null ? !b.endDate || b.endDate >= today : (b.endDate || b.startDate || "") >= today);

  // Second step when the new time off collides with a date they're scheduled.
  let conflicts: Awaited<ReturnType<typeof blockoutConflicts>> = [];
  if (sp.conflict === "1") {
    const data = sp.mode === "recurring"
      ? { weekday: Number(sp.weekday), nthWeek: sp.nthWeek ? Number(sp.nthWeek) : null, startDate: sp.from || today, endDate: sp.until || null }
      : { startDate: sp.startDate, endDate: sp.endDate || sp.startDate, weekday: null, nthWeek: null };
    conflicts = await blockoutConflicts(u.id, data, tz);
  }

  return (
    <main className="narrow">
      <div className="page-head"><div><h1>Time off</h1><p className="muted" style={{ margin: 0 }}>Block dates you can&apos;t serve. You won&apos;t be scheduled on them.</p></div></div>
      <Flash sp={sp} />

      {(campaign?.requestSentAt || submission) && (
        <section className={`card ${submission?.submitted ? "tint" : "alert"}`}>
          <h2>{monthName(month)} availability {submission?.submitted ? <span className="badge ok">Submitted</span> : <span className="badge warn">Due {dueLabel(u.organization, month)}</span>}</h2>
          <p style={{ marginBottom: 6 }}>
            {offDays.length
              ? <>You&apos;re marked unavailable on <strong>{offDays.map((d) => fmtDateOnly(d).replace(/, \d{4}$/, "")).join(", ")}</strong>.</>
              : <>You haven&apos;t blocked any dates in {monthName(month)}.</>}
          </p>
          <p className="hint">Add any dates you can&apos;t serve below first, then submit. You can still change things after submitting.</p>
          <form action={submitAvailabilityAction} className="row" style={{ flexWrap: "nowrap" }}>
            <input type="hidden" name="month" value={month} />
            <input name="note" placeholder="Anything your team lead should know? (optional)" defaultValue={submission?.note ?? ""} />
            <button className="btn">{submission?.submitted ? "Update" : offDays.length ? `Submit ${monthName(month)}` : `I'm available all of ${monthName(month)}`}</button>
          </form>
        </section>
      )}

      {conflicts.length > 0 && (
        <div className="card alert">
          <h2>Heads up — you&apos;re scheduled</h2>
          <ul className="list">
            {conflicts.map((a) => <li key={a.id}><strong>{a.position.name}</strong>&nbsp;– {fmtLong(a.service.startsAt, tz)}</li>)}
          </ul>
          <p>Adding this time off starts a cover request for {conflicts.length === 1 ? "that date" : "those dates"}. You&apos;ll pick who to ask, and you stay on the schedule until someone accepts.</p>
          <form action={addBlockoutAction} className="row">
            {Object.entries(sp).filter(([k]) => !["conflict", "ok", "err", "info"].includes(k)).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <input type="hidden" name="confirm" value="1" />
            <button className="btn">Add time off &amp; find cover</button>
            <a className="btn secondary" href="/time-off">Cancel</a>
          </form>
        </div>
      )}

      <section className="card">
        <h2>Add time off</h2>
        <form action={addBlockoutAction}>
          <input type="hidden" name="mode" value="dates" />
          <div className="fields">
            <div className="field"><label>From</label><input type="date" name="startDate" min={today} required defaultValue={sp.mode !== "recurring" ? sp.startDate : undefined} /></div>
            <div className="field"><label>To (optional)</label><input type="date" name="endDate" min={today} /></div>
          </div>
          <div className="field"><label>Note for your team lead (optional)</label><input name="note" placeholder="e.g. traveling" /></div>
          <button className="btn">Save time off</button>
        </form>
        <details style={{ marginTop: 16 }}>
          <summary>Repeat it instead (e.g. every 1st Sunday)</summary>
          <form action={addBlockoutAction} style={{ marginTop: 12 }}>
            <input type="hidden" name="mode" value="recurring" />
            <div className="fields">
              <div className="field"><label>Which week</label>
                <select name="nthWeek" defaultValue=""><option value="">Every week</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{NTH[n]} of the month</option>)}</select>
              </div>
              <div className="field"><label>Day</label>
                <select name="weekday" defaultValue="0">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
              </div>
              <div className="field"><label>Until (optional)</label><input type="date" name="until" min={today} /></div>
            </div>
            <div className="field"><label>Note (optional)</label><input name="note" /></div>
            <button className="btn">Save repeating time off</button>
          </form>
        </details>
      </section>

      <section className="card">
        <h2>Your time off</h2>
        {active.length === 0 ? <Empty>No time off added.</Empty> : (
          <ul className="list">
            {active.map((b) => (
              <li key={b.id}>
                <div className="grow"><strong>{describe(b)}</strong>{b.note && <div className="hint">{b.note}</div>}</div>
                <form action={deleteBlockoutAction}><input type="hidden" name="id" value={b.id} /><ConfirmBtn message="Remove this time off?">Remove</ConfirmBtn></form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
