import Link from "next/link";
import { BottomTabs, TopNav } from "@/components/Nav";
import { isAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser();
  const org = u.organization;
  const unread = await db.notification.count({ where: { personId: u.id, readAt: null } });
  const theme = { "--primary": org.primaryColor, "--tint": org.tintColor, "--accent": org.accentColor } as React.CSSProperties;
  return (
    <div style={theme}>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <img src={org.iconUrl} alt="" />
            <span>
              {org.slug === "tkca" ? "The King's Court" : org.name}
              <small>ChurchFlow · Serve</small>
            </span>
          </Link>
          <TopNav admin={isAdmin(u)} unread={unread} />
        </div>
      </header>
      {children}
      <BottomTabs />
      <p className="footer" style={{ paddingBottom: 90 }}>ChurchFlow · Powered by LeadRushAI</p>
    </div>
  );
}
