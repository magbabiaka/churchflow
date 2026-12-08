import Link from "next/link";
import { db } from "@/lib/db";
import { canManageTeam, requireAdmin } from "@/lib/auth";
import { fmtService, localDate } from "@/lib/tz";
import { Empty, Flash } from "@/components/ui";
import { draftBroadcastAction } from "@/app/actions/admin";

export default async function Messages({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const [teams, people, services, recent] = await Promise.all([
    db.team.findMany({ where: { organizationId: u.organizationId, archivedAt: null }, include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } }, orderBy: { sortOrder: "asc" } }),
    db.person.findMany({
      where: { organizationId: u.organizationId, active: true, ...(u.role === "ORG_ADMIN" ? {} : { memberships: { some: { teamId: { in: u.leadTeamIds } } } }) },
      orderBy: { firstName: "asc" },
    }),
    db.service.findMany({ where: { organizationId: u.organizationId, startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" }, take: 8 }),
    db.broadcast.findMany({ where: { organizationId: u.organizationId }, orderBy: { createdAt: "desc" }, take: 15 }),
  ]);
  const myTeams = teams.filter((t) => canManageTeam(u, t.id));
  const today = localDate(new Date(), tz);

  return (
    <>
      <div className="page-head"><div><h1>Messages</h1><p className="muted" style={{ margin: 0 }}>Send an announcement or a meeting link to the whole team or selected people.</p></div></div>
      <Flash sp={sp} />
      <div className="grid two" style={{ gridTemplateColumns: "minmax(0,3fr) minmax(260px,2fr)" }}>
        <form action={draftBroadcastAction} className="card">
          <h2>1. Who gets it</h2>
          <label className="check"><input type="checkbox" name="all" /> <strong>Everyone on {u.role === "ORG_ADMIN" ? "all teams" : "my teams"}</strong></label>
          <div className="fields" style={{ marginTop: 8 }}>
            <div className="field"><label>Teams</label>{myTeams.map((t) => <label key={t.id} className="check"><input type="checkbox" name="teamIds" value={t.id} /> {t.name}</label>)}</div>
            <div className="field"><label>Serving at</label>
              <select name="serviceId" defaultValue=""><option value="">—</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name} – {fmtService(s.startsAt, tz)}</option>)}</select>
            </div>
          </div>
          <details className="field"><summary>By position</summary>
            {myTeams.map((t) => <div key={t.id} style={{ marginTop: 6 }}><div className="hint">{t.name}</div><div className="check-grid">{t.positions.map((p) => <label key={p.id} className="check"><input type="checkbox" name="positionIds" value={p.id} /> {p.name}</label>)}</div></div>)}
          </details>
          <details className="field"><summary>Pick people</summary>
            <div className="check-grid" style={{ marginTop: 6 }}>{people.map((p) => <label key={p.id} className="check"><input type="checkbox" name="personIds" value={p.id} /> {p.firstName} {p.lastName}</label>)}</div>
          </details>

          <h2 style={{ marginTop: 18 }}>2. Message</h2>
          <div className="field"><textarea name="body" required placeholder="Hi {first_name}, quick team meeting this Thursday…" /><div className="hint">Use {"{first_name}"} to personalize. Every text starts with “{u.organization.smsPrefix}:”.</div></div>
          <details className="field" open>
            <summary>Meeting / Zoom details (optional)</summary>
            <div className="fields" style={{ marginTop: 8 }}>
              <div className="field"><label>Meeting title</label><input name="meetingTitle" placeholder="Tech team meeting" /></div>
              <div className="field"><label>Zoom link</label><input name="meetingUrl" type="url" placeholder="https://zoom.us/j/…" /></div>
            </div>
            <div className="fields">
              <div className="field"><label>Date</label><input name="meetingDate" type="date" min={today} /></div>
              <div className="field"><label>Time</label><input name="meetingTime" type="time" defaultValue="20:00" /></div>
              <div className="field"><label>Reminder</label><select name="reminder" defaultValue=""><option value="">No reminder</option><option value="15">15 min before</option><option value="60">1 hour before</option><option value="1440">1 day before</option></select></div>
            </div>
            <div className="hint">Emails include a calendar invite.</div>
          </details>

          <h2 style={{ marginTop: 18 }}>3. How &amp; when</h2>
          <div className="fields">
            <div className="field"><label>Channel</label><select name="channel" defaultValue="SMS"><option value="SMS">Text (email if no phone / opted out)</option><option value="EMAIL">Email only</option><option value="BOTH">Text + email</option></select></div>
            <div className="field"><label>Send</label><select name="when" defaultValue="now"><option value="now">Now</option><option value="later">Schedule for later</option></select></div>
          </div>
          <div className="fields">
            <div className="field"><label>Scheduled date</label><input name="sendDate" type="date" min={today} /></div>
            <div className="field"><label>Scheduled time</label><input name="sendTime" type="time" defaultValue="09:00" /></div>
          </div>
          <label className="check"><input type="checkbox" name="urgent" /> Urgent — send even during quiet hours ({u.organization.quietStartHour}:00–{u.organization.quietEndHour}:00)</label>
          <button className="btn" style={{ marginTop: 10 }}>Preview →</button>
        </form>

        <section className="card">
          <h2>Recent</h2>
          {recent.length === 0 ? <Empty>No messages yet.</Empty> : (
            <ul className="list">
              {recent.map((b) => (
                <li key={b.id}>
                  <div className="grow"><Link href={`/admin/messages/${b.id}`}>{b.meetingTitle || b.body.slice(0, 48)}{!b.meetingTitle && b.body.length > 48 ? "…" : ""}</Link>
                    <div className="hint">{b.status === "SENT" ? `Sent ${fmtService(b.sentAt!, tz)} · ${b.recipientCount} people` : b.status === "SCHEDULED" ? `Scheduled ${fmtService(b.scheduledAt!, tz)}` : "Draft"}</div></div>
                  <span className={`badge ${b.status === "SENT" ? "ok" : b.status === "SCHEDULED" ? "warn" : "grey"}`}>{b.status.toLowerCase()}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
