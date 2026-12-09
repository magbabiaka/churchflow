import { initials } from "@/lib/util";

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const err = typeof sp.err === "string" ? sp.err : null;
  const info = typeof sp.info === "string" ? sp.info : null;
  return (
    <>
      {ok && <div className="flash ok">{ok}</div>}
      {err && <div className="flash err">{err}</div>}
      {info && <div className="flash info">{info}</div>}
    </>
  );
}

function hue(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 6;
}

export function Avatar({ p, lg }: { p: { id?: string; firstName: string; lastName: string; photoVersion?: number }; lg?: boolean }) {
  if (p.id && p.photoVersion) {
    return (
      <span className={`avatar photo ${lg ? "lg" : ""}`}>
        <img src={`/api/photo/${p.id}?v=${p.photoVersion}`} alt="" loading="lazy" decoding="async" />
      </span>
    );
  }
  return <span className={`avatar av${hue(p.firstName + p.lastName)} ${lg ? "lg" : ""}`}>{initials(p)}</span>;
}

/** Calendar-style date block (weekday / big day number / month) in the church's time zone. */
export function DateBlock({ date, tz, className = "dateblock" }: { date: Date; tz: string; className?: string }) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: tz, ...o }).format(date);
  return (
    <div className={className} aria-label={f({ weekday: "long", month: "long", day: "numeric" })}>
      <div className="wd">{f({ weekday: "short" })}</div>
      <div className="dd">{f({ day: "numeric" })}</div>
      <div className="mo">{f({ month: "short" })}</div>
    </div>
  );
}

/** "today", "tomorrow", "in 5 days" */
export function countdown(date: Date, tz: string) {
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
  const a = new Date(day(new Date()) + "T00:00:00Z").getTime();
  const b = new Date(day(date) + "T00:00:00Z").getTime();
  const n = Math.round((b - a) / 86400000);
  return n <= 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
}

const statusMap: Record<string, [string, string]> = {
  PENDING: ["Awaiting reply", "warn"],
  ACCEPTED: ["Confirmed", "ok"],
  DECLINED: ["Off roster", "grey"],
  DECLINING: ["Needs backup", "red"],
};

export function StatusBadge({ status }: { status: string }) {
  const [label, cls] = statusMap[status] ?? [status, "grey"];
  return <span className={`badge ${cls}`}>{label}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** Submit button. Use inside <form action={serverAction}>. */
export function Btn({ children, kind = "", name, value, confirm }: { children: React.ReactNode; kind?: string; name?: string; value?: string; confirm?: string }) {
  return (
    <button className={`btn ${kind}`} type="submit" name={name} value={value} data-confirm={confirm}>
      {children}
    </button>
  );
}
