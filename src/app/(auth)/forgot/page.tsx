import { AuthLogo } from "@/components/AuthLogo";
import Link from "next/link";
import { requestLinkAction } from "@/app/actions/auth";
import { Flash } from "@/components/ui";

export default async function Forgot({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  return (
    <div className="auth">
      <div className="box">
        <AuthLogo />
        <div className="card">
          <h1 style={{ textAlign: "center" }}>Get a sign-in link</h1>
          <p className="muted" style={{ textAlign: "center" }}>We&apos;ll text you a link. Tap it to set a new password (or to set up your account if you&apos;re new).</p>
          <Flash sp={sp} />
          <form action={requestLinkAction}>
            <div className="field">
              <label htmlFor="identifier">Mobile number or email</label>
              <input id="identifier" name="identifier" required placeholder="(404) 555-0123" />
            </div>
            <button className="btn block" type="submit">Text me a sign-in link</button>
          </form>
          <p style={{ textAlign: "center", marginTop: 14, marginBottom: 0 }}><Link href="/login">Back to sign in</Link></p>
        </div>
      </div>
    </div>
  );
}
