"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Bar } from "@/lib/notices";
import { dismissNoticeAction } from "@/app/actions/notices";

const SHOW = 2;
const ICON = { urgent: "!", important: "!", info: "i" } as const;

export function NoticeBars({ bars }: { bars: Bar[] }) {
  const path = usePathname();
  const router = useRouter();
  const [hidden, setHidden] = useState<string[]>([]);
  const [, start] = useTransition();
  // Skip a reminder on the page that already shows it, and on the page its button goes to.
  const visible = bars.filter((b) => !hidden.includes(b.key) && !b.hideOn?.includes(path) && !(b.personal && b.href === path));
  if (!visible.length || path === "/notices") return null;
  const shown = visible.slice(0, SHOW);
  const more = visible.length - shown.length;

  return (
    <div className="notices" role="region" aria-label="Things that need your attention">
      {shown.map((b) => (
        <div key={b.key} className={`notice ${b.level}`} role={b.level === "urgent" ? "alert" : "status"}>
          <span className="notice-icon" aria-hidden>{ICON[b.level]}</span>
          <p>{b.text}</p>
          {b.href && (
            /^https?:/.test(b.href)
              ? <a className="notice-cta" href={b.href} target="_blank" rel="noopener noreferrer">{b.cta}</a>
              : <Link className="notice-cta" href={b.href}>{b.cta}</Link>
          )}
          {b.dismissible && b.noticeId && (
            <button
              className="notice-x" aria-label="Hide this notice"
              onClick={() => { setHidden((h) => [...h, b.key]); start(async () => { await dismissNoticeAction(b.noticeId!); router.refresh(); }); }}
            >×</button>
          )}
        </div>
      ))}
      {more > 0 && <Link href="/notices" className="notices-more">+{more} more {more === 1 ? "notice" : "notices"}</Link>}
    </div>
  );
}
