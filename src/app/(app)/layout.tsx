import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { BottomTabs, TopNav } from "@/components/Nav";
import { TesterBar } from "@/components/TesterBar";
import { activeRound } from "@/lib/testing";
import { unreadConversations } from "@/lib/chat";
import { isAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { barsFor } from "@/lib/notices";
import { NoticeBars } from "@/components/NoticeBars";
import { Tour } from "@/components/Tour";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser();
  // Reset link or temporary password: nothing else until they've chosen their own password.
  if (u.mustChangePassword && !((await headers()).get("x-pathname") ?? "").startsWith("/welcome")) redirect("/welcome?step=1");
  const org = u.organization;
  const unread = await db.notification.count({ where: { personId: u.id, readAt: null } });
  const chats = await unreadConversations(u.id);
  const testing = (u.isTester || isAdmin(u)) && !!(await activeRound(org.id));
  const bars = await barsFor(u);
  const theme = { "--primary": org.primaryColor, "--tint": org.tintColor, "--accent": org.accentColor } as React.CSSProperties;
  return (
    <div style={theme}>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/" className="brand">
            <img src={org.iconUrl} alt="" />
            <span>
              {org.name}
              <small>ChurchFlow · Serve</small>
            </span>
          </Link>
          <TopNav admin={isAdmin(u)} unread={unread} chats={chats} />
        </div>
      </header>
      <NoticeBars bars={bars} />
      {children}
      {testing && <TesterBar />}
      {!u.tourSeenAt && !u.mustChangePassword && <Tour />}
      <BottomTabs chats={chats} />
      <p className="footer" style={{ paddingBottom: 90 }}>ChurchFlow · Powered by LeadRushAI</p>
    </div>
  );
}
