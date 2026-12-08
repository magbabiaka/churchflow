"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { checkPassword, createSession, destroySession, hashPassword, requireUser } from "@/lib/auth";
import { consumeInvite, sendInvite } from "@/lib/invites";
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
  back("/forgot", { ok: "If that number or email is on the team, a sign-in link is on its way. It expires in 24 hours." });
}

export async function redeemInviteAction(token: string) {
  const r = await consumeInvite(token);
  if (!r.ok || !r.person) back("/forgot", { err: "That link has expired or was already used. Request a new one below." });
  await createSession(r.person.id, r.person.organizationId);
  redirect(r.person.passwordHash ? "/" : "/welcome");
}

export async function setPasswordAction(fd: FormData) {
  const u = await requireUser();
  const pw = str(fd, "password");
  const next = str(fd, "next") || "/welcome?step=2";
  if (pw.length < 8) back("/welcome", { err: "Use at least 8 characters." });
  if (pw !== str(fd, "confirm")) back("/welcome", { err: "Passwords don't match." });
  await db.person.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(pw), mustChangePassword: false } });
  redirect(next);
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}
