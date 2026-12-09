// Scheduling engine: assignments, accept/decline, backup-on-decline, cover/trade swaps,
// availability, deadlines, escalation and reminders. No Next.js imports — safe to call
// from server actions, API routes, the scheduler and test scripts.

import { db } from "./db";
import { notify } from "./messaging";
import { appUrl, fullName, refCode } from "./util";
import { fmtService, fmtShort, localDate, weekdayOf } from "./tz";
import { afterRosterChange } from "./lineup";
import { postSwapCard, postSwapOutcome } from "./chat";
import type { Assignment, Blockout, Organization, Person, Position, Service, Team } from "@prisma/client";

const HOUR = 3600 * 1000;

type FullAssignment = Assignment & { person: Person; position: Position & { team: Team }; service: Service };

const fullInclude = { person: true, position: { include: { team: true } }, service: true } as const;

export async function getOrg(orgId: string) {
  return db.organization.findUniqueOrThrow({ where: { id: orgId } });
}

/** A ref code not used by any open assignment/swap/position request in this org. */
export async function uniqueRef(orgId: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const code = refCode();
    const [a, s, p] = await Promise.all([
      db.assignment.count({ where: { organizationId: orgId, refCode: code, status: { not: "DECLINED" }, service: { startsAt: { gt: new Date() } } } }),
      db.swapRequest.count({ where: { organizationId: orgId, refCode: code, status: "PENDING" } }),
      db.positionRequest.count({ where: { refCode: code, status: "PENDING", person: { organizationId: orgId } } }),
    ]);
    if (!a && !s && !p) return code;
  }
  return refCode() + refCode().slice(0, 1);
}

// ---------------------------------------------------------------- deadlines

/** deadline = min(start + 24h, service − 2h). Late = fewer than 26h left. */
export function declineDeadline(serviceStart: Date, from = new Date()) {
  const deadline = new Date(Math.min(from.getTime() + 24 * HOUR, serviceStart.getTime() - 2 * HOUR));
  const late = serviceStart.getTime() - from.getTime() < 26 * HOUR;
  return { deadline, late };
}

export function beforeCutoff(serviceStart: Date, now = new Date()) {
  return now.getTime() < serviceStart.getTime() - 2 * HOUR;
}

// ---------------------------------------------------------------- availability

export function blockoutCovers(b: Pick<Blockout, "startDate" | "endDate" | "weekday" | "nthWeek">, dateStr: string) {
  if (b.weekday !== null && b.weekday !== undefined) {
    if (weekdayOf(dateStr) !== b.weekday) return false;
    if (b.nthWeek) {
      const day = Number(dateStr.slice(8, 10));
      if (Math.ceil(day / 7) !== b.nthWeek) return false;
    }
    if (b.startDate && dateStr < b.startDate) return false;
    if (b.endDate && dateStr > b.endDate) return false;
    return true;
  }
  if (!b.startDate) return false;
  return dateStr >= b.startDate && dateStr <= (b.endDate || b.startDate);
}

export async function isBlockedOut(personId: string, service: Service, tz: string) {
  const dateStr = localDate(service.startsAt, tz);
  const blocks = await db.blockout.findMany({ where: { personId } });
  return blocks.some((b) => blockoutCovers(b, dateStr));
}

/** Is the person already on the roster (not declined) for a service within ±3h of this one? */
export async function isServingAround(personId: string, service: Service, excludeAssignmentIds: string[] = []) {
  const n = await db.assignment.count({
    where: {
      personId,
      status: { not: "DECLINED" },
      id: { notIn: excludeAssignmentIds },
      service: { startsAt: { gte: new Date(service.startsAt.getTime() - 3 * HOUR), lte: new Date(service.startsAt.getTime() + 3 * HOUR) } },
    },
  });
  return n > 0;
}

export type Eligibility = { ok: true } | { ok: false; reason: string };

export async function checkEligible(
  person: Person, positionId: string, service: Service, org: Organization, excludeAssignmentIds: string[] = [],
): Promise<Eligibility> {
  if (!person.active) return { ok: false, reason: `${person.firstName} isn't active.` };
  const q = await db.qualification.findUnique({ where: { personId_positionId: { personId: person.id, positionId } } });
  const pos = await db.position.findUnique({ where: { id: positionId } });
  if (!q) return { ok: false, reason: `${person.firstName} isn't qualified for ${pos?.name ?? "that position"}.` };
  if (person.isTestBot) return { ok: true }; // practice bot can always step in
  if (await isBlockedOut(person.id, service, org.timezone)) return { ok: false, reason: `${person.firstName} has time off that day.` };
  if (await isServingAround(person.id, service, excludeAssignmentIds)) return { ok: false, reason: `${person.firstName} is already serving at that time.` };
  return { ok: true };
}

/** People who could fill this position at this service. */
export async function availableFor(positionId: string, service: Service, org: Organization, excludePersonIds: string[] = []) {
  const quals = await db.qualification.findMany({
    where: { positionId, person: { active: true, id: { notIn: excludePersonIds } } },
    include: { person: true },
  });
  const out: Person[] = [];
  for (const q of quals) {
    const e = await checkEligible(q.person, positionId, service, org);
    if (e.ok) out.push(q.person);
  }
  return out.sort((a, b) => a.firstName.localeCompare(b.firstName));
}

// ---------------------------------------------------------------- leads

/** Team leads for a team, falling back to org admins. */
export async function leadsFor(orgId: string, teamId: string) {
  const leads = await db.person.findMany({
    where: { organizationId: orgId, active: true, memberships: { some: { teamId, isLead: true } } },
  });
  if (leads.length) return leads;
  return db.person.findMany({ where: { organizationId: orgId, active: true, role: "ORG_ADMIN" } });
}

async function notifyLeads(org: Organization, teamId: string, sms: string, opts: { link?: string; urgent?: boolean; smsToo: boolean; kind: string }) {
  const leads = await leadsFor(org.id, teamId);
  for (const l of leads) {
    await db.notification.create({ data: { personId: l.id, text: sms.replace(`${org.smsPrefix}: `, ""), link: opts.link } });
    if (opts.smsToo) await notify({ org, person: l, kind: opts.kind, urgent: opts.urgent, sms });
  }
}

async function audit(orgId: string, actorId: string | null, action: string, detail: object) {
  await db.auditLog.create({ data: { organizationId: orgId, actorId, action, detail } });
}

// ---------------------------------------------------------------- assignment lifecycle

export async function createAssignment(input: { orgId: string; serviceId: string; positionId: string; personId: string; actorId?: string; force?: boolean }) {
  const org = await getOrg(input.orgId);
  const service = await db.service.findFirstOrThrow({ where: { id: input.serviceId, organizationId: org.id } });
  const person = await db.person.findFirstOrThrow({ where: { id: input.personId, organizationId: org.id } });
  if (!input.force) {
    const e = await checkEligible(person, input.positionId, service, org);
    if (!e.ok) throw new Error(e.reason);
  }
  const a = await db.assignment.create({
    data: { organizationId: org.id, serviceId: service.id, positionId: input.positionId, personId: person.id, refCode: await uniqueRef(org.id) },
  });
  await audit(org.id, input.actorId ?? null, "assignment.create", { assignmentId: a.id, personId: person.id, serviceId: service.id });
  if (service.publishedAt) {
    await sendAssignmentRequest(a.id);
    const { noticeMissingAvailability } = await import("./availability");
    await noticeMissingAvailability(service.id);
    await afterRosterChange(service.id);
  }
  return a;
}

export async function sendAssignmentRequest(assignmentId: string) {
  const a = await db.assignment.findUniqueOrThrow({ where: { id: assignmentId }, include: fullInclude });
  if (a.person.isTestBot) {
    await db.assignment.update({ where: { id: a.id }, data: { status: "ACCEPTED", notifiedAt: new Date(), respondedAt: new Date() } });
    return;
  }
  const org = await getOrg(a.organizationId);
  const when = fmtService(a.service.startsAt, org.timezone);
  await notify({
    org, person: a.person, kind: "assignment",
    sms: `${org.smsPrefix}: You're on ${a.position.name} – ${when}. Reply YES to confirm or NO if you can't make it. Ref ${a.refCode}`,
    emailSubject: `You're scheduled: ${a.position.name} – ${when}`,
    emailBody: `Hi ${a.person.firstName},\n\nYou're scheduled for ${a.position.name} on ${when}.\nConfirm or decline here: ${appUrl("/")}`,
  });
  await db.assignment.update({ where: { id: a.id }, data: { notifiedAt: new Date() } });
}

/** Publish a service: send every pending request and take the baseline snapshot for change markers. */
export async function publishService(serviceId: string, actorId?: string) {
  const s = await db.service.findUniqueOrThrow({ where: { id: serviceId }, include: { assignments: true } });
  await db.service.update({ where: { id: s.id }, data: { publishedAt: new Date() } });
  for (const a of s.assignments) if (a.status === "PENDING" && !a.notifiedAt) await sendAssignmentRequest(a.id);
  const { takeSnapshot } = await import("./lineup");
  await takeSnapshot(s.id, "PUBLISHED");
  const { noticeMissingAvailability } = await import("./availability");
  await noticeMissingAvailability(s.id);
  await audit(s.organizationId, actorId ?? null, "service.publish", { serviceId });
}

export async function acceptAssignment(assignmentId: string, personId: string) {
  const a = await db.assignment.findFirstOrThrow({ where: { id: assignmentId, personId }, include: fullInclude });
  if (a.status === "DECLINED") throw new Error("This assignment is no longer active.");
  const org = await getOrg(a.organizationId);
  // Saying YES after a NO withdraws the decline and cancels open cover requests.
  await db.swapRequest.updateMany({ where: { fromAssignmentId: a.id, status: "PENDING", type: "COVER" }, data: { status: "CANCELLED" } });
  await db.assignment.update({
    where: { id: a.id },
    data: { status: "ACCEPTED", respondedAt: new Date(), declineRequestedAt: null, declineDeadline: null },
  });
  await afterRosterChange(a.serviceId);
  return { message: `Confirmed: ${a.position.name} – ${fmtService(a.service.startsAt, org.timezone)}. Thank you!` };
}

/**
 * Volunteer says NO (or adds time off over a scheduled date). They stay on the roster
 * until a backup they name accepts. Returns the reply text.
 */
export async function declineAssignment(assignmentId: string, personId: string, opts: { viaSms?: boolean; reason?: string } = {}) {
  const a = await db.assignment.findFirstOrThrow({ where: { id: assignmentId, personId }, include: fullInclude });
  const org = await getOrg(a.organizationId);
  if (a.status === "DECLINED") throw new Error("This assignment is no longer active.");
  if (a.declineRequestedAt) {
    return { message: `You've already asked to be released. Pick a backup by ${fmtShort(a.declineDeadline!, org.timezone)}: ${appUrl(`/r/${a.refCode}`)}`, deadline: a.declineDeadline! };
  }
  const now = new Date();
  if (now >= a.service.startsAt) throw new Error("This service has already started.");
  const { deadline, late } = declineDeadline(a.service.startsAt, now);
  await db.assignment.update({ where: { id: a.id }, data: { declineRequestedAt: now, declineDeadline: deadline, respondedAt: now } });
  const when = fmtService(a.service.startsAt, org.timezone);
  const message = late
    ? `No problem. Service is soon, so please pick a backup by ${fmtShort(deadline, org.timezone)}: ${appUrl(`/r/${a.refCode}`)} — your team lead has been told too. You're still on the schedule until someone accepts.`
    : `No problem. Pick a backup within 24h so your spot is covered: ${appUrl(`/r/${a.refCode}`)}. You're still on the schedule until they accept.`;
  if (!opts.viaSms) await notify({ org, person: a.person, kind: "backup", sms: `${org.smsPrefix}: ${message}`, urgent: late });
  if (late) {
    await notifyLeads(org, a.position.teamId,
      `${org.smsPrefix}: LATE DECLINE: ${fullName(a.person)} can't make ${a.position.name} – ${when}. Backup deadline ${fmtShort(deadline, org.timezone)}.`,
      { link: `/admin/services/${a.serviceId}`, urgent: true, smsToo: true, kind: "escalation" });
  }
  await audit(org.id, personId, "assignment.decline", { assignmentId: a.id, late, reason: opts.reason });
  await afterRosterChange(a.serviceId);
  return { message, deadline };
}

// ---------------------------------------------------------------- swaps (cover + trade)

export async function requestCover(input: { assignmentId: string; requesterId: string; targetPersonId: string }) {
  const a = await db.assignment.findFirstOrThrow({ where: { id: input.assignmentId, personId: input.requesterId }, include: fullInclude });
  const org = await getOrg(a.organizationId);
  if (a.status === "DECLINED") throw new Error("This assignment is no longer active.");
  if (!beforeCutoff(a.service.startsAt)) throw new Error("It's too close to service time for a swap. Please call your team lead.");
  const target = await db.person.findFirstOrThrow({ where: { id: input.targetPersonId, organizationId: org.id } });
  const e = await checkEligible(target, a.positionId, a.service, org);
  if (!e.ok) throw new Error(e.reason);
  const dup = await db.swapRequest.findFirst({ where: { fromAssignmentId: a.id, targetPersonId: target.id, status: "PENDING" } });
  if (dup) throw new Error(`You've already asked ${target.firstName}.`);

  // A cover request without a prior NO starts the same clock.
  let deadline = a.declineDeadline;
  if (!a.declineRequestedAt) {
    const d = declineDeadline(a.service.startsAt);
    deadline = d.deadline;
    await db.assignment.update({ where: { id: a.id }, data: { declineRequestedAt: new Date(), declineDeadline: deadline } });
  }
  const swap = await db.swapRequest.create({
    data: {
      organizationId: org.id, type: "COVER", fromAssignmentId: a.id, requesterId: a.personId, targetPersonId: target.id,
      refCode: await uniqueRef(org.id), expiresAt: deadline!,
    },
  });
  await notify({
    org, person: target, kind: "swap", urgent: !beforeCutoff(a.service.startsAt, new Date(Date.now() + 24 * HOUR)),
    sms: `${org.smsPrefix}: ${a.person.firstName} asked if you can cover ${a.position.name} – ${fmtService(a.service.startsAt, org.timezone)}. Reply YES to take it or NO. Ref ${swap.refCode}`,
    emailSubject: `Can you cover ${a.position.name}?`,
    emailBody: `${a.person.firstName} asked if you can cover ${a.position.name} on ${fmtService(a.service.startsAt, org.timezone)}.\nRespond here: ${appUrl(`/r/${swap.refCode}`)}`,
  });
  await postSwapCard(org.id, a.personId, target.id, swap.id, `Can you cover ${a.position.name} – ${fmtService(a.service.startsAt, org.timezone)} for me?`);
  await afterRosterChange(a.serviceId);
  if (target.isTestBot) await respondSwap(swap.id, target.id, true); // practice bot always says yes
  return swap;
}

export async function proposeTrade(input: { myAssignmentId: string; requesterId: string; theirAssignmentId: string }) {
  const mine = await db.assignment.findFirstOrThrow({ where: { id: input.myAssignmentId, personId: input.requesterId }, include: fullInclude });
  const theirs = await db.assignment.findFirstOrThrow({ where: { id: input.theirAssignmentId, organizationId: mine.organizationId }, include: fullInclude });
  const org = await getOrg(mine.organizationId);
  await validateTrade(mine, theirs, org);
  const expiresAt = new Date(Math.min(
    Date.now() + 24 * HOUR,
    mine.service.startsAt.getTime() - 2 * HOUR,
    theirs.service.startsAt.getTime() - 2 * HOUR,
  ));
  const swap = await db.swapRequest.create({
    data: {
      organizationId: org.id, type: "TRADE", fromAssignmentId: mine.id, toAssignmentId: theirs.id,
      requesterId: mine.personId, targetPersonId: theirs.personId, refCode: await uniqueRef(org.id), expiresAt,
    },
  });
  const tz = org.timezone;
  await notify({
    org, person: theirs.person, kind: "swap",
    sms: `${org.smsPrefix}: ${mine.person.firstName} wants to trade: you take ${mine.position.name} ${fmtService(mine.service.startsAt, tz)}, they take your ${theirs.position.name} ${fmtService(theirs.service.startsAt, tz)}. Reply YES or NO. Ref ${swap.refCode}`,
    emailSubject: `Trade request from ${mine.person.firstName}`,
    emailBody: `${mine.person.firstName} wants to trade dates with you.\nRespond here: ${appUrl(`/r/${swap.refCode}`)}`,
  });
  await postSwapCard(org.id, mine.personId, theirs.personId, swap.id, `Want to trade? You take my ${mine.position.name} ${fmtService(mine.service.startsAt, tz)}, I take your ${theirs.position.name} ${fmtService(theirs.service.startsAt, tz)}.`);
  if (theirs.person.isTestBot) await respondSwap(swap.id, theirs.personId, true);
  return swap;
}

async function validateTrade(mine: FullAssignment, theirs: FullAssignment, org: Organization) {
  if (mine.status === "DECLINED" || theirs.status === "DECLINED") throw new Error("One of those assignments is no longer active.");
  if (mine.personId === theirs.personId) throw new Error("You can't trade with yourself.");
  if (!beforeCutoff(mine.service.startsAt) || !beforeCutoff(theirs.service.startsAt)) throw new Error("It's too close to service time for a trade.");
  const exclude = [mine.id, theirs.id];
  const a = await checkEligible(theirs.person, mine.positionId, mine.service, org, exclude);
  if (!a.ok) throw new Error(a.reason);
  const b = await checkEligible(mine.person, theirs.positionId, theirs.service, org, exclude);
  if (!b.ok) throw new Error(b.reason.replace(mine.person.firstName, "You").replace("isn't", "aren't").replace("has", "have").replace(" is ", " are "));
}

/** Target responds YES/NO to a cover or trade request. */
export async function respondSwap(swapId: string, personId: string, accept: boolean) {
  const swap = await db.swapRequest.findFirstOrThrow({
    where: { id: swapId, targetPersonId: personId },
    include: { fromAssignment: { include: fullInclude }, toAssignment: { include: fullInclude }, requester: true, targetPerson: true },
  });
  const org = await getOrg(swap.organizationId);
  const tz = org.timezone;
  if (swap.status !== "PENDING") throw new Error("This request is no longer open.");
  if (swap.expiresAt < new Date()) {
    await db.swapRequest.update({ where: { id: swap.id }, data: { status: "EXPIRED" } });
    throw new Error("This request has expired.");
  }
  const from = swap.fromAssignment;

  if (!accept) {
    await db.swapRequest.update({ where: { id: swap.id }, data: { status: "DECLINED", respondedAt: new Date() } });
    const sms = swap.type === "COVER"
      ? `${org.smsPrefix}: ${swap.targetPerson.firstName} can't cover ${from.position.name} – ${fmtService(from.service.startsAt, tz)}. Pick another backup by ${fmtShort(from.declineDeadline ?? swap.expiresAt, tz)}: ${appUrl(`/r/${from.refCode}`)}`
      : `${org.smsPrefix}: ${swap.targetPerson.firstName} said no to the trade. You're both still on your original dates.`;
    await notify({ org, person: swap.requester, kind: "swap", sms });
    await postSwapOutcome(org.id, swap.requesterId, swap.targetPersonId, `${swap.targetPerson.firstName} declined the ${swap.type === "COVER" ? "cover" : "trade"} request.`);
    return { message: "Got it — we've let them know." };
  }

  if (swap.type === "COVER") {
    const e = await checkEligible(swap.targetPerson, from.positionId, from.service, org);
    if (!e.ok) throw new Error(e.reason);
    await db.$transaction([
      db.assignment.update({ where: { id: from.id }, data: { status: "DECLINED", endedReason: "covered" } }),
      db.assignment.create({
        data: {
          organizationId: org.id, serviceId: from.serviceId, positionId: from.positionId, personId: swap.targetPersonId,
          status: "ACCEPTED", refCode: await uniqueRef(org.id), notifiedAt: new Date(), respondedAt: new Date(),
        },
      }),
      db.swapRequest.update({ where: { id: swap.id }, data: { status: "ACCEPTED", respondedAt: new Date() } }),
      db.swapRequest.updateMany({ where: { fromAssignmentId: from.id, status: "PENDING", id: { not: swap.id } }, data: { status: "CANCELLED" } }),
    ]);
    const msg = `${org.smsPrefix}: Swap confirmed: ${swap.targetPerson.firstName} is covering ${from.position.name} – ${fmtService(from.service.startsAt, tz)} for ${swap.requester.firstName}.`;
    await notify({ org, person: swap.requester, kind: "swap", sms: msg });
    await notify({ org, person: swap.targetPerson, kind: "swap", sms: msg });
    await leadHeadsUp(org, from, msg);
    await audit(org.id, personId, "swap.cover", { swapId: swap.id });
    await postSwapOutcome(org.id, swap.requesterId, swap.targetPersonId, `✓ Swap confirmed: ${swap.targetPerson.firstName} is now on ${from.position.name} – ${fmtService(from.service.startsAt, tz)}. ${swap.requester.firstName} is off that date.`);
    await afterRosterChange(from.serviceId, { affected: [swap.requester, swap.targetPerson], teamId: from.position.teamId, summary: msg });
    return { message: `You're on ${from.position.name} – ${fmtService(from.service.startsAt, tz)}. Thank you!` };
  }

  // TRADE
  const to = swap.toAssignment!;
  await validateTrade(from, to, org);
  await db.$transaction([
    db.assignment.update({ where: { id: from.id }, data: { personId: to.personId, status: "ACCEPTED", declineRequestedAt: null, declineDeadline: null } }),
    db.assignment.update({ where: { id: to.id }, data: { personId: from.personId, status: "ACCEPTED", declineRequestedAt: null, declineDeadline: null } }),
    db.swapRequest.update({ where: { id: swap.id }, data: { status: "ACCEPTED", respondedAt: new Date() } }),
  ]);
  const msg = `${org.smsPrefix}: Trade confirmed: ${swap.targetPerson.firstName} now has ${from.position.name} ${fmtService(from.service.startsAt, tz)}; ${swap.requester.firstName} has ${to.position.name} ${fmtService(to.service.startsAt, tz)}.`;
  await notify({ org, person: swap.requester, kind: "swap", sms: msg });
  await notify({ org, person: swap.targetPerson, kind: "swap", sms: msg });
  await leadHeadsUp(org, from, msg);
  await audit(org.id, personId, "swap.trade", { swapId: swap.id });
  await postSwapOutcome(org.id, swap.requesterId, swap.targetPersonId, `✓ Trade confirmed: ${swap.targetPerson.firstName} now has ${from.position.name} ${fmtService(from.service.startsAt, tz)}; ${swap.requester.firstName} now has ${to.position.name} ${fmtService(to.service.startsAt, tz)}.`);
  await afterRosterChange(from.serviceId, { affected: [swap.requester, swap.targetPerson], teamId: from.position.teamId, summary: msg });
  if (to.serviceId !== from.serviceId) await afterRosterChange(to.serviceId, { affected: [swap.requester, swap.targetPerson], teamId: to.position.teamId, summary: msg });
  return { message: "Trade confirmed. Thank you!" };
}

async function leadHeadsUp(org: Organization, a: FullAssignment, msg: string) {
  await notifyLeads(org, a.position.teamId, msg, { link: `/admin/services/${a.serviceId}`, smsToo: org.leadSwapSms, kind: "swap" });
}

// ---------------------------------------------------------------- time off

/** Assignments a new blockout would collide with. */
export async function blockoutConflicts(personId: string, b: Pick<Blockout, "startDate" | "endDate" | "weekday" | "nthWeek">, tz: string) {
  const upcoming = await db.assignment.findMany({
    where: { personId, status: { not: "DECLINED" }, service: { startsAt: { gt: new Date() } } },
    include: fullInclude,
  });
  return upcoming.filter((a) => blockoutCovers(b, localDate(a.service.startsAt, tz)));
}

// ---------------------------------------------------------------- position requests

export async function requestPosition(personId: string, positionId: string) {
  const person = await db.person.findUniqueOrThrow({ where: { id: personId } });
  const pos = await db.position.findFirstOrThrow({ where: { id: positionId, organizationId: person.organizationId }, include: { team: true } });
  const org = await getOrg(person.organizationId);
  const existing = await db.positionRequest.findFirst({ where: { personId, positionId, status: "PENDING" } });
  if (existing) throw new Error("You've already requested this position.");
  const req = await db.positionRequest.create({ data: { personId, positionId, refCode: await uniqueRef(org.id) } });
  await notifyLeads(org, pos.teamId,
    `${org.smsPrefix}: ${fullName(person)} asked to serve on ${pos.name}. Reply YES ${req.refCode} to approve or NO ${req.refCode}.`,
    { link: "/admin", smsToo: true, kind: "position-request" });
  return req;
}

export async function decidePositionRequest(requestId: string, approve: boolean, actorId: string) {
  const req = await db.positionRequest.findUniqueOrThrow({ where: { id: requestId }, include: { person: true, position: true } });
  if (req.status !== "PENDING") throw new Error("Already decided.");
  const org = await getOrg(req.person.organizationId);
  await db.positionRequest.update({ where: { id: req.id }, data: { status: approve ? "ACCEPTED" : "DECLINED" } });
  if (approve) {
    await db.qualification.upsert({
      where: { personId_positionId: { personId: req.personId, positionId: req.positionId } },
      update: {}, create: { personId: req.personId, positionId: req.positionId },
    });
    // Approving a position on another team also puts them on that team, so they can be scheduled.
    await db.teamMembership.upsert({
      where: { personId_teamId: { personId: req.personId, teamId: req.position.teamId } },
      update: {}, create: { personId: req.personId, teamId: req.position.teamId },
    });
  }
  await notify({ org, person: req.person, kind: "position-request",
    sms: `${org.smsPrefix}: ${approve ? `You're approved for ${req.position.name}.` : `Your request for ${req.position.name} wasn't approved this time. Talk to your team lead.`}` });
  await audit(org.id, actorId, "position.request." + (approve ? "approve" : "deny"), { requestId });
}

// ---------------------------------------------------------------- scheduler work

/** Escalate expired declines, expire swaps, send reminders. Idempotent. */
export async function processDeadlines(now = new Date()) {
  let escalated = 0;
  const expiredSwaps = await db.swapRequest.findMany({ where: { status: "PENDING", expiresAt: { lte: now } }, include: { requester: true, fromAssignment: true } });
  for (const s of expiredSwaps) {
    await db.swapRequest.update({ where: { id: s.id }, data: { status: s.type === "TRADE" ? "CANCELLED" : "EXPIRED" } });
    if (s.type === "TRADE") {
      const org = await getOrg(s.organizationId);
      await notify({ org, person: s.requester, kind: "swap", sms: `${org.smsPrefix}: Your trade request expired without an answer. You're still on your original date.` });
    }
  }

  const overdue = await db.assignment.findMany({
    where: { status: { not: "DECLINED" }, declineRequestedAt: { not: null }, declineDeadline: { lte: now }, escalatedAt: null },
    include: fullInclude,
  });
  for (const a of overdue) {
    if (a.person.isTestBot) {
      // Practice bot keeps its slot if no tester covers it — no escalation noise.
      await db.assignment.update({ where: { id: a.id }, data: { declineRequestedAt: null, declineDeadline: null } });
      await db.swapRequest.updateMany({ where: { fromAssignmentId: a.id, status: "PENDING" }, data: { status: "EXPIRED" } });
      continue;
    }
    const org = await getOrg(a.organizationId);
    await db.assignment.update({ where: { id: a.id }, data: { status: "DECLINED", escalatedAt: now, endedReason: "escalated" } });
    await db.swapRequest.updateMany({ where: { fromAssignmentId: a.id, status: "PENDING" }, data: { status: "EXPIRED" } });
    await notifyLeads(org, a.position.teamId,
      `${org.smsPrefix}: UNCOVERED: ${a.position.name} – ${fmtService(a.service.startsAt, org.timezone)}. ${a.person.firstName} declined, no backup confirmed. Fill it: ${appUrl(`/admin/services/${a.serviceId}`)}`,
      { link: `/admin/services/${a.serviceId}`, urgent: true, smsToo: true, kind: "escalation" });
    await notify({ org, person: a.person, kind: "backup", sms: `${org.smsPrefix}: No backup confirmed in time, so ${a.position.name} – ${fmtService(a.service.startsAt, org.timezone)} has gone to your team lead. You're off the schedule for that one.` });
    await afterRosterChange(a.serviceId);
    escalated++;
  }

  // Reminder to EVERYONE on a published service, N hours before (default 48 = 2 days).
  // Unconfirmed people get YES/NO; confirmed people can still reply NO to start a backup search.
  const maxHours = Math.max(48, ...(await db.organization.findMany({ select: { reminderHoursBefore: true } })).map((o) => o.reminderHoursBefore));
  const upcoming = await db.assignment.findMany({
    where: {
      status: { not: "DECLINED" }, declineRequestedAt: null, remindedAt: null,
      service: { publishedAt: { not: null }, startsAt: { gt: now, lte: new Date(now.getTime() + maxHours * HOUR) } },
    },
    include: fullInclude,
  });
  let reminders = 0;
  for (const a of upcoming) {
    const org = await getOrg(a.organizationId);
    if (a.service.startsAt.getTime() - now.getTime() > org.reminderHoursBefore * HOUR) continue;
    if (a.person.isTestBot) continue;
    // Skip if they were only just asked (the request itself is the reminder).
    if (a.status === "PENDING" && a.notifiedAt && a.notifiedAt > new Date(now.getTime() - 12 * HOUR)) continue;
    const when = fmtService(a.service.startsAt, org.timezone);
    const sms = a.status === "ACCEPTED"
      ? `${org.smsPrefix}: Reminder — you're serving ${a.position.name} on ${when}. See you there! Can't make it anymore? Reply NO ${a.refCode} and pick a backup.`
      : `${org.smsPrefix}: Reminder — you're scheduled for ${a.position.name} on ${when} and haven't confirmed. Reply YES ${a.refCode} to confirm or NO ${a.refCode} if you can't.`;
    await notify({ org, person: a.person, kind: "reminder", sms });
    await db.assignment.update({ where: { id: a.id }, data: { remindedAt: now } });
    reminders++;
  }

  // 24h before: alert leads about anyone who still hasn't replied.
  const silent = await db.assignment.findMany({
    where: { status: "PENDING", declineRequestedAt: null, notifiedAt: { not: null }, noResponseAlertAt: null, service: { startsAt: { gt: now, lte: new Date(now.getTime() + 24 * HOUR) } } },
    include: fullInclude,
  });
  for (const a of silent) {
    if (a.person.isTestBot) continue;
    const org = await getOrg(a.organizationId);
    await notifyLeads(org, a.position.teamId,
      `${org.smsPrefix}: NO RESPONSE: ${fullName(a.person)} hasn't confirmed ${a.position.name} – ${fmtService(a.service.startsAt, org.timezone)}.`,
      { link: `/admin/services/${a.serviceId}`, smsToo: true, kind: "escalation" });
    await db.assignment.update({ where: { id: a.id }, data: { noResponseAlertAt: now } });
  }
  return { escalated, expiredSwaps: expiredSwaps.length, reminders };
}
