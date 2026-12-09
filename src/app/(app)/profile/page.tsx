import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { formatPhone } from "@/lib/util";
import { Avatar, Flash } from "@/components/ui";
import { requestPositionAction, smsPrefsAction, updateProfileAction, verifyPhoneAction, uploadMyPhotoAction, removeMyPhotoAction } from "@/app/actions/volunteer";
import { PhotoPicker } from "@/components/PhotoPicker";

export default async function Profile({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const [memberships, quals, requests] = await Promise.all([
    db.teamMembership.findMany({ where: { personId: u.id, team: { archivedAt: null } }, include: { team: { include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } } } } }),
    db.qualification.findMany({ where: { personId: u.id }, select: { positionId: true } }),
    db.positionRequest.findMany({ where: { personId: u.id, status: "PENDING" }, select: { positionId: true } }),
  ]);
  const practiceTeams = (await db.testRound.findMany({ where: { organizationId: u.organizationId }, select: { practiceTeamId: true } })).map((r) => r.practiceTeamId).filter((x): x is string => !!x);
  const otherTeams = await db.team.findMany({
    where: { organizationId: u.organizationId, archivedAt: null, id: { notIn: [...memberships.map((m) => m.teamId), ...practiceTeams] } },
    include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" } } },
    orderBy: { sortOrder: "asc" },
  });
  const has = new Set(quals.map((q) => q.positionId));
  const pending = new Set(requests.map((r) => r.positionId));

  return (
    <main className="narrow">
      <div className="page-head"><div className="row"><Avatar p={u} lg /><div><h1 style={{ margin: 0 }}>{u.firstName} {u.lastName}</h1><span className="muted">{u.role.replace("_", " ").toLowerCase()}</span>
        <div style={{ marginTop: 8 }}><PhotoPicker hasPhoto={u.photoVersion > 0} upload={uploadMyPhotoAction} remove={removeMyPhotoAction} /></div></div></div>
        <form action="/logout" method="post"><button className="btn secondary sm">Sign out</button></form></div>
      <Flash sp={sp} />

      <section className="card">
        <h2>Your info</h2>
        <form action={updateProfileAction}>
          <div className="fields">
            <div className="field"><label>First name</label><input name="firstName" defaultValue={u.firstName} required /></div>
            <div className="field"><label>Last name</label><input name="lastName" defaultValue={u.lastName} required /></div>
          </div>
          <div className="fields">
            <div className="field"><label>Mobile</label><input name="phone" type="tel" defaultValue={formatPhone(u.phone)} /><div className="hint">Changing it sends a code to the new number.</div></div>
            <div className="field"><label>Email</label><input name="email" type="email" defaultValue={u.email ?? ""} /></div>
          </div>
          <button className="btn">Save</button>
        </form>
        {u.pendingPhone && (
          <form action={verifyPhoneAction} className="card tint" style={{ marginTop: 14, marginBottom: 0 }}>
            <label>Code sent to {formatPhone(u.pendingPhone)}</label>
            <div className="row"><input name="code" inputMode="numeric" style={{ maxWidth: 160 }} required /><button className="btn">Verify</button></div>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Positions</h2>
        <p className="muted">Your team lead approves new positions — that keeps the console in trained hands.</p>
        {memberships.map((m) => (
          <div key={m.id} style={{ marginBottom: 12 }}>
            <h3>{m.team.name}</h3>
            <div className="row">
              {m.team.positions.map((p) => has.has(p.id) ? (
                <span key={p.id} className="badge ok">✓ {p.name}</span>
              ) : pending.has(p.id) ? (
                <span key={p.id} className="badge warn">{p.name} · requested</span>
              ) : (
                <form key={p.id} action={requestPositionAction}><input type="hidden" name="positionId" value={p.id} /><button className="btn ghost sm">+ Request {p.name}</button></form>
              ))}
            </div>
          </div>
        ))}
        {memberships.length === 0 && <p className="muted">You&apos;re not on a team yet. Your team lead will add you.</p>}
        {memberships.length > 0 && memberships.every((m) => m.team.positions.every((p) => has.has(p.id))) && (
          <p className="hint">You&apos;re approved for every position on your team{memberships.length > 1 ? "s" : ""}.</p>
        )}
        {otherTeams.some((t) => t.positions.length) && (
          <details style={{ marginTop: 8 }}>
            <summary><strong>Want to try something new?</strong> Request a position on another team</summary>
            {otherTeams.filter((t) => t.positions.length).map((t) => (
              <div key={t.id} style={{ margin: "10px 0" }}>
                <h3>{t.name}</h3>
                <div className="row">
                  {t.positions.map((p) => has.has(p.id) ? (
                    <span key={p.id} className="badge ok">✓ {p.name}</span>
                  ) : pending.has(p.id) ? (
                    <span key={p.id} className="badge warn">{p.name} · requested</span>
                  ) : (
                    <form key={p.id} action={requestPositionAction}><input type="hidden" name="positionId" value={p.id} /><button className="btn ghost sm">+ Request {p.name}</button></form>
                  ))}
                </div>
              </div>
            ))}
          </details>
        )}
      </section>

      <section className="card">
        <h2>Notifications</h2>
        <form action={smsPrefsAction}>
          <label className="check"><input type="checkbox" name="sms" defaultChecked={!u.smsOptOutAt} /> Send me text messages (schedule requests, swaps, lineups)</label>
          <p className="hint">Msg &amp; data rates may apply. Reply STOP to any text to opt out, HELP for help.</p>
          <button className="btn secondary sm">Save</button>
        </form>
      </section>
    </main>
  );
}
