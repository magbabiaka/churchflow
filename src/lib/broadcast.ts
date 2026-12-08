// Mass messaging to selected people or whole teams, with a meeting/Zoom template,
// scheduling, reminders, opt-out fallback to email, and quiet-hours respect.

import { db } from "./db";
import { ics, sendEmail, sendSms } from "./messaging";
import { fmtLong, fmtService } from "./tz";
import { smsSegments } from "./util";
import type { Broadcast, Organization, Person } from "@prisma/client";

export type Audience = {
  all?: boolean;          // everyone on any team (scoped to the author's teams if not org admin)
  teamIds?: string[];
  positionIds?: string[];
  serviceId?: string;     // people serving at a service
  personIds?: string[];   // hand-picked
};

export async function resolveAudience(orgId: string, aud: Audience, scopeTeamIds: string[] | null): Promise<Person[]> {
  const ids = new Set<string>();
  const teamFilter = scopeTeamIds ? { teamId: { in: scopeTeamIds } } : {};
  if (aud.all) {
    const ms = await db.teamMembership.findMany({ where: { team: { organizationId: orgId, archivedAt: null }, ...teamFilter } });
    ms.forEach((m) => ids.add(m.personId));
  }
  if (aud.teamIds?.length) {
    const allowed = scopeTeamIds ? aud.teamIds.filter((t) => scopeTeamIds.includes(t)) : aud.teamIds;
    const ms = await db.teamMembership.findMany({ where: { teamId: { in: allowed } } });
    ms.forEach((m) => ids.add(m.personId));
  }
  if (aud.positionIds?.length) {
    const qs = await db.qualification.findMany({ where: { positionId: { in: aud.positionIds }, position: { organizationId: orgId, ...(scopeTeamIds ? { teamId: { in: scopeTeamIds } } : {}) } } });
    qs.forEach((q) => ids.add(q.personId));
  }
  if (aud.serviceId) {
    const as = await db.assignment.findMany({ where: { serviceId: aud.serviceId, organizationId: orgId, status: { not: "DECLINED" }, ...(scopeTeamIds ? { position: { teamId: { in: scopeTeamIds } } } : {}) } });
    as.forEach((a) => ids.add(a.personId));
  }
  aud.personIds?.forEach((id) => ids.add(id));
  return db.person.findMany({ where: { id: { in: [...ids] }, organizationId: orgId, active: true }, orderBy: { firstName: "asc" } });
}

export function composeText(org: Organization, b: Pick<Broadcast, "body" | "meetingTitle" | "meetingAt" | "meetingUrl">) {
  const parts = [`${org.smsPrefix}: ${b.body.trim()}`];
  if (b.meetingTitle || b.meetingAt || b.meetingUrl) {
    const when = b.meetingAt ? fmtService(b.meetingAt, org.timezone) : "";
    parts.push([b.meetingTitle, when].filter(Boolean).join(" – "));
    if (b.meetingUrl) parts.push(`Join: ${b.meetingUrl}`);
  }
  return parts.join("\n");
}

function personalize(text: string, p: Person, teamName?: string) {
  return text.replace(/\{first_name\}/g, p.firstName).replace(/\{team\}/g, teamName ?? "team");
}

export async function previewBroadcast(b: Broadcast & { organization: Organization }, scope: string[] | null) {
  const people = await resolveAudience(b.organizationId, b.audience as Audience, scope);
  const text = composeText(b.organization, b);
  const wantsSms = b.channel !== "EMAIL";
  const smsable = people.filter((p) => p.phone && !p.smsOptOutAt);
  const optedOut = people.filter((p) => p.smsOptOutAt);
  const noPhone = people.filter((p) => !p.phone);
  const segments = smsSegments(personalize(text, people[0] ?? ({ firstName: "Name" } as Person)));
  const smsCount = wantsSms ? smsable.length : 0;
  return {
    people, text, segments, smsCount,
    optedOut, noPhone,
    emailFallback: wantsSms ? [...optedOut, ...noPhone].filter((p) => p.email).length : 0,
    unreachable: people.filter((p) => (!p.phone || p.smsOptOutAt) && !p.email).length,
    estCost: +(smsCount * segments * 0.0083).toFixed(2), // US SMS list price; carrier fees extra
  };
}

export async function sendBroadcast(broadcastId: string, scope: string[] | null) {
  const b = await db.broadcast.findUniqueOrThrow({ where: { id: broadcastId }, include: { organization: true } });
  if (b.status === "SENT") return 0;
  const org = b.organization;
  const people = await resolveAudience(org.id, b.audience as Audience, scope);
  const base = composeText(org, b);
  const invite = b.meetingAt
    ? ics({ uid: b.id, title: b.meetingTitle || "Team meeting", start: b.meetingAt, minutes: 60, url: b.meetingUrl ?? undefined, org: org.name })
    : undefined;
  const subject = b.meetingTitle ? `${b.meetingTitle}${b.meetingAt ? " – " + fmtLong(b.meetingAt, org.timezone) : ""}` : `${org.smsPrefix} announcement`;
  for (const p of people) {
    const text = personalize(base, p);
    const sms = b.channel !== "EMAIL" && p.phone && !p.smsOptOutAt;
    const email = (b.channel !== "SMS" || !sms) && p.email;
    if (sms) await sendSms({ org, person: p, to: p.phone!, body: text + (b.channel !== "EMAIL" ? "\nReply STOP to opt out." : ""), kind: "broadcast", broadcastId: b.id, urgent: b.urgent });
    if (email) await sendEmail({ org, person: p, to: p.email!, subject, text: text.replace(`${org.smsPrefix}: `, ""), kind: "broadcast", broadcastId: b.id, ics: invite });
    if (!sms && !email) await db.message.create({ data: { organizationId: org.id, personId: p.id, channel: "SMS", to: "-", body: text, kind: "broadcast", status: "SKIPPED", error: "No reachable phone or email", broadcastId: b.id } });
  }
  await db.broadcast.update({ where: { id: b.id }, data: { status: "SENT", sentAt: new Date(), recipientCount: people.length } });
  return people.length;
}

async function scopeFor(authorId: string): Promise<string[] | null> {
  const a = await db.person.findUnique({ where: { id: authorId }, include: { memberships: { where: { isLead: true } } } });
  if (!a || a.role === "ORG_ADMIN") return null;
  return a.memberships.map((m) => m.teamId);
}

/** Scheduler: send scheduled broadcasts and meeting reminders. */
export async function broadcastTick(now = new Date()) {
  const due = await db.broadcast.findMany({ where: { status: "SCHEDULED", scheduledAt: { lte: now } } });
  for (const b of due) await sendBroadcast(b.id, await scopeFor(b.authorId));
  const reminders = await db.broadcast.findMany({
    where: { status: "SENT", reminderMins: { not: null }, reminderSentAt: null, meetingAt: { gt: now } },
    include: { organization: true },
  });
  let r = 0;
  for (const b of reminders) {
    if (b.meetingAt!.getTime() - b.reminderMins! * 60000 > now.getTime()) continue;
    const org = b.organization;
    const people = await resolveAudience(org.id, b.audience as Audience, await scopeFor(b.authorId));
    const text = `${org.smsPrefix}: Reminder – ${b.meetingTitle || "meeting"} starts ${fmtService(b.meetingAt!, org.timezone)}.${b.meetingUrl ? ` Join: ${b.meetingUrl}` : ""}`;
    for (const p of people) {
      if (b.channel !== "EMAIL" && p.phone && !p.smsOptOutAt) await sendSms({ org, person: p, to: p.phone, body: text, kind: "broadcast", broadcastId: b.id, urgent: true });
      else if (p.email) await sendEmail({ org, person: p, to: p.email, subject: `Reminder: ${b.meetingTitle || "meeting"}`, text, kind: "broadcast", broadcastId: b.id });
    }
    await db.broadcast.update({ where: { id: b.id }, data: { reminderSentAt: now } });
    r++;
  }
  return { sent: due.length, reminders: r };
}

export { scopeFor };
