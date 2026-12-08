import Link from "next/link";
import { db } from "@/lib/db";
import { isAdmin, requireUser } from "@/lib/auth";
import { fmtLong } from "@/lib/tz";
import { DateBlock, Empty } from "@/components/ui";
import { fmtRange } from "@/lib/series";

export default async function Services() {
  const u = await requireUser();
  const tz = u.organization.timezone;
  const services = await db.service.findMany({
    where: { organizationId: u.organizationId, startsAt: { gt: new Date() }, ...(u.isTester || isAdmin(u) ? {} : { isPractice: false }) },
    include: { assignments: { where: { status: { not: "DECLINED" } } }, needs: true },
    orderBy: { startsAt: "asc" },
    take: 20,
  });
  return (
    <main className="narrow">
      <div className="page-head"><h1>Upcoming services</h1></div>
      <div className="card">
        {services.length === 0 ? <Empty>No upcoming services yet.</Empty> : (
          <ul className="list">
            {services.map((s) => {
              const need = s.needs.reduce((n, x) => n + x.count, 0);
              const confirmed = s.assignments.filter((a) => a.status === "ACCEPTED" && !a.declineRequestedAt).length;
              const mine = s.assignments.some((a) => a.personId === u.id);
              return (
                <li key={s.id}>
                  <DateBlock date={s.startsAt} tz={tz} />
                  <div className="grow">
                    <Link href={`/services/${s.id}`}><strong>{s.name}</strong></Link>{s.isPractice && <span className="badge warn" style={{ marginLeft: 6 }}>Practice</span>}
                    <div className="muted">{fmtRange(s.startsAt, s.endsAt, tz)} · {fmtLong(s.startsAt, tz).split(",")[0]}</div>
                  </div>
                  {mine && <span className="badge">You&apos;re serving</span>}
                  <span className={`badge ${need && confirmed >= need ? "ok" : "warn"}`}>{confirmed}/{Math.max(need, s.assignments.length)} confirmed</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
