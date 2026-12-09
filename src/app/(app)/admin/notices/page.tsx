import { db } from "@/lib/db";
import { canManageTeam, requireAdmin } from "@/lib/auth";
import { fmtShort, localDate, addDays } from "@/lib/tz";
import { Empty, Flash } from "@/components/ui";
import { createNoticeAction, endNoticeAction } from "@/app/actions/notices";

export const metadata = { title: "Notices · ChurchFlow" };
const LEVEL = { INFO: "Info", IMPORTANT: "Important", URGENT: "Urgent" } as const;

export default async function AdminNotices({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const now = new Date();
  const [teams, people, notices] = await Promise.all([
    db.team.findMany({ where: { organizationId: u.organizationId, archivedAt: null }, orderBy: { sortOrder: "asc" } }),
    db.person.findMany({
      where: { organizationId: u.organizationId, active: true, isTestBot: false, ...(u.role === "ORG_ADMIN" ? {} : { memberships: { some: { teamId: { in: u.leadTeamIds } } } }) },
      orderBy: { firstName: "asc" },
    }),
    db.notice.findMany({
      where: { organizationId: u.organizationId },
      include: { recipients: { include: { person: true } } },
      orderBy: { createdAt: "desc" }, take: 30,
    }),
  ]);
  const myTeams = teams.filter((t) => canManageTeam(u, t.id));
  const today = localDate(now, tz);
  const live = notices.filter((n) => !n.archivedAt && n.endsAt > now);
  const past = notices.filter((n) => n.archivedAt || n.endsAt <= now);

  const card = (n: (typeof notices)[number]) => {
    const seen = n.recipients.filter((r) => r.seenAt);
    const notSeen = n.recipients.filter((r) => !r.seenAt);
    const isLive = !n.archivedAt && n.endsAt > now;
    return (
      <li key={n.id} style={{ display: "block" }}>
        <div className={`notice ${n.level.toLowerCase()}`} style={{ marginBottom: 6 }}>
          <span className="notice-icon" aria-hidden>{n.level === "INFO" ? "i" : "!"}</span>
          <p>{n.body}</p>
          {n.linkUrl && <span className="notice-cta">{n.linkLabel || "Open"}</span>}
        </div>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span className="hint">
            {LEVEL[n.level]} · {n.audienceLabel} · {n.startsAt > now ? `starts ${fmtShort(n.startsAt, tz)} · ` : ""}{isLive ? `ends ${fmtShort(n.endsAt, tz)}` : n.archivedAt ? "taken down" : "ended"}
            {n.broadcastId && " · also texted"}
          </span>
          {isLive && <form action={endNoticeAction}><input type="hidden" name="id" value={n.id} /><button className="btn ghost sm">Take down</button></form>}
        </div>
        <details style={{ marginTop: 4 }}>
          <summary className="hint">Seen by {seen.length} of {n.recipients.length}{n.recipients.some((r) => r.dismissedAt) ? ` · hidden by ${n.recipients.filter((r) => r.dismissedAt).length}` : ""}</summary>
          {notSeen.length > 0 && <p className="hint" style={{ margin: "6px 0 0" }}><strong>Not seen yet:</strong> {notSeen.map((r) => `${r.person.firstName} ${r.person.lastName}`).join(", ")}</p>}
          {seen.length > 0 && <p className="hint" style={{ margin: "6px 0 0" }}><strong>Seen:</strong> {seen.map((r) => r.person.firstName).join(", ")}</p>}
        </details>
      </li>
    );
  };

  return (
    <>
      <div className="page-head"><div><h1>Notices</h1><p className="muted" style={{ margin: 0 }}>A message at the top of every page in ChurchFlow until it ends. Members also see their own to-dos there automatically.</p></div></div>
      <Flash sp={sp} />
      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,3fr) minmax(260px,2fr)" }}>
        <form action={createNoticeAction} className="card">
          <h2>Message</h2>
          <div className="field"><textarea name="body" required maxLength={240} rows={3} placeholder="Tech meeting tonight at 8 PM on Zoom." /><div className="hint">Up to 240 characters so it fits on a phone.</div></div>
          <div className="fields">
            <div className="field"><label>Button link (optional)</label><input name="linkUrl" placeholder="https://zoom.us/j/…" /></div>
            <div className="field"><label>Button text</label><input name="linkLabel" placeholder="Join Zoom" maxLength={24} /></div>
          </div>
          <div className="field"><label>How important?</label>
            <div className="row">
              <label className="check"><input type="radio" name="level" value="INFO" defaultChecked /> <span className="notice-dot info" /> Info</label>
              <label className="check"><input type="radio" name="level" value="IMPORTANT" /> <span className="notice-dot important" /> Important</label>
              <label className="check"><input type="radio" name="level" value="URGENT" /> <span className="notice-dot urgent" /> Urgent</label>
            </div>
            <div className="hint">Urgent notices are red, show first, and can&apos;t be hidden until they end.</div>
          </div>

          <h2 style={{ marginTop: 16 }}>Who sees it</h2>
          <label className="check"><input type="checkbox" name="all" /> <strong>Everyone on {u.role === "ORG_ADMIN" ? "all teams" : "my teams"}</strong></label>
          <div className="field" style={{ marginTop: 6 }}><label>Teams</label><div className="check-grid">{myTeams.map((t) => <label key={t.id} className="check"><input type="checkbox" name="teamIds" value={t.id} /> {t.name}</label>)}</div></div>
          <details className="field"><summary>Pick people</summary>
            <div className="check-grid" style={{ marginTop: 6 }}>{people.map((p) => <label key={p.id} className="check"><input type="checkbox" name="personIds" value={p.id} /> {p.firstName} {p.lastName}</label>)}</div>
          </details>

          <h2 style={{ marginTop: 16 }}>When</h2>
          <div className="fields">
            <div className="field"><label>Starts</label><input type="date" name="startDate" min={today} /><div className="hint">Leave empty to start now.</div></div>
            <div className="field"><label>at</label><input type="time" name="startTime" defaultValue="08:00" /></div>
          </div>
          <div className="fields">
            <div className="field"><label>Ends</label><input type="date" name="endDate" min={today} defaultValue={addDays(today, 7)} required /></div>
            <div className="field"><label>at</label><input type="time" name="endTime" defaultValue="23:59" /></div>
          </div>
          <label className="check"><input type="checkbox" name="dismissible" value="off" /> Members can&apos;t hide it (Info and Important can normally be hidden)</label>
          <label className="check"><input type="checkbox" name="alsoText" /> Also send it as a text (you&apos;ll preview it before it goes)</label>
          <button className="btn" style={{ marginTop: 12 }}>Post notice</button>
        </form>

        <section className="card">
          <h2>Live now</h2>
          {live.length === 0 ? <Empty>No notices up right now.</Empty> : <ul className="list">{live.map(card)}</ul>}
          {past.length > 0 && (
            <details style={{ marginTop: 12 }}>
              <summary><strong>Past notices</strong> ({past.length})</summary>
              <ul className="list">{past.map(card)}</ul>
            </details>
          )}
        </section>
      </div>
    </>
  );
}
