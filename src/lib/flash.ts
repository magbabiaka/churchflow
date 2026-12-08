import { redirect } from "next/navigation";

/** Redirect back with a flash message in the query string. */
export function back(path: string, msg: { ok?: string; err?: string; info?: string }): never {
  const [base, qs] = path.split("?");
  const params = new URLSearchParams(qs);
  for (const k of ["ok", "err", "info"]) params.delete(k);
  for (const [k, v] of Object.entries(msg)) if (v) params.set(k, v);
  const s = params.toString();
  redirect(s ? `${base}?${s}` : base);
}

export function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

export function strs(fd: FormData, key: string): string[] {
  return fd.getAll(key).filter((v): v is string => typeof v === "string" && v !== "");
}

export function errMsg(e: unknown): string {
  if (e && typeof e === "object" && "digest" in e && String((e as { digest: string }).digest).startsWith("NEXT_REDIRECT")) throw e;
  return e instanceof Error ? e.message : "Something went wrong.";
}
