"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const icons: Record<string, React.ReactNode> = {
  schedule: <path d="M8 2v3M16 2v3M3.5 9h17M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 19 20.5H5A1.5 1.5 0 0 1 3.5 19V6A1.5 1.5 0 0 1 5 4.5Z" />,
  services: <path d="M4 6h16M4 12h16M4 18h10" />,
  timeoff: <path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />,
  team: <path d="M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM22 19v-1a4 4 0 0 0-3-3.87M16 4.13a3 3 0 0 1 0 5.75" />,
  messages: <path d="M21 12a8 8 0 0 1-11.8 7L4 20.5l1.5-4.6A8 8 0 1 1 21 12Z" />,
  profile: <path d="M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />,
};

const items = [
  { href: "/", label: "Schedule", icon: "schedule" },
  { href: "/services", label: "Services", icon: "services" },
  { href: "/messages", label: "Messages", icon: "messages" },
  { href: "/time-off", label: "Time Off", icon: "timeoff" },
  { href: "/team", label: "Team", icon: "team" },
  { href: "/profile", label: "Profile", icon: "profile" },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path.startsWith(href);
}

export function TopNav({ admin, unread, chats = 0 }: { admin: boolean; unread: number; chats?: number }) {
  const path = usePathname();
  return (
    <>
      <nav className="topnav vol">
        {items.map((i) => (
          <Link key={i.href} href={i.href} className={isActive(path, i.href) ? "active" : ""}>{i.label}{i.icon === "messages" && chats > 0 && <span className="count">{chats}</span>}</Link>
        ))}
      </nav>
      <nav className="topnav" style={{ marginLeft: 0 }}>
        <Link href="/help" className={`bell ${path === "/help" ? "active" : ""}`} aria-label="Help: how to use ChurchFlow">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: "middle" }}><circle cx="12" cy="12" r="10" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" /></svg>
        </Link>
        <Link href="/notifications" className={`bell ${path === "/notifications" ? "active" : ""}`} aria-label="Notifications">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: "middle" }}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" /></svg>
          {unread > 0 && <span className="dot" />}
        </Link>
        {admin && <Link href="/admin" className={`pill ${path.startsWith("/admin") ? "active" : ""}`}>Admin</Link>}
      </nav>
    </>
  );
}

export function BottomTabs({ chats = 0 }: { chats?: number }) {
  const path = usePathname();
  return (
    <nav className="tabs">
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={isActive(path, i.href) ? "active" : ""}>
          <span style={{ position: "relative" }}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{icons[i.icon]}</svg>
            {i.icon === "messages" && chats > 0 && <span className="count" style={{ position: "absolute", top: -6, right: -10 }}>{chats}</span>}
          </span>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

export function AdminNav({ orgAdmin }: { orgAdmin: boolean }) {
  const path = usePathname();
  const links = [
    { href: "/admin", label: "Dashboard" },
    { href: "/admin/schedule", label: "Board" },
    { href: "/admin/services", label: "Services" },
    { href: "/admin/people", label: "People" },
    { href: "/admin/serving", label: "Who serves where" },
    { href: "/admin/availability", label: "Availability" },
    { href: "/admin/insights", label: "Growth" },
    { href: "/admin/teams", label: "Positions" },
    { href: "/admin/messages", label: "Messages" },
    { href: "/admin/notices", label: "Notices" },
    { href: "/admin/outbox", label: "Outbox" },
    ...(orgAdmin ? [{ href: "/admin/testing", label: "Testing" }] : []),
    ...(orgAdmin ? [{ href: "/admin/settings", label: "Settings" }, { href: "/admin/audit", label: "Audit" }] : []),
  ];
  return (
    <nav className="admin-nav">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className={(l.href === "/admin" ? path === "/admin" : path.startsWith(l.href)) ? "active" : ""}>{l.label}</Link>
      ))}
    </nav>
  );
}
