"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { canConfigureTeam, canManageTeam, requireAdmin, requireOrgAdmin, type CurrentUser } from "@/lib/auth";
import { back, errMsg, str, strs } from "@/lib/flash";
import { createAssignment, decidePositionRequest, publishService } from "@/lib/engine";
import { sendInvite } from "@/lib/invites";
import { normalizePhone } from "@/lib/util";
import { localDate, zonedToUtc } from "@/lib/tz";
import { sendEvening, sendMorning } from "@/lib/lineup";
import { scopeFor, sendBroadcast } from "@/lib/broadcast";
import { handleInbound } from "@/lib/inbound";
import { tick } from "@/lib/scheduler";
import type { Role } from "@prisma/client";

async function audit(u: CurrentUser, action: string, detail: object) {
  await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action, detail } });
}

const ROLES: Role[] = ["ORG_ADMIN", "TEAM_ADMIN", "TEAM_LEAD", "LEADERSHIP", "VOLUNTEER"];

// ------------------------------------------------------------ people

export async function savePersonAction(fd: FormData) {
  const u = await requireAdmin();
  const id = str(fd, "id");
  const ret = id ? `/admin/people/${id}` : "/admin/people";
  const firstName = str(fd, "firstName"), lastName = str(fd, "lastName");
  const phone = normalizePhone(str(fd, "phone"));
  const email = str(fd, "email").toLowerCase() || null;
  if (!firstName || !lastName) back(ret, { err: "First and last name are required." });
  if (str(fd, "phone") && !phone) back(ret, { err: "That phone number doesn't look right." });
  if (phone) {
    const dup = await db.person.findFirst({ where: { organizationId: u.organizationId, phone, ...(id ? { id: { not: id } } : {}) } });
    if (dup) back(ret, { err: `That number already belongs to ${dup.firstName} ${dup.lastName}.` });
  }
  let role = (str(fd, "role") || "VOLUNTEER") as Role;
  if (!ROLES.includes(role)) role = "VOLUNTEER";
  if (u.role !== "ORG_ADMIN" && ["ORG_ADMIN", "TEAM_ADMIN", "LEADERSHIP"].includes(role)) role = "VOLUNTEER";

  if (id) {
    const existing = await db.person.findFirstOrThrow({ where: { id, organizationId: u.organizationId } });
    if (existing.role === "ORG_ADMIN" && role !== "ORG_ADMIN") {
      const admins = await db.person.count({ where: { organizationId: u.organizationId, role: "ORG_ADMIN", active: true } });
      if (admins <= 1) back(ret, { err: "You can't remove the last Org Admin." });
    }
    if (u.role !== "ORG_ADMIN" && existing.role !== role) back(ret, { err: "Only an Org Admin can change roles." });
    await db.person.update({ where: { id }, data: { firstName, lastName, phone, email, role } });
    await audit(u, "person.update", { personId: id, role });
    back(ret, { ok: "Saved." });
  }
  const p = await db.person.create({ data: { organizationId: u.organizationId, firstName, lastName, phone, email, role } });
  for (const teamId of strs(fd, "teamIds")) {
    if (canManageTeam(u, teamId)) await db.teamMembership.create({ data: { personId: p.id, teamId } });
  }
  await audit(u, "person.create", { personId: p.id });
  if (str(fd, "invite") === "on") await sendInvite(p.id);
  back(`/admin/people/${p.id}`, { ok: `${firstName} added${str(fd, "invite") === "on" ? " and invited" : ""}.` });
}

export async function invitePersonAction(fd: FormData) {
  const u = await requireAdmin();
  const p = await db.person.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  await sendInvite(p.id);
  await audit(u, "person.invite", { personId: p.id });
  back(str(fd, "return") || `/admin/people/${p.id}`, { ok: `Invite sent to ${p.firstName}. Until SMS is live, copy the link from the Outbox.` });
}

export async function inviteAllAction() {
  const u = await requireAdmin();
  const people = await db.person.findMany({ where: { organizationId: u.organizationId, active: true, passwordHash: null } });
  for (const p of people) await sendInvite(p.id);
  await audit(u, "person.inviteAll", { count: people.length });
  back("/admin/people", { ok: `Invites sent to ${people.length} people who haven't signed in yet.` });
}

export async function setActiveAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const id = str(fd, "id");
  const active = str(fd, "active") === "1";
  const p = await db.person.findFirstOrThrow({ where: { id, organizationId: u.organizationId } });
  if (!active && p.role === "ORG_ADMIN") {
    const admins = await db.person.count({ where: { organizationId: u.organizationId, role: "ORG_ADMIN", active: true } });
    if (admins <= 1) back(`/admin/people/${id}`, { err: "You can't deactivate the last Org Admin." });
  }
  if (!active) {
    const future = await db.assignment.count({ where: { personId: id, status: { not: "DECLINED" }, service: { startsAt: { gt: new Date() } } } });
    if (future) back(`/admin/people/${id}`, { err: `${p.firstName} is on ${future} upcoming service(s). Reassign those first.` });
  }
  await db.person.update({ where: { id }, data: { active } });
  await audit(u, active ? "person.activate" : "person.deactivate", { personId: id });
  back(`/admin/people/${id}`, { ok: active ? "Reactivated." : "Deactivated. They can no longer sign in or be scheduled." });
}

export async function saveMembershipAction(fd: FormData) {
  const u = await requireAdmin();
  const personId = str(fd, "personId");
  await db.person.findFirstOrThrow({ where: { id: personId, organizationId: u.organizationId } });
  const teams = await db.team.findMany({ where: { organizationId: u.organizationId, archivedAt: null }, include: { positions: { where: { archivedAt: null } } } });
  const member = new Set(strs(fd, "member"));
  const lead = new Set(strs(fd, "lead"));
  const quals = new Set(strs(fd, "qual"));
  for (const t of teams) {
    if (!canManageTeam(u, t.id)) continue;
    // Ticking any position on a team makes them a member of it.
    const isMember = member.has(t.id) || lead.has(t.id) || t.positions.some((p) => quals.has(p.id));
    if (isMember) {
      const canLead = u.role === "ORG_ADMIN";
      await db.teamMembership.upsert({
        where: { personId_teamId: { personId, teamId: t.id } },
        update: canLead ? { isLead: lead.has(t.id) } : {},
        create: { personId, teamId: t.id, isLead: canLead && lead.has(t.id) },
      });
    } else {
      await db.teamMembership.deleteMany({ where: { personId, teamId: t.id } });
    }
    if (canConfigureTeam(u, t.id) || canManageTeam(u, t.id)) {
      for (const p of t.positions) {
        if (quals.has(p.id) && isMember) await db.qualification.upsert({ where: { personId_positionId: { personId, positionId: p.id } }, update: {}, create: { personId, positionId: p.id } });
        else await db.qualification.deleteMany({ where: { personId, positionId: p.id } });
      }
    }
  }
  await audit(u, "person.teams", { personId, teams: [...member], leads: [...lead], quals: quals.size });
  back(`/admin/people/${personId}`, { ok: "Teams and positions saved." });
}

export async function decidePositionRequestAction(fd: FormData) {
  const u = await requireAdmin();
  try {
    await decidePositionRequest(str(fd, "id"), str(fd, "decision") === "approve", u.id);
    back("/admin", { ok: "Done." });
  } catch (e) { back("/admin", { err: errMsg(e) }); }
}

// ------------------------------------------------------------ teams & positions

export async function saveTeamAction(fd: FormData) {
  const u = await requireAdmin();
  const id = str(fd, "id");
  const name = str(fd, "name");
  if (!name) back("/admin/teams", { err: "Team name is required." });
  if (id) {
    if (!canConfigureTeam(u, id)) back("/admin/teams", { err: "You can't edit that team." });
    await db.team.update({ where: { id }, data: { name } });
    await audit(u, "team.rename", { teamId: id, name });
  } else {
    if (u.role !== "ORG_ADMIN") back("/admin/teams", { err: "Only an Org Admin can create teams." });
    const max = await db.team.aggregate({ where: { organizationId: u.organizationId }, _max: { sortOrder: true } });
    const t = await db.team.create({ data: { organizationId: u.organizationId, name, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    await audit(u, "team.create", { teamId: t.id, name });
  }
  back("/admin/teams", { ok: "Team saved." });
}

export async function archiveTeamAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const id = str(fd, "id");
  const restore = str(fd, "restore") === "1";
  if (!restore) {
    const future = await db.assignment.count({ where: { position: { teamId: id }, status: { not: "DECLINED" }, service: { startsAt: { gt: new Date() } } } });
    if (future) back("/admin/teams", { err: `This team has ${future} upcoming assignment(s). Reassign them first.` });
  }
  await db.team.update({ where: { id }, data: { archivedAt: restore ? null : new Date() } });
  await db.position.updateMany({ where: { teamId: id }, data: { archivedAt: restore ? null : new Date() } });
  await audit(u, restore ? "team.restore" : "team.archive", { teamId: id });
  back("/admin/teams", { ok: restore ? "Team restored." : "Team archived. History is kept." });
}

export async function deleteTeamAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const id = str(fd, "id");
  const used = await db.assignment.count({ where: { position: { teamId: id } } });
  if (used) back("/admin/teams", { err: "This team has serving history, so it can only be archived (not deleted)." });
  await db.team.delete({ where: { id } });
  await audit(u, "team.delete", { teamId: id });
  back("/admin/teams", { ok: "Team deleted." });
}

export async function savePositionAction(fd: FormData) {
  const u = await requireAdmin();
  const id = str(fd, "id");
  const teamId = str(fd, "teamId");
  const name = str(fd, "name");
  const slots = Math.max(1, Math.min(20, Number(str(fd, "slots")) || 1));
  if (!canConfigureTeam(u, teamId)) back("/admin/teams", { err: "You can't edit positions on that team." });
  if (!name) back("/admin/teams", { err: "Position name is required." });
  if (id) {
    await db.position.update({ where: { id }, data: { name, slotsPerService: slots } });
    await audit(u, "position.update", { positionId: id, name, slots });
  } else {
    const max = await db.position.aggregate({ where: { teamId }, _max: { sortOrder: true } });
    const p = await db.position.create({ data: { organizationId: u.organizationId, teamId, name, slotsPerService: slots, sortOrder: (max._max.sortOrder ?? 0) + 1 } });
    await audit(u, "position.create", { positionId: p.id, name });
  }
  back("/admin/teams", { ok: "Position saved." });
}

/** Delete if never used; archive if it has history; block if it has future assignments. */
export async function removePositionAction(fd: FormData) {
  const u = await requireAdmin();
  const id = str(fd, "id");
  const restore = str(fd, "restore") === "1";
  const p = await db.position.findFirstOrThrow({ where: { id, organizationId: u.organizationId }, include: { team: true } });
  if (!canConfigureTeam(u, p.teamId)) back("/admin/teams", { err: "You can't edit positions on that team." });
  if (restore) {
    await db.position.update({ where: { id }, data: { archivedAt: null } });
    back("/admin/teams", { ok: `${p.name} restored.` });
  }
  const future = await db.assignment.findMany({ where: { positionId: id, status: { not: "DECLINED" }, service: { startsAt: { gt: new Date() } } }, include: { service: true } });
  if (future.length) back(`/admin/teams?reassign=${id}`, { err: `${p.name} has ${future.length} upcoming assignment(s). Move them to another position below, then remove it.` });
  const history = await db.assignment.count({ where: { positionId: id } });
  if (history) {
    await db.position.update({ where: { id }, data: { archivedAt: new Date() } });
    await audit(u, "position.archive", { positionId: id });
    back("/admin/teams", { ok: `${p.name} archived — it has serving history, so we kept it for records.` });
  }
  await db.position.delete({ where: { id } });
  await audit(u, "position.delete", { positionId: id });
  back("/admin/teams", { ok: `${p.name} deleted.` });
}

export async function reassignPositionAction(fd: FormData) {
  const u = await requireAdmin();
  const from = str(fd, "fromPositionId");
  const to = str(fd, "toPositionId");
  const src = await db.position.findFirstOrThrow({ where: { id: from, organizationId: u.organizationId } });
  const dst = await db.position.findFirstOrThrow({ where: { id: to, organizationId: u.organizationId } });
  if (!canConfigureTeam(u, src.teamId) || !canManageTeam(u, dst.teamId)) back("/admin/teams", { err: "Not allowed." });
  const moved = await db.assignment.updateMany({ where: { positionId: from, status: { not: "DECLINED" }, service: { startsAt: { gt: new Date() } } }, data: { positionId: to } });
  // Make sure the moved people are qualified for the new position.
  const people = await db.assignment.findMany({ where: { positionId: to }, select: { personId: true }, distinct: ["personId"] });
  for (const p of people) await db.qualification.upsert({ where: { personId_positionId: { personId: p.personId, positionId: to } }, update: {}, create: { personId: p.personId, positionId: to } });
  await audit(u, "position.reassign", { from, to, count: moved.count });
  back("/admin/teams", { ok: `Moved ${moved.count} assignment(s) from ${src.name} to ${dst.name}. You can remove ${src.name} now.` });
}

// ------------------------------------------------------------ services

export async function createServiceAction(fd: FormData) {
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const name = str(fd, "name") || "Service";
  const date = str(fd, "date");
  const time = str(fd, "time") || "11:00";
  if (!date) back("/admin/services", { err: "Pick a date." });
  const repeat = Math.max(1, Math.min(12, Number(str(fd, "repeat")) || 1));
  const copyFrom = str(fd, "copyFrom");
  const template = copyFrom ? await db.serviceNeed.findMany({ where: { serviceId: copyFrom } }) : [];
  let first = "";
  for (let i = 0; i < repeat; i++) {
    const [y, m, d] = date.split("-").map(Number);
    const ds = new Date(Date.UTC(y, m - 1, d + 7 * i)).toISOString().slice(0, 10);
    const s = await db.service.create({ data: { organizationId: u.organizationId, name, startsAt: zonedToUtc(ds, time, tz), notes: str(fd, "notes") || null } });
    for (const n of template) await db.serviceNeed.create({ data: { serviceId: s.id, positionId: n.positionId, count: n.count } });
    if (!first) first = s.id;
  }
  await audit(u, "service.create", { name, date, repeat });
  back(repeat === 1 ? `/admin/services/${first}` : "/admin/services", { ok: repeat === 1 ? "Service created. Set the positions it needs, then assign people." : `${repeat} weekly services created.` });
}

export async function deleteServiceAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const id = str(fd, "id");
  const s = await db.service.findFirstOrThrow({ where: { id, organizationId: u.organizationId } });
  if (s.publishedAt) back(`/admin/services/${id}`, { err: "This service is published — people have been notified. Remove assignments first if you really need to cancel it." });
  if (s.seriesId) await db.seriesSkip.upsert({ where: { seriesId_date: { seriesId: s.seriesId, date: localDate(s.startsAt, u.organization.timezone) } }, update: {}, create: { seriesId: s.seriesId, date: localDate(s.startsAt, u.organization.timezone) } });
  await db.service.delete({ where: { id } });
  await audit(u, "service.delete", { serviceId: id });
  back("/admin/services", { ok: "Service deleted." });
}

export async function saveNeedsAction(fd: FormData) {
  const u = await requireAdmin();
  const serviceId = str(fd, "serviceId");
  await db.service.findFirstOrThrow({ where: { id: serviceId, organizationId: u.organizationId } });
  const positions = await db.position.findMany({ where: { organizationId: u.organizationId, archivedAt: null } });
  for (const p of positions) {
    if (!canManageTeam(u, p.teamId)) continue;
    const raw = fd.get(`need_${p.id}`);
    if (raw === null) continue;
    const count = Math.max(0, Math.min(20, Number(raw) || 0));
    if (count === 0) await db.serviceNeed.deleteMany({ where: { serviceId, positionId: p.id } });
    else await db.serviceNeed.upsert({ where: { serviceId_positionId: { serviceId, positionId: p.id } }, update: { count }, create: { serviceId, positionId: p.id, count } });
  }
  back(`/admin/services/${serviceId}`, { ok: "Positions needed saved." });
}

export async function assignAction(fd: FormData) {
  const u = await requireAdmin();
  const serviceId = str(fd, "serviceId");
  const positionId = str(fd, "positionId");
  const personId = str(fd, "personId");
  const ret = str(fd, "return") || `/admin/services/${serviceId}`;
  const pos = await db.position.findFirstOrThrow({ where: { id: positionId, organizationId: u.organizationId } });
  if (!canManageTeam(u, pos.teamId)) back(ret, { err: "You can't schedule that team." });
  if (!personId) back(ret, { err: "Pick someone." });
  try {
    await createAssignment({ orgId: u.organizationId, serviceId, positionId, personId, actorId: u.id, force: str(fd, "force") === "1" });
    back(ret, { ok: "Assigned." });
  } catch (e) { back(ret, { err: errMsg(e) }); }
}

export async function removeAssignmentAction(fd: FormData) {
  const u = await requireAdmin();
  const a = await db.assignment.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId }, include: { service: true, position: true, person: true } });
  if (!canManageTeam(u, a.position.teamId)) back(`/admin/services/${a.serviceId}`, { err: "Not allowed." });
  await db.assignment.update({ where: { id: a.id }, data: { status: "DECLINED", endedReason: "removed" } });
  await db.swapRequest.updateMany({ where: { OR: [{ fromAssignmentId: a.id }, { toAssignmentId: a.id }], status: "PENDING" }, data: { status: "CANCELLED" } });
  if (a.service.publishedAt && a.notifiedAt) {
    const { notify } = await import("@/lib/messaging");
    const { fmtService } = await import("@/lib/tz");
    await notify({ org: u.organization, person: a.person, kind: "assignment", sms: `${u.organization.smsPrefix}: You've been taken off ${a.position.name} – ${fmtService(a.service.startsAt, u.organization.timezone)}. No action needed.` });
  }
  await audit(u, "assignment.remove", { assignmentId: a.id });
  back(str(fd, "return") || `/admin/services/${a.serviceId}`, { ok: `${a.person.firstName} removed from ${a.position.name}.` });
}

export async function markAcceptedAction(fd: FormData) {
  const u = await requireAdmin();
  const a = await db.assignment.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId }, include: { position: true } });
  if (!canManageTeam(u, a.position.teamId)) back(`/admin/services/${a.serviceId}`, { err: "Not allowed." });
  await db.assignment.update({ where: { id: a.id }, data: { status: "ACCEPTED", respondedAt: new Date(), declineRequestedAt: null, declineDeadline: null } });
  await db.swapRequest.updateMany({ where: { fromAssignmentId: a.id, status: "PENDING", type: "COVER" }, data: { status: "CANCELLED" } });
  await audit(u, "assignment.override.accept", { assignmentId: a.id });
  back(`/admin/services/${a.serviceId}`, { ok: "Marked as confirmed." });
}

export async function publishAction(fd: FormData) {
  const u = await requireAdmin();
  const id = str(fd, "id");
  await db.service.findFirstOrThrow({ where: { id, organizationId: u.organizationId } });
  await publishService(id, u.id);
  back(`/admin/services/${id}`, { ok: "Published. Everyone assigned has been asked to confirm." });
}

export async function sendLineupNowAction(fd: FormData) {
  const u = await requireAdmin();
  const id = str(fd, "id");
  await db.service.findFirstOrThrow({ where: { id, organizationId: u.organizationId } });
  const r = str(fd, "kind") === "morning" ? await sendMorning(id) : await sendEvening(id);
  await audit(u, "lineup.manual", { serviceId: id, kind: str(fd, "kind") });
  back(`/admin/services/${id}`, { ok: `Lineup sent to ${r.recipients} people.` });
}

// ------------------------------------------------------------ messages

export async function draftBroadcastAction(fd: FormData) {
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const body = str(fd, "body");
  if (!body) back("/admin/messages", { err: "Write a message first." });
  const audience = {
    all: str(fd, "all") === "on",
    teamIds: strs(fd, "teamIds"),
    positionIds: strs(fd, "positionIds"),
    serviceId: str(fd, "serviceId") || undefined,
    personIds: strs(fd, "personIds"),
  };
  const meetingDate = str(fd, "meetingDate"), meetingTime = str(fd, "meetingTime");
  const meetingAt = meetingDate ? zonedToUtc(meetingDate, meetingTime || "19:00", tz) : null;
  const sendDate = str(fd, "sendDate"), sendTime = str(fd, "sendTime");
  const scheduledAt = str(fd, "when") === "later" && sendDate ? zonedToUtc(sendDate, sendTime || "09:00", tz) : null;
  const b = await db.broadcast.create({
    data: {
      organizationId: u.organizationId, authorId: u.id, body, channel: (str(fd, "channel") || "SMS") as "SMS" | "EMAIL" | "BOTH",
      audience, meetingTitle: str(fd, "meetingTitle") || null, meetingAt, meetingUrl: str(fd, "meetingUrl") || null,
      reminderMins: str(fd, "reminder") ? Number(str(fd, "reminder")) : null, urgent: str(fd, "urgent") === "on", scheduledAt,
    },
  });
  redirect(`/admin/messages/${b.id}`);
}

export async function sendBroadcastAction(fd: FormData) {
  const u = await requireAdmin();
  const b = await db.broadcast.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId, authorId: u.id } });
  if (b.status !== "DRAFT") back(`/admin/messages/${b.id}`, { err: "Already sent or scheduled." });
  if (b.scheduledAt && b.scheduledAt > new Date()) {
    await db.broadcast.update({ where: { id: b.id }, data: { status: "SCHEDULED" } });
    await audit(u, "broadcast.schedule", { broadcastId: b.id });
    back("/admin/messages", { ok: "Scheduled." });
  }
  const n = await sendBroadcast(b.id, await scopeFor(u.id));
  await audit(u, "broadcast.send", { broadcastId: b.id, recipients: n });
  back("/admin/messages", { ok: `Sent to ${n} people.` });
}

export async function cancelBroadcastAction(fd: FormData) {
  const u = await requireAdmin();
  await db.broadcast.deleteMany({ where: { id: str(fd, "id"), organizationId: u.organizationId, status: { in: ["DRAFT", "SCHEDULED"] } } });
  back("/admin/messages", { ok: "Cancelled." });
}

// ------------------------------------------------------------ outbox tools (beta)

export async function simulateReplyAction(fd: FormData) {
  const u = await requireAdmin();
  const p = await db.person.findFirstOrThrow({ where: { id: str(fd, "personId"), organizationId: u.organizationId } });
  if (!p.phone) back("/admin/outbox", { err: `${p.firstName} has no phone number.` });
  const reply = await handleInbound(p.phone, str(fd, "body"));
  back("/admin/outbox", { ok: `Simulated “${str(fd, "body")}” from ${p.firstName}. App replied: ${reply}` });
}

export async function runTickAction() {
  const u = await requireAdmin();
  const r = await tick();
  await audit(u, "scheduler.manual", r);
  back("/admin/outbox", { ok: `Scheduler ran: ${r.deadlines.escalated} escalated, ${r.lineups.length} lineup(s), ${r.broadcasts.sent} broadcast(s), ${r.deferred} deferred text(s) released.` });
}

// ------------------------------------------------------------ settings

export async function saveSettingsAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const hex = (v: string, d: string) => (/^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  const hr = (v: string, d: number) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 23 ? n : d; };
  const o = u.organization;
  await db.organization.update({
    where: { id: o.id },
    data: {
      name: str(fd, "name") || o.name,
      smsPrefix: str(fd, "smsPrefix") || o.smsPrefix,
      primaryColor: hex(str(fd, "primaryColor"), o.primaryColor),
      tintColor: hex(str(fd, "tintColor"), o.tintColor),
      accentColor: hex(str(fd, "accentColor"), o.accentColor),
      logoUrl: str(fd, "logoUrl") || o.logoUrl,
      iconUrl: str(fd, "iconUrl") || o.iconUrl,
      lineupEveningHour: hr(str(fd, "lineupEveningHour"), o.lineupEveningHour),
      lineupMorningHour: hr(str(fd, "lineupMorningHour"), o.lineupMorningHour),
      quietStartHour: hr(str(fd, "quietStartHour"), o.quietStartHour),
      quietEndHour: hr(str(fd, "quietEndHour"), o.quietEndHour),
      leadSwapSms: str(fd, "leadSwapSms") === "on",
      morningReminderIfSame: str(fd, "morningReminderIfSame") === "on",
      availabilityOpenDay: Math.min(28, Math.max(1, Number(str(fd, "availabilityOpenDay")) || o.availabilityOpenDay)),
      availabilityDueDay: Math.min(28, Math.max(1, Number(str(fd, "availabilityDueDay")) || o.availabilityDueDay)),
      reminderHoursBefore: [24, 48, 72].includes(Number(str(fd, "reminderHoursBefore"))) ? Number(str(fd, "reminderHoursBefore")) : o.reminderHoursBefore,
    },
  });
  await audit(u, "settings.update", {});
  back("/admin/settings", { ok: "Settings saved." });
}

// ------------------------------------------------------------ schedule board

export async function autoFillAction(fd: FormData) {
  const u = await requireAdmin();
  const ids = strs(fd, "serviceIds");
  const { autoFill } = await import("@/lib/board");
  const n = await autoFill(u.organization, ids, u.id, u.role === "ORG_ADMIN" ? null : u.leadTeamIds);
  await audit(u, "schedule.autofill", { services: ids.length, filled: n });
  back(str(fd, "return") || "/admin/schedule", { ok: n ? `Filled ${n} open slot${n === 1 ? "" : "s"} on draft services. Review, then publish.` : "No open slots could be filled — everyone qualified is busy, off, or already on." });
}

export async function publishManyAction(fd: FormData) {
  const u = await requireAdmin();
  const ids = strs(fd, "serviceIds");
  let n = 0;
  for (const id of ids) {
    const s = await db.service.findFirst({ where: { id, organizationId: u.organizationId, publishedAt: null, startsAt: { gt: new Date() } } });
    if (s) { await publishService(s.id, u.id); n++; }
  }
  back(str(fd, "return") || "/admin/schedule", { ok: n ? `Published ${n} service${n === 1 ? "" : "s"}. Everyone on them has been asked to confirm.` : "Nothing to publish." });
}

// ------------------------------------------------------------ admin control of a person's account

export async function setTempPasswordAction(fd: FormData) {
  const u = await requireAdmin();
  const p = await db.person.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  if (u.role !== "ORG_ADMIN" && (p.role === "ORG_ADMIN" || p.role === "TEAM_ADMIN")) back(`/admin/people/${p.id}`, { err: "Only an Org Admin can reset an admin's password." });
  const pw = str(fd, "password");
  if (pw.length < 8) back(`/admin/people/${p.id}`, { err: "Temporary password needs at least 8 characters." });
  const { hashPassword } = await import("@/lib/auth");
  await db.person.update({ where: { id: p.id }, data: { passwordHash: await hashPassword(pw), mustChangePassword: true } });
  await audit(u, "person.tempPassword", { personId: p.id });
  back(`/admin/people/${p.id}`, { ok: `Temporary password set for ${p.firstName}. Give it to them in person or by phone — they'll choose their own the first time they sign in.` });
}

export async function adminSmsAction(fd: FormData) {
  const u = await requireAdmin();
  const p = await db.person.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  const on = str(fd, "sms") === "on";
  await db.person.update({ where: { id: p.id }, data: { smsOptOutAt: on ? null : new Date(), ...(on ? { smsConsentSource: `Turned on by admin ${u.firstName} ${new Date().toISOString().slice(0, 10)}` } : {}) } });
  await audit(u, on ? "person.sms.on" : "person.sms.off", { personId: p.id });
  back(`/admin/people/${p.id}`, { ok: on ? "Texts turned on. (If they texted STOP, they must text START from their phone too.)" : "Texts turned off. They'll get email instead, if they have one." });
}

export async function adminAddBlockoutAction(fd: FormData) {
  const u = await requireAdmin();
  const p = await db.person.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  const start = str(fd, "startDate"), end = str(fd, "endDate") || start;
  if (!start || end < start) back(`/admin/people/${p.id}`, { err: "Pick a valid date range." });
  await db.blockout.create({ data: { personId: p.id, startDate: start, endDate: end, note: str(fd, "note") || `Added by ${u.firstName}` } });
  const { blockoutConflicts, declineAssignment } = await import("@/lib/engine");
  const conflicts = await blockoutConflicts(p.id, { startDate: start, endDate: end, weekday: null, nthWeek: null }, u.organization.timezone);
  for (const a of conflicts) if (!a.declineRequestedAt) await declineAssignment(a.id, p.id, { reason: "time off added by admin" });
  await audit(u, "person.blockout.add", { personId: p.id, start, end });
  back(`/admin/people/${p.id}`, { ok: conflicts.length ? `Time off added. ${p.firstName} was scheduled on ${conflicts.length} of those dates — a backup search has started.` : "Time off added." });
}

export async function adminDeleteBlockoutAction(fd: FormData) {
  const u = await requireAdmin();
  const b = await db.blockout.findFirstOrThrow({ where: { id: str(fd, "blockoutId"), person: { organizationId: u.organizationId } } });
  await db.blockout.delete({ where: { id: b.id } });
  await audit(u, "person.blockout.delete", { personId: b.personId });
  back(`/admin/people/${b.personId}`, { ok: "Time off removed." });
}

// ------------------------------------------------------------ who-serves-where grid

export async function saveGridAction(fd: FormData) {
  const u = await requireAdmin();
  const shownPeople = strs(fd, "people");
  const shownPositions = strs(fd, "positions");
  const checked = new Set(strs(fd, "q"));
  const positions = await db.position.findMany({ where: { id: { in: shownPositions }, organizationId: u.organizationId } });
  const editable = positions.filter((p) => canConfigureTeam(u, p.teamId) || canManageTeam(u, p.teamId));
  const people = await db.person.findMany({ where: { id: { in: shownPeople }, organizationId: u.organizationId } });
  let added = 0, removedN = 0;
  for (const person of people) {
    for (const p of editable) {
      const want = checked.has(`${person.id}:${p.id}`);
      const has = await db.qualification.findUnique({ where: { personId_positionId: { personId: person.id, positionId: p.id } } });
      if (want && !has) { await db.qualification.create({ data: { personId: person.id, positionId: p.id } }); added++; }
      if (!want && has) { await db.qualification.delete({ where: { id: has.id } }); removedN++; }
    }
    // Team membership follows positions (leads keep their membership).
    for (const teamId of [...new Set(editable.map((p) => p.teamId))]) {
      const any = await db.qualification.count({ where: { personId: person.id, position: { teamId, archivedAt: null } } });
      if (any) await db.teamMembership.upsert({ where: { personId_teamId: { personId: person.id, teamId } }, update: {}, create: { personId: person.id, teamId } });
      else await db.teamMembership.deleteMany({ where: { personId: person.id, teamId, isLead: false } });
    }
  }
  await audit(u, "qualifications.grid", { added, removed: removedN });
  back(str(fd, "return") || "/admin/serving", { ok: added || removedN ? `Saved — ${added} added, ${removedN} removed.` : "No changes." });
}

// ------------------------------------------------------------ monthly availability

export async function availabilitySendAction(fd: FormData) {
  const u = await requireAdmin();
  const month = str(fd, "month");
  const { sendAvailabilityRequest, sendAvailabilityReminder } = await import("@/lib/availability");
  const n = str(fd, "kind") === "reminder" ? await sendAvailabilityReminder(u.organization, month) : await sendAvailabilityRequest(u.organization, month);
  await audit(u, `availability.${str(fd, "kind") || "request"}`, { month, sent: n });
  back(`/admin/availability?month=${month}`, { ok: `Sent to ${n} people who haven't responded yet.` });
}

// ------------------------------------------------------------ recurring services & programs

export async function saveSeriesAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const id = str(fd, "id");
  const name = str(fd, "name");
  const startTime = str(fd, "startTime");
  if (!name || !/^\d{2}:\d{2}$/.test(startTime)) back(id ? `/admin/series/${id}` : "/admin/services", { err: "Name and start time are required." });
  const data = {
    name, startTime, endTime: str(fd, "endTime") || null,
    weekday: Math.min(6, Math.max(0, Number(str(fd, "weekday")))),
    nthWeek: str(fd, "nthWeek") ? Math.min(5, Math.max(1, Number(str(fd, "nthWeek")))) : null,
    description: str(fd, "description") || null, location: str(fd, "location") || null,
    weeksAhead: Math.min(26, Math.max(2, Number(str(fd, "weeksAhead")) || 8)),
    active: id ? str(fd, "active") === "on" : true,
  };
  const s = id
    ? await db.serviceSeries.update({ where: { id, organizationId: u.organizationId }, data })
    : await db.serviceSeries.create({ data: { organizationId: u.organizationId, ...data } });
  // Needs grid
  const positions = await db.position.findMany({ where: { organizationId: u.organizationId, archivedAt: null } });
  for (const p of positions) {
    const raw = fd.get(`need_${p.id}`);
    if (raw === null) continue;
    const count = Math.max(0, Math.min(20, Number(raw) || 0));
    if (count === 0) await db.seriesNeed.deleteMany({ where: { seriesId: s.id, positionId: p.id } });
    else await db.seriesNeed.upsert({ where: { seriesId_positionId: { seriesId: s.id, positionId: p.id } }, update: { count }, create: { seriesId: s.id, positionId: p.id, count } });
  }
  const { applySeriesToDrafts, generateSeries } = await import("@/lib/series");
  const updated = id ? await applySeriesToDrafts(u.organization, s.id) : 0;
  const created = await generateSeries(u.organization, new Date(), s.id);
  await audit(u, id ? "series.update" : "series.create", { seriesId: s.id, created, updated });
  back(`/admin/series/${s.id}`, { ok: `Saved. ${created} new draft date${created === 1 ? "" : "s"} added${updated ? `, ${updated} upcoming draft${updated === 1 ? "" : "s"} updated` : ""}. Published services aren't changed.` });
}

export async function deleteSeriesAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const s = await db.serviceSeries.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  const drafts = await db.service.findMany({ where: { seriesId: s.id, publishedAt: null, startsAt: { gt: new Date() } }, include: { assignments: { where: { status: { not: "DECLINED" } } } } });
  for (const d of drafts) if (!d.assignments.length) await db.service.delete({ where: { id: d.id } });
  await db.serviceSeries.delete({ where: { id: s.id } });
  await audit(u, "series.delete", { name: s.name });
  back("/admin/services", { ok: `${s.name} removed. Empty draft dates were deleted; published and staffed ones were kept.` });
}

export async function createProgramAction(fd: FormData) {
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const name = str(fd, "name");
  const date = str(fd, "date");
  const start = str(fd, "startTime");
  if (!name || !date || !start) back("/admin/services", { err: "Title, date and start time are required." });
  const end = str(fd, "endTime");
  const startsAt = zonedToUtc(date, start, tz);
  if (startsAt < new Date()) back("/admin/services", { err: "That date and time is in the past." });
  const s = await db.service.create({
    data: {
      organizationId: u.organizationId, name, kind: "PROGRAM", startsAt, endsAt: end ? zonedToUtc(date, end, tz) : null,
      notes: str(fd, "description") || null, location: str(fd, "location") || null,
    },
  });
  const copy = str(fd, "copyFrom");
  if (copy.startsWith("series:")) {
    const needs = await db.seriesNeed.findMany({ where: { seriesId: copy.slice(7) } });
    for (const n of needs) await db.serviceNeed.create({ data: { serviceId: s.id, positionId: n.positionId, count: n.count } });
  } else if (copy) {
    const needs = await db.serviceNeed.findMany({ where: { serviceId: copy } });
    for (const n of needs) await db.serviceNeed.create({ data: { serviceId: s.id, positionId: n.positionId, count: n.count } });
  }
  await audit(u, "program.create", { serviceId: s.id, name });
  back(`/admin/services/${s.id}`, { ok: `${name} created as a draft. Check the positions it needs, assign people, then publish.` });
}

export async function updateServiceDetailsAction(fd: FormData) {
  const u = await requireAdmin();
  const tz = u.organization.timezone;
  const s = await db.service.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  const date = str(fd, "date"), start = str(fd, "startTime"), end = str(fd, "endTime");
  const startsAt = date && start ? zonedToUtc(date, start, tz) : s.startsAt;
  if (s.publishedAt && startsAt.getTime() !== s.startsAt.getTime()) back(`/admin/services/${s.id}`, { err: "This service is published — to move it, unassign everyone or create a new one so people get the right date." });
  await db.service.update({
    where: { id: s.id },
    data: { name: str(fd, "name") || s.name, startsAt, endsAt: end ? zonedToUtc(date || localDate(startsAt, tz), end, tz) : null, notes: str(fd, "description") || null, location: str(fd, "location") || null },
  });
  await audit(u, "service.update", { serviceId: s.id });
  back(`/admin/services/${s.id}`, { ok: "Details saved." });
}

// ------------------------------------------------------------ growth & rotation insights

export async function offerPositionAction(fd: FormData) {
  const u = await requireAdmin();
  const person = await db.person.findFirstOrThrow({ where: { id: str(fd, "personId"), organizationId: u.organizationId } });
  const pos = await db.position.findFirstOrThrow({ where: { id: str(fd, "positionId"), organizationId: u.organizationId } });
  if (person.id === u.id) back("/admin/insights", { err: "That's you." });
  const { getOrCreateConversation, postMessage } = await import("@/lib/chat");
  const c = await getOrCreateConversation(u.organizationId, u.id, person.id);
  await postMessage(c.id, u.id, str(fd, "message") || `Hi ${person.firstName}, would you like to try ${pos.name}? I can pair you with someone for a service or two so you can learn it. Let me know here.`);
  await audit(u, "insight.offer", { personId: person.id, positionId: pos.id });
  back("/admin/insights", { ok: `Offer sent to ${person.firstName} in Messages. Approve them for ${pos.name} once they're ready.` });
}

export async function approvePositionAction(fd: FormData) {
  const u = await requireAdmin();
  const person = await db.person.findFirstOrThrow({ where: { id: str(fd, "personId"), organizationId: u.organizationId } });
  const pos = await db.position.findFirstOrThrow({ where: { id: str(fd, "positionId"), organizationId: u.organizationId } });
  if (!canManageTeam(u, pos.teamId)) back("/admin/insights", { err: "You can't approve positions on that team." });
  await db.qualification.upsert({ where: { personId_positionId: { personId: person.id, positionId: pos.id } }, update: {}, create: { personId: person.id, positionId: pos.id } });
  await db.teamMembership.upsert({ where: { personId_teamId: { personId: person.id, teamId: pos.teamId } }, update: {}, create: { personId: person.id, teamId: pos.teamId } });
  const { notify } = await import("@/lib/messaging");
  await notify({ org: u.organization, person, kind: "position-request", sms: `${u.organization.smsPrefix}: Good news, ${person.firstName} — you're now approved to serve as ${pos.name}. Thank you for growing with the team!` });
  await audit(u, "insight.approve", { personId: person.id, positionId: pos.id });
  back("/admin/insights", { ok: `${person.firstName} is approved for ${pos.name} and can now be scheduled there.` });
}

export async function dismissInsightAction(fd: FormData) {
  const u = await requireAdmin();
  const personId = str(fd, "personId"), positionId = str(fd, "positionId");
  await db.person.findFirstOrThrow({ where: { id: personId, organizationId: u.organizationId } });
  const until = new Date(Date.now() + 60 * 24 * 3600 * 1000);
  await db.insightDismissal.upsert({ where: { personId_positionId: { personId, positionId } }, update: { until }, create: { personId, positionId, until } });
  back("/admin/insights", { ok: "Hidden for 60 days." });
}

// ------------------------------------------------------------ profile photos (admin)

async function photoTarget(fd: FormData) {
  const u = await requireAdmin();
  const p = await db.person.findFirst({ where: { id: str(fd, "personId"), organizationId: u.organizationId }, include: { memberships: true } });
  if (!p) return { u, p: null };
  // Team admins and leads can only change photos for people on their teams.
  if (u.role !== "ORG_ADMIN" && !p.memberships.some((m) => u.leadTeamIds.includes(m.teamId))) return { u, p: null };
  return { u, p };
}

export async function adminUploadPhotoAction(fd: FormData) {
  const { u, p } = await photoTarget(fd);
  if (!p) return { ok: false, message: "You can't change this person's photo." };
  const { savePhoto } = await import("@/lib/photos");
  try { await savePhoto(p.id, fd.get("photo") as File); }
  catch (e) { return { ok: false, message: (e as Error).message }; }
  await audit(u, "photo.replace", { personId: p.id });
  return { ok: true, message: "Photo saved." };
}

export async function adminRemovePhotoAction(fd: FormData) {
  const { u, p } = await photoTarget(fd);
  if (!p) return { ok: false, message: "You can't change this person's photo." };
  const { removePhoto } = await import("@/lib/photos");
  await removePhoto(p.id);
  await audit(u, "photo.remove", { personId: p.id });
  return { ok: true, message: "Photo removed." };
}
