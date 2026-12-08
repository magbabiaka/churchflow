import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { bugAction } from "@/app/actions/testing";

export default async function Bug({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  await requireUser("/test/bug");
  return (
    <main className="narrow">
      <p><Link href="/test">← Checklist</Link></p>
      <div className="page-head"><div><h1>Report a problem</h1><p className="muted" style={{ margin: 0 }}>Something broken, confusing, or missing? Tell us here. We record the page and time automatically.</p></div></div>
      <Flash sp={sp} />
      <form action={bugAction} className="card">
        <input type="hidden" name="path" value={sp.from ?? ""} />
        {sp.from && <p className="hint">Page: <span className="kbd">{sp.from}</span></p>}
        <div className="field">
          <label>How bad is it?</label>
          {[["BLOCKER", "I can't do what I need to"], ["ANNOYING", "It works but it's frustrating or confusing"], ["COSMETIC", "It looks wrong / typo"], ["IDEA", "Suggestion or missing feature"]].map(([v, l]) => (
            <label key={v} className="check"><input type="radio" name="severity" value={v} defaultChecked={v === "ANNOYING"} /> {l}</label>
          ))}
        </div>
        <div className="field"><label>What happened?</label><textarea name="description" required placeholder="What were you trying to do, what did you expect, what happened instead?" /></div>
        <button className="btn block">Send report</button>
      </form>
    </main>
  );
}
