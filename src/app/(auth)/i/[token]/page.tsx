import { AuthLogo } from "@/components/AuthLogo";
import Link from "next/link";
import { redeemInviteAction } from "@/app/actions/auth";
import { peekInvite } from "@/lib/invites";

// Magic links are consumed on a button press (not on page load) so link-preview bots
// in messaging apps can't burn the one-time token.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const go = redeemInviteAction.bind(null, token);
  const inv = await peekInvite(token);
  const reset = inv?.purpose === "reset";
  if (inv && !inv.valid) {
    return (
      <div className="auth">
        <div className="box">
          <AuthLogo />
          <div className="card" style={{ textAlign: "center" }}>
            <h1>This link has expired</h1>
            <p className="muted">{reset ? "Password links work once and only for 1 hour." : "Sign-in links work once and only for 24 hours."} Ask for a new one below.</p>
            <Link className="btn block" href="/forgot">Get a new link</Link>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="auth">
      <div className="box">
        <AuthLogo />
        <div className="card" style={{ textAlign: "center" }}>
          <h1>{reset ? "Reset your password" : "Welcome to the team"}</h1>
          <p className="muted">{reset ? "Tap below, then choose a new password. This link works once." : "Tap below to sign in. This link works once."}</p>
          <form action={go}>
            <button className="btn block" type="submit">Continue</button>
          </form>
        </div>
        <p className="footer">ChurchFlow · Powered by LeadRushAI</p>
      </div>
    </div>
  );
}
