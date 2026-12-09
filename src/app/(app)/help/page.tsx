import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { helpTopics } from "@/lib/help";
import { replayTourAction } from "@/app/actions/volunteer";

export const metadata = { title: "Help · ChurchFlow" };

export default async function Help() {
  const u = await requireUser("/help");
  const topics = helpTopics(u.organization);
  return (
    <main className="narrow help">
      <div className="page-head"><div><h1>How to use ChurchFlow</h1><p className="muted" style={{ margin: 0 }}>Pick what you want to do.</p></div></div>

      <nav className="card help-index" aria-label="Help topics">
        <ul>{topics.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.title}</a></li>)}</ul>
      </nav>

      {topics.map((t) => (
        <section key={t.id} id={t.id} className="card help-topic">
          <h2>{t.title}</h2>
          <p className="muted">{t.why}</p>
          <ol className="help-steps">
            {t.steps.map((s, i) => (
              <li key={i}>{s.text}{s.tap && <> <strong className="tap">{s.tap}</strong></>}</li>
            ))}
          </ol>
          <p className="help-done">✅ {t.done}</p>
          {t.tip && <p className="hint">💡 {t.tip}</p>}
          {t.href && <Link className="btn secondary sm" href={t.href}>{t.go}</Link>}
        </section>
      ))}

      <section className="card tint">
        <h2>Our texts</h2>
        <ul className="help-steps plain">
          <li>Reply <strong>YES</strong> or <strong>NO</strong> to answer.</li>
          <li>Reply <strong>HELP</strong> if you're stuck.</li>
          <li>Reply <strong>STOP</strong> to stop all texts. Reply <strong>START</strong> to turn them back on.</li>
        </ul>
        <p className="hint">Still stuck? Ask your team lead. They can help with anything here.</p>
        <form action={replayTourAction}><button className="btn ghost sm">Show me the quick tour again</button></form>
      </section>
    </main>
  );
}
