import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { fmtShort } from "@/lib/tz";
import { formatPhone } from "@/lib/util";
import { Flash } from "@/components/ui";
import { runTickAction, simulateReplyAction } from "@/app/actions/admin";

const STATUS: Record<string, string> = { LOGGED: "grey", QUEUED: "warn", DEFERRED: "warn", SENT: "ok", DELIVERED: "ok", FAILED: "red", SKIPPED: "red", RECEIVED: "" };

export default async function Outbox({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const kind = sp.kind ?? "";
  const [messages, people] = await Promise.all([
    db.message.findMany({ where: { organizationId: u.organizationId, ...(kind ? { kind } : {}) }, orderBy: { createdAt: "desc" }, take: 120 }),
    db.person.findMany({ where: { organizationId: u.organizationId, active: true, phone: { not: null } }, orderBy: { firstName: "asc" } }),
  ]);
  const names = new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
  const kinds = ["assignment", "backup", "swap", "lineup", "broadcast", "invite", "escalation", "reply", "inbound"];
  return (
    <>
      <div className="page-head"><div><h1>Outbox</h1><p className="muted" style={{ margin: 0 }}>Every text and email the app sends or receives.</p></div>
        <form action={runTickAction}><button className="btn secondary">Run scheduler now</button></form></div>
      <Flash sp={sp} />
      <section className="card tint">
        <h2>Simulate a text reply (beta testing)</h2>
        <form action={simulateReplyAction} className="row">
          <select name="personId" style={{ maxWidth: 240 }} required>{people.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select>
          <input name="body" placeholder="YES, NO, YES 4821…" style={{ maxWidth: 220 }} required />
          <button className="btn">Send as them</button>
        </form>
        <p className="hint" style={{ marginBottom: 0 }}>Runs exactly what happens when a real reply arrives from Twilio.</p>
      </section>
      <div className="row" style={{ marginBottom: 10 }}>
        <a className={`btn sm ${kind ? "secondary" : ""}`} href="/admin/outbox">All</a>
        {kinds.map((k) => <a key={k} className={`btn sm ${kind === k ? "" : "secondary"}`} href={`/admin/outbox?kind=${k}`}>{k}</a>)}
      </div>
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>To / from</th><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {messages.map((m) => (
                <tr key={m.id}>
                  <td style={{ whiteSpace: "nowrap" }}>{fmtShort(m.createdAt, tz)}<div className="hint">{m.kind}</div></td>
                  <td style={{ whiteSpace: "nowrap" }}>{m.direction === "IN" ? "⬅ " : ""}{(m.personId && names.get(m.personId)) || ""}<div className="hint">{m.channel === "SMS" ? formatPhone(m.to) : m.to}</div></td>
                  <td style={{ whiteSpace: "pre-wrap", maxWidth: 520 }}>{m.subject && <strong>{m.subject}<br /></strong>}{m.body}{m.error && <div className="hint" style={{ color: "var(--accent)" }}>{m.error}</div>}</td>
                  <td><span className={`badge ${STATUS[m.status] ?? "grey"}`}>{m.status.toLowerCase()}</span>{m.sendAfter && m.status === "DEFERRED" && <div className="hint">at {fmtShort(m.sendAfter, tz)}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
