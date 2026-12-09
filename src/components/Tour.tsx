"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { markTourSeenAction } from "@/app/actions/volunteer";

const SLIDES = [
  { title: "Welcome to ChurchFlow!", body: "This is where you see when you serve, say yes or no, and find a backup. It takes about a minute to learn.", icon: "👋" },
  { title: "Your next date is on top", body: "Tap Schedule. The big blue card shows your next date. Tap Accept to say yes, or I can't make it if you can't come.", icon: "📅" },
  { title: "You can also just text back", body: "When we text you a new date, reply YES or NO. That's it. We text back to say we got it.", icon: "💬" },
  { title: "Can't make it? Ask a teammate", body: "Tap I can't make it, then pick who to ask. You stay on the schedule until someone says yes.", icon: "🤝" },
  { title: "Help is always here", body: "Tap the ? at the top any time for simple step-by-step help.", icon: "❓" },
];

export function Tour() {
  const path = usePathname();
  const [i, setI] = useState(0);
  const [open, setOpen] = useState(true);
  const dialog = useRef<HTMLDivElement>(null);
  const skip = ["/welcome", "/help", "/test"].some((p) => path.startsWith(p));

  const close = () => { setOpen(false); markTourSeenAction(); };

  useEffect(() => {
    if (!open || skip) return;
    dialog.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, skip]);

  if (!open || skip) return null;
  const s = SLIDES[i];
  const last = i === SLIDES.length - 1;
  return (
    <div className="tour-backdrop">
      <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title" tabIndex={-1} ref={dialog}>
        <div className="tour-icon" aria-hidden>{s.icon}</div>
        <h2 id="tour-title">{s.title}</h2>
        <p>{s.body}</p>
        <div className="tour-dots" aria-label={`Step ${i + 1} of ${SLIDES.length}`}>
          {SLIDES.map((_, n) => <span key={n} className={n === i ? "on" : ""} />)}
        </div>
        <div className="tour-actions">
          {last ? (
            <>
              <Link href="/help" className="btn secondary" onClick={close}>Open Help</Link>
              <button className="btn" onClick={close}>Got it!</button>
            </>
          ) : (
            <>
              <button className="btn ghost" onClick={close}>Skip</button>
              <button className="btn" onClick={() => setI(i + 1)}>Next</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
