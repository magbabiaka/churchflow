import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { db } from "./db";
import type { Person, Organization, Role } from "@prisma/client";

const COOKIE = "cf_session";
const key = () => new TextEncoder().encode(process.env.SESSION_SECRET || "dev-only-secret-change-me");

export type CurrentUser = Person & { organization: Organization; leadTeamIds: string[] };

export async function createSession(personId: string, orgId: string) {
  const { sessionVersion } = await db.person.findUniqueOrThrow({ where: { id: personId }, select: { sessionVersion: true } });
  const token = await new SignJWT({ pid: personId, oid: orgId, sv: sessionVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(key());
  const jar = await cookies();
  jar.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  await db.person.update({ where: { id: personId }, data: { lastLoginAt: new Date() } });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export async function getUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key());
    const p = await db.person.findFirst({
      where: { id: String(payload.pid), organizationId: String(payload.oid), active: true },
      include: { organization: true, memberships: { where: { isLead: true } } },
    });
    if (!p) return null;
    // A password reset bumps sessionVersion, which signs out every device that signed in before it.
    if (Number(payload.sv ?? 0) !== p.sessionVersion) return null;
    const { memberships, ...rest } = p;
    return { ...rest, leadTeamIds: memberships.map((m) => m.teamId) };
  } catch {
    return null;
  }
}

export async function requireUser(next?: string): Promise<CurrentUser> {
  const u = await getUser();
  if (!u) redirect(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  return u;
}

export const ADMIN_ROLES: Role[] = ["ORG_ADMIN", "TEAM_ADMIN", "TEAM_LEAD"];

export function isAdmin(u: { role: Role }) {
  return ADMIN_ROLES.includes(u.role);
}

export async function requireAdmin(): Promise<CurrentUser> {
  const u = await requireUser("/admin");
  if (!isAdmin(u)) redirect("/");
  return u;
}

export async function requireOrgAdmin(): Promise<CurrentUser> {
  const u = await requireUser("/admin");
  if (u.role !== "ORG_ADMIN") redirect("/admin");
  return u;
}

/** Can this user manage (schedule/message) the given team? */
export function canManageTeam(u: CurrentUser, teamId: string) {
  return u.role === "ORG_ADMIN" || (isAdmin(u) && u.leadTeamIds.includes(teamId));
}

/** Can this user edit positions/qualifications for the team? (Team Leads schedule; Team Admins configure.) */
export function canConfigureTeam(u: CurrentUser, teamId: string) {
  return u.role === "ORG_ADMIN" || (u.role === "TEAM_ADMIN" && u.leadTeamIds.includes(teamId));
}

export async function hashPassword(pw: string) {
  return bcrypt.hash(pw, 10);
}

export async function checkPassword(pw: string, hash: string) {
  return bcrypt.compare(pw, hash);
}
