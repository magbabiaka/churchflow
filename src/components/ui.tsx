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

export function Avatar({ p, lg }: { p: { firstName: string; lastName: string }; lg?: boolean }) {
  return <span className={`avatar ${lg ? "lg" : ""}`}>{initials(p)}</span>;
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
