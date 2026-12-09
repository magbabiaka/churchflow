import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { barsFor } from "@/lib/notices";
import { Empty } from "@/components/ui";

export const metadata = { title: "Notices · ChurchFlow" };

export default async function Notices() {
  const u = await requireUser("/notices");
  const bars = await barsFor(u);
  return (
    <main className="narrow">
      <div className="page-head"><div><h1>Notices</h1><p className="muted" style={{ margin: 0 }}>Everything that needs your attention, most important first.</p></div></div>
      {bars.length === 0 ? <Empty>You&apos;re all caught up.</Empty> : (
        <div className="notices" style={{ padding: 0, margin: 0 }}>
          {bars.map((b) => (
            <div key={b.key} className={`notice ${b.level}`}>
              <span className="notice-icon" aria-hidden>{b.level === "info" ? "i" : "!"}</span>
              <p>{b.text}</p>
              {b.href && (/^https?:/.test(b.href)
                ? <a className="notice-cta" href={b.href} target="_blank" rel="noopener noreferrer">{b.cta}</a>
                : <Link className="notice-cta" href={b.href}>{b.cta}</Link>)}
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
