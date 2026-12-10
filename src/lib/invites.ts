import { db } from "./db";
import { emailLive, notify, smsLive } from "./messaging";
import { appUrl, randomToken, sha256 } from "./util";

export const RESET_MINUTES = 60;

/**
 * One-time, single-use link. Goes by SMS when SMS is live (A2P approved), otherwise by email,
 * otherwise it lands in the admin outbox.
 *  - "invite": first-time setup (24h)
 *  - "signin": plain sign-in link for someone who has a password (24h), e.g. a tester re-joining
 *  - "login":  "Forgot password". Becomes a reset link (1h) that must end in a new password;
 *              someone with no password yet gets the first-time setup instead.
 */
export async function sendInvite(personId: string, kind: "invite" | "login" | "signin" = "invite") {
  const p = await db.person.findUniqueOrThrow({ where: { id: personId }, include: { organization: true } });
  const org = p.organization;
  const raw = randomToken();
  const viaSms = smsLive() && !!p.phone && !p.smsOptOutAt;
  const purpose = kind === "login" && p.passwordHash ? "reset" : "invite";
  const ttl = purpose === "reset" ? RESET_MINUTES * 60_000 : 24 * 3600_000;
  if (purpose === "reset") {
    // Only the newest reset link works.
    await db.invite.updateMany({ where: { personId, purpose: "reset", usedAt: null }, data: { usedAt: new Date() } });
  }
  await db.invite.create({
    data: { personId, purpose, channel: viaSms ? "sms" : p.email ? "email" : "outbox", tokenHash: sha256(raw), expiresAt: new Date(Date.now() + ttl) },
  });
  const link = appUrl(`/i/${raw}`);
  if (purpose === "reset") {
    const person = !viaSms && emailLive() && p.email ? { ...p, phone: null } : p;
    await notify({
      org, person, kind: "invite", urgent: true,
      sms: `${org.smsPrefix}: Reset your ChurchFlow password here (works once, expires in 1 hour): ${link}`,
      emailSubject: "Reset your ChurchFlow password",
      emailBody: `Hi ${p.firstName},\n\nUse this link to set a new ChurchFlow password. It works once and expires in 1 hour:\n${link}\n\nIf you didn't ask for this, you can ignore this message.`,
    });
    return { link };
  }
  const sms = kind === "invite" && !p.passwordHash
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
  return { ok: true as const, person: inv.person, purpose: inv.purpose };
}

/** Look at a link without using it up (so the page can say what it's for). */
export async function peekInvite(raw: string) {
  const inv = await db.invite.findUnique({ where: { tokenHash: sha256(raw) } });
  if (!inv) return null;
  return { purpose: inv.purpose, valid: !inv.usedAt && inv.expiresAt > new Date() };
}
