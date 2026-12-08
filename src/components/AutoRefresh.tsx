"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-fetches the server page every few seconds (new chat messages) and keeps the view scrolled to the newest. */
export function AutoRefresh({ seconds = 8, scrollId }: { seconds?: number; scrollId?: string }) {
  const router = useRouter();
  useEffect(() => {
    if (scrollId) document.getElementById(scrollId)?.scrollIntoView({ block: "end" });
    const t = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, seconds * 1000);
    return () => clearInterval(t);
  }, [router, seconds, scrollId]);
  return null;
}
