import Link from "next/link";
import { redirect } from "next/navigation";
import { loginAction } from "@/app/actions/auth";
import { Flash } from "@/components/ui";
import { getUser } from "@/lib/auth";

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  if (await getUser()) redirect(sp.next || "/");
  return (
    <div className="auth">
      <div className="box">
        <img className="logo" src="/brand/tkca-logo-full.png" alt="The King's Court Atlanta" />
        <div className="card">
          <h1 style={{ textAlign: "center" }}>Sign in</h1>
          <p className="muted" style={{ textAlign: "center" }}>Your serving schedule, swaps and time off.</p>
          <Flash sp={sp} />
          <form action={loginAction}>
            <input type="hidden" name="next" value={sp.next ?? "/"} />
            <div className="field">
              <label htmlFor="identifier">Mobile number or email</label>
              <input id="identifier" name="identifier" autoComplete="username" required placeholder="(404) 555-0123" />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" name="password" type="password" autoComplete="current-password" required />
            </div>
            <button className="btn block" type="submit">Sign in</button>
          </form>
          <p style={{ textAlign: "center", marginTop: 14, marginBottom: 0 }}>
            <Link href="/forgot">First time, or forgot your password? Get a sign-in link</Link>
          </p>
        </div>
        <p className="footer"><Link href="/privacy">Privacy Policy</Link> · <Link href="/sms-terms">SMS Terms</Link><br />ChurchFlow · Powered by LeadRushAI</p>
      </div>
    </div>
  );
}
