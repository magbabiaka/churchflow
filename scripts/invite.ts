// Print (and send, if SMS/email is live) a one-time sign-in link for a person.
//   npm run invite -- +14045933944
import { db } from "../src/lib/db";
import { sendInvite } from "../src/lib/invites";
import { normalizePhone } from "../src/lib/util";

async function main() {
  const arg = process.argv[2];
  if (!arg) throw new Error("Usage: npm run invite -- <phone or email>");
  const phone = normalizePhone(arg);
  const p = await db.person.findFirst({ where: phone ? { phone } : { email: arg.toLowerCase() } });
  if (!p) throw new Error(`No person found for ${arg}`);
  const { link } = await sendInvite(p.id);
  console.log(`Sign-in link for ${p.firstName} ${p.lastName} (valid 24h):\n${link}`);
}
main().finally(() => db.$disconnect());
