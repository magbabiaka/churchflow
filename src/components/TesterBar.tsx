"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Floating shortcut for beta testers: back to the checklist, or report a problem on this page. */
export function TesterBar() {
  const path = usePathname();
  if (path.startsWith("/test") || path.startsWith("/admin")) return null;
  return (
    <div style={{ position: "fixed", right: 12, bottom: "calc(78px + env(safe-area-inset-bottom))", zIndex: 40, display: "flex", gap: 6 }}>
      <Link href={`/test/bug?from=${encodeURIComponent(path)}`} className="btn secondary sm" style={{ boxShadow: "0 4px 14px rgba(0,0,0,.15)" }}>Report a problem</Link>
      <Link href="/test" className="btn sm" style={{ boxShadow: "0 4px 14px rgba(0,0,0,.15)" }}>Testing</Link>
    </div>
  );
}
