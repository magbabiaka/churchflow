import { db } from "./db";
import { emailLive, notify, smsLive } from "./messaging";
import { appUrl, randomToken, sha256 } from "./util";

/**
 * One-time, single-use sign-in link (24h). Goes by SMS when SMS is live (A2P approved),
 * otherwise by email, otherwise it lands in the admin outbox.
 */
export async function sendInvite(personId: string, kind: "invite" | "login" = "invite") {
  const p = await db.person.findUniqueOrThrow({ where: { id: personId }, include: { organization: true } });
  const org = p.organization;
  const raw = randomToken();
  const viaSms = smsLive() && !!p.phone && !p.smsOptOutAt;
  await db.invite.create({
    data: { personId, channel: viaSms ? "sms" : p.email ? "email" : "outbox", tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 24 * 3600 * 1000) },
  });
  const link = appUrl(`/i/${raw}`);
  const sms = kind === "invite"
    ? `${org.smsPrefix}: Welcome to ChurchFlow. Set up your account here (link expires in 24h): ${link}`
    : `${org.smsPrefix}: Your sign-in link (expires in 24h): ${link}`;
  // Until SMS is live, prefer email when we have one; otherwise it's LOGGED to the outbox
  // so an admin can copy the link and send it by hand.
  const person = !viaSms && emailLive() && p.email ? { ...p, phone: null } : p;
  await notify({
    org, person, kind: "invite", urgent: true, sms,
    emailSubject: kind === "invite" ? `Welcome to ${org.name} on ChurchFlow` : "Your ChurchFlow sign-in link",
    emailBody: `Hi ${p.firstName},\n\n${kind === "invite" ? `You've been added to the ${org.name} serving team on ChurchFlow. ` : ""}Use this link to sign in (it expires in 24 hours and works once):\n${link}`,
  });
  return { link };
}

export async function consumeInvite(raw: string) {
  const inv = await db.invite.findUnique({ where: { tokenHash: sha256(raw) }, include: { person: true } });
  if (!inv || inv.usedAt || inv.expiresAt < new Date() || !inv.person.active) return { ok: false as const, person: inv?.person ?? null };
  await db.invite.update({ where: { id: inv.id }, data: { usedAt: new Date() } });
  return { ok: true as const, person: inv.person };
}
