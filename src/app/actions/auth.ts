"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { checkPassword, createSession, destroySession, hashPassword, requireUser } from "@/lib/auth";
import { consumeInvite, sendInvite } from "@/lib/invites";
import { notify } from "@/lib/messaging";
import { normalizePhone } from "@/lib/util";
import { back, str } from "@/lib/flash";

async function findByIdentifier(id: string) {
  const phone = normalizePhone(id);
  if (phone) return db.person.findFirst({ where: { phone, active: true } });
  if (id.includes("@")) return db.person.findFirst({ where: { email: { equals: id, mode: "insensitive" }, active: true } });
  return null;
}

function safeNext(n: string) {
  return n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

export async function loginAction(fd: FormData) {
  const id = str(fd, "identifier");
  const pw = str(fd, "password");
  const next = safeNext(str(fd, "next") || "/");
  const p = await findByIdentifier(id);
  if (!p || !p.passwordHash || !(await checkPassword(pw, p.passwordHash))) {
    back(`/login?next=${encodeURIComponent(next)}`, { err: p && !p.passwordHash ? "You haven't set a password yet — use “Text me a sign-in link”." : "That phone/email and password don't match." });
  }
  await createSession(p.id, p.organizationId);
  if (p.mustChangePassword) redirect("/welcome?step=1&reset=1");
  const adminRoles = ["ORG_ADMIN", "TEAM_ADMIN", "TEAM_LEAD"];
  redirect(next === "/" && adminRoles.includes(p.role) ? "/admin" : next);
}

export async function requestLinkAction(fd: FormData) {
  const id = str(fd, "identifier");
  const p = await findByIdentifier(id);
  // Same response either way, so the form can't be used to discover who has an account.
  if (p) await sendInvite(p.id, "login");
  back("/forgot", { ok: "If that number or email is on the team, a link is on its way. Check your texts. It works once and expires in 1 hour." });
}

export async function redeemInviteAction(token: string) {
  const r = await consumeInvite(token);
  if (!r.ok || !r.person) back("/forgot", { err: "That link has expired or was already used. Request a new one below." });
  if (r.purpose === "reset") {
    // They must choose a new password before anything else (the layout holds them on /welcome until they do).
    await db.person.update({ where: { id: r.person.id }, data: { mustChangePassword: true } });
    await createSession(r.person.id, r.person.organizationId);
    // Remembered for this browser only, so the reset screen survives typos and wandering off.
    (await cookies()).set("cf_reset", "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 3600 });
    redirect("/welcome?step=1");
  }
  await createSession(r.person.id, r.person.organizationId);
  redirect(r.person.passwordHash ? "/" : "/welcome");
}

export async function setPasswordAction(fd: FormData) {
  const u = await requireUser();
  const pw = str(fd, "password");
  const jar = await cookies();
  const forgot = jar.get("cf_reset")?.value === "1";
  const next = forgot ? "/?ok=Password+updated.+You%27re+all+set." : str(fd, "next") || "/welcome?step=2";
  if (pw.length < 8) back("/welcome?step=1", { err: "Use at least 8 characters." });
  if (pw !== str(fd, "confirm")) back("/welcome?step=1", { err: "Passwords don't match." });
  if (forgot) jar.delete("cf_reset");
  const replacing = !!u.passwordHash; // a reset or a temporary password, not first-time setup
  await db.person.update({
    where: { id: u.id },
    data: { passwordHash: await hashPassword(pw), mustChangePassword: false, ...(replacing ? { sessionVersion: { increment: 1 } } : {}) },
  });
  if (replacing) {
    await createSession(u.id, u.organizationId); // keep this device signed in; every other one is signed out
    await notify({
      org: u.organization, person: u, kind: "security", urgent: true,
      sms: `${u.organization.smsPrefix}: Your ChurchFlow password was just changed. If this wasn't you, contact your team lead.`,
      emailSubject: "Your ChurchFlow password was changed",
      emailBody: `Hi ${u.firstName},\n\nYour ChurchFlow password was just changed, and other phones and computers were signed out.\n\nIf this wasn't you, contact your team lead right away.`,
    });
  }
  redirect(next);
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}
