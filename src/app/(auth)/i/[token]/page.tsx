import { redeemInviteAction } from "@/app/actions/auth";

// Magic links are consumed on a button press (not on page load) so link-preview bots
// in messaging apps can't burn the one-time token.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const go = redeemInviteAction.bind(null, token);
  return (
    <div className="auth">
      <div className="box">
        <img className="logo" src="/brand/tkca-logo-full.png" alt="The King's Court Atlanta" />
        <div className="card" style={{ textAlign: "center" }}>
          <h1>Welcome to the team</h1>
          <p className="muted">Tap below to sign in. This link works once.</p>
          <form action={go}>
            <button className="btn block" type="submit">Continue</button>
          </form>
        </div>
        <p className="footer">ChurchFlow · Powered by LeadRushAI</p>
      </div>
    </div>
  );
}
