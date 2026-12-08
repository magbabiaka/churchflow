import Link from "next/link";
import { db } from "@/lib/db";

export async function legalOrg() {
  const org = await db.organization.findFirst({ orderBy: { createdAt: "asc" } });
  return {
    name: org?.name ?? "The King's Court Atlanta",
    prefix: org?.smsPrefix ?? "TKCA Tech",
    contact: process.env.SUPPORT_EMAIL || null,
  };
}

export function LegalShell({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <div className="auth" style={{ alignItems: "flex-start" }}>
      <div className="box" style={{ maxWidth: 720 }}>
        <img className="logo" src="/brand/tkca-logo-full.png" alt="The King's Court Atlanta" />
        <div className="card legal">
          <h1>{title}</h1>
          <p className="muted">Last updated {updated}</p>
          {children}
        </div>
        <p className="footer">
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/sms-terms">SMS Terms</Link> · <Link href="/login">Sign in</Link>
          <br />ChurchFlow · Powered by LeadRushAI
        </p>
      </div>
    </div>
  );
}
