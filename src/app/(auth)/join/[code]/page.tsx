import { AuthLogo } from "@/components/AuthLogo";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getUser } from "@/lib/auth";
import { roundOpen } from "@/lib/testing";
import { fmtDateOnly, localDate } from "@/lib/tz";
import { Flash } from "@/components/ui";
import { joinAction } from "@/app/actions/testing";

export const dynamic = "force-dynamic";

// The ONE link Bayo shares with testers.
export default async function Join({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string>> }) {
  const { code } = await params;
  const sp = await searchParams;
  const round = await db.testRound.findUnique({ where: { joinCode: code } });
  if (!round) notFound();
  const org = await db.organization.findUniqueOrThrow({ where: { id: round.organizationId } });
  const u = await getUser();
  if (u && u.isTester) redirect("/test");
  const open = roundOpen(round);
  const tz = org.timezone;
  const action = joinAction.bind(null, code);
  return (
    <div className="auth">
      <div className="box">
        <AuthLogo />
        <div className="card">
          <h1 style={{ textAlign: "center" }}>Help us test ChurchFlow</h1>
          <p className="muted" style={{ textAlign: "center" }}>
            {round.name} · {fmtDateOnly(localDate(round.startsAt, tz))} – {fmtDateOnly(localDate(round.endsAt, tz))}
          </p>
          <div className="card tint" style={{ fontSize: 14 }}>
            You&apos;ll get a few practice assignments (not real services) and a short checklist. Each task takes 1–3 minutes, and the app records your answers and timing automatically. Plan on about <strong>20–30 minutes</strong> in total, and you can spread it out.
          </div>
          <Flash sp={sp} />
          {!open ? (
            <p className="flash err">This test round {new Date() < round.startsAt ? "hasn't started yet" : "has ended"}. Thank you!</p>
          ) : (
            <form action={action}>
              <input type="hidden" name="openedAt" value={Date.now()} />
              <div className="fields">
                <div className="field"><label>First name</label><input name="firstName" required autoComplete="given-name" /></div>
                <div className="field"><label>Last name</label><input name="lastName" required autoComplete="family-name" /></div>
              </div>
              <div className="field"><label>Mobile number</label><input name="phone" type="tel" required placeholder="(404) 555-0123" autoComplete="tel" /></div>
              <div className="field"><label>Email (optional)</label><input name="email" type="email" autoComplete="email" /></div>
              <div className="field"><label>Create a password</label><input name="password" type="password" minLength={8} required autoComplete="new-password" /><div className="hint">At least 8 characters. You&apos;ll sign in with your mobile number and this password.</div></div>
              <label className="check" style={{ alignItems: "flex-start" }}><input type="checkbox" name="consent" required style={{ marginTop: 4 }} /> <span>I agree to receive test scheduling texts from {org.smsPrefix}. Msg &amp; data rates may apply. Reply STOP to opt out.</span></label>
              <button className="btn block" style={{ marginTop: 10 }}>Start testing</button>
            </form>
          )}
          <p style={{ textAlign: "center", marginTop: 14, marginBottom: 0 }}><Link href="/login?next=/test">Already joined? Sign in</Link></p>
        </div>
        <p className="footer">ChurchFlow · Powered by LeadRushAI</p>
      </div>
    </div>
  );
}
