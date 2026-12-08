import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { fmtShort } from "@/lib/tz";
import { Empty } from "@/components/ui";
import { markNotificationsReadAction } from "@/app/actions/volunteer";

export default async function Notifications() {
  const u = await requireUser();
  const items = await db.notification.findMany({ where: { personId: u.id }, orderBy: { createdAt: "desc" }, take: 50 });
  return (
    <main className="narrow">
      <div className="page-head"><h1>Notifications</h1>
        {items.some((i) => !i.readAt) && <form action={markNotificationsReadAction}><button className="btn secondary sm">Mark all read</button></form>}</div>
      <div className="card">
        {items.length === 0 ? <Empty>Nothing yet.</Empty> : (
          <ul className="list">
            {items.map((n) => (
              <li key={n.id}>
                <div className="grow" style={{ fontWeight: n.readAt ? 400 : 600 }}>{n.link ? <Link href={n.link}>{n.text}</Link> : n.text}</div>
                <span className="hint">{fmtShort(n.createdAt, u.organization.timezone)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
