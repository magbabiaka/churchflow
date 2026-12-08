import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatPhone } from "@/lib/util";
import { Flash } from "@/components/ui";
import { setPasswordAction } from "@/app/actions/auth";
import { updateProfileAction } from "@/app/actions/volunteer";

// First-login flow: 1) set password  2) confirm info  3) add time off (or skip)
export default async function Welcome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const step = u.passwordHash ? Number(sp.step ?? 2) : 1;
  return (
    <main className="narrow">
      <div className="page-head"><div><h1>Welcome, {u.firstName}</h1><p className="muted" style={{ margin: 0 }}>Step {step} of 3</p></div></div>
      <Flash sp={sp} />
      {step === 1 && (
        <div className="card">
          <h2>Create a password</h2>
          <p className="muted">You&apos;ll sign in with your mobile number and this password.</p>
          <form action={setPasswordAction}>
            <input type="hidden" name="next" value="/welcome?step=2" />
            <div className="field"><label>Password</label><input name="password" type="password" minLength={8} autoComplete="new-password" required /></div>
            <div className="field"><label>Confirm password</label><input name="confirm" type="password" minLength={8} autoComplete="new-password" required /></div>
            <button className="btn">Continue</button>
          </form>
        </div>
      )}
      {step === 2 && (
        <div className="card">
          <h2>Check your info</h2>
          <form action={updateProfileAction}>
            <input type="hidden" name="return" value="/welcome?step=3" />
            <div className="fields">
              <div className="field"><label>First name</label><input name="firstName" defaultValue={u.firstName} required /></div>
              <div className="field"><label>Last name</label><input name="lastName" defaultValue={u.lastName} required /></div>
            </div>
            <div className="fields">
              <div className="field"><label>Mobile</label><input name="phone" defaultValue={formatPhone(u.phone)} /></div>
              <div className="field"><label>Email</label><input name="email" type="email" defaultValue={u.email ?? ""} /></div>
            </div>
            <button className="btn">Looks good</button>
          </form>
        </div>
      )}
      {step === 3 && (
        <div className="card">
          <h2>Any dates you can&apos;t serve?</h2>
          <p className="muted">Add time off now so you&apos;re never scheduled on those days. You can always do this later.</p>
          <div className="row">
            <Link className="btn" href="/time-off">Add time off</Link>
            <Link className="btn secondary" href="/?ok=You're%20all%20set.%20Welcome%20to%20the%20team!">Skip for now</Link>
          </div>
        </div>
      )}
    </main>
  );
}
