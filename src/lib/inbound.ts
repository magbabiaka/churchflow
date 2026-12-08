// Inbound SMS: YES / NO replies (optionally with a 4-digit ref), STOP/START/HELP,
// and free text (forwarded to the sender of the latest broadcast).

import { db } from "./db";
import { notify, sendSms } from "./messaging";
import { acceptAssignment, declineAssignment, decidePositionRequest, respondSwap } from "./engine";
import { fmtService } from "./tz";
import { fullName, normalizePhone } from "./util";

const YES = new Set(["YES", "Y", "YEAH", "YEP", "YA", "OK", "OKAY", "CONFIRM", "SURE", "ACCEPT"]);
const NO = new Set(["NO", "N", "NOPE", "CANT", "CANNOT", "DECLINE", "UNAVAILABLE"]);
const STOP = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT"]);
const START = new Set(["START", "UNSTOP", "YES START", "OPTIN"]);

export function parseReply(body: string): { intent: "YES" | "NO" | "STOP" | "START" | "HELP" | "OTHER"; ref?: string } {
  const clean = body.toUpperCase().replace(/[’']/g, "").replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const ref = clean.match(/\b(\d{4,5})\b/)?.[1];
  const word = clean.replace(/\b\d{4,5}\b/, "").trim().split(" ")[0] ?? "";
  if (STOP.has(clean) || STOP.has(word) && clean.split(" ").length === 1) return { intent: "STOP" };
  if (START.has(clean)) return { intent: "START" };
  if (word === "HELP" || word === "INFO") return { intent: "HELP" };
  if (YES.has(word)) return { intent: "YES", ref };
  if (NO.has(word) || clean.startsWith("CAN T") || clean.startsWith("CANT")) return { intent: "NO", ref };
  return { intent: "OTHER", ref };
}

type OpenItem =
  | { kind: "assignment"; id: string; ref: string; label: string }
  | { kind: "swap"; id: string; ref: string; label: string }
  | { kind: "position"; id: string; ref: string; label: string };

export async function openItemsFor(personId: string, includeConfirmed = false): Promise<OpenItem[]> {
  const person = await db.person.findUniqueOrThrow({ where: { id: personId }, include: { organization: true, memberships: { where: { isLead: true } } } });
  const tz = person.organization.timezone;
  const now = new Date();
  const [assignments, swaps, posReqs] = await Promise.all([
    db.assignment.findMany({
      where: { personId, status: includeConfirmed ? { in: ["PENDING", "ACCEPTED"] } : "PENDING", declineRequestedAt: null, service: { startsAt: { gt: now } } },
      include: { position: true, service: true }, orderBy: { service: { startsAt: "asc" } },
    }),
    db.swapRequest.findMany({
      where: { targetPersonId: personId, status: "PENDING", expiresAt: { gt: now } },
      include: { fromAssignment: { include: { position: true, service: true } } },
    }),
    person.memberships.length || person.role === "ORG_ADMIN"
      ? db.positionRequest.findMany({
          where: { status: "PENDING", person: { organizationId: person.organizationId }, ...(person.role === "ORG_ADMIN" ? {} : { position: { teamId: { in: person.memberships.map((m) => m.teamId) } } }) },
          include: { person: true, position: true },
        })
      : Promise.resolve([]),
  ]);
  return [
    ...swaps.map((s) => ({ kind: "swap" as const, id: s.id, ref: s.refCode, label: `${s.type === "COVER" ? "cover" : "trade"} ${s.fromAssignment.position.name} ${fmtService(s.fromAssignment.service.startsAt, tz)}` })),
    ...assignments.map((a) => ({ kind: "assignment" as const, id: a.id, ref: a.refCode, label: `${a.position.name} ${fmtService(a.service.startsAt, tz)}` })),
    ...posReqs.map((r) => ({ kind: "position" as const, id: r.id, ref: r.refCode, label: `${fullName(r.person)} for ${r.position.name}` })),
  ];
}

/** Handle one inbound SMS. Returns the reply text (sent back by the caller or by us). */
export async function handleInbound(fromRaw: string, body: string, opts: { reply?: boolean } = { reply: true }): Promise<string> {
  const from = normalizePhone(fromRaw) ?? fromRaw;
  const person = await db.person.findFirst({ where: { phone: from, active: true }, include: { organization: true } });
  const orgForLog = person?.organization ?? (await db.organization.findFirst());
  if (orgForLog) {
    await db.message.create({ data: { organizationId: orgForLog.id, personId: person?.id, channel: "SMS", direction: "IN", to: from, body, kind: "inbound", status: "RECEIVED" } });
  }
  if (!person) return "This number isn't linked to a ChurchFlow account. Please contact your team lead.";
  const org = person.organization;
  const { intent, ref } = parseReply(body);

  const respond = async (text: string) => {
    if (opts.reply) await sendSms({ org, person, to: from, body: `${org.smsPrefix}: ${text}`, kind: "reply", urgent: true });
    return text;
  };

  if (intent === "STOP") {
    await db.person.update({ where: { id: person.id }, data: { smsOptOutAt: new Date() } });
    return "Opted out"; // Twilio sends the carrier-required STOP confirmation itself.
  }
  if (intent === "START") {
    await db.person.update({ where: { id: person.id }, data: { smsOptOutAt: null } });
    return "Opted in";
  }
  if (intent === "HELP") return respond("Scheduling texts from your church team. Reply YES or NO to requests, STOP to opt out. Questions? Contact your team lead.");

  if (intent === "OTHER") {
    // Forward free-text replies to whoever sent the most recent broadcast to this person.
    const lastBroadcast = await db.message.findFirst({ where: { personId: person.id, broadcastId: { not: null }, direction: "OUT" }, orderBy: { createdAt: "desc" } });
    if (lastBroadcast?.broadcastId) {
      const b = await db.broadcast.findUnique({ where: { id: lastBroadcast.broadcastId } });
      const author = b ? await db.person.findUnique({ where: { id: b.authorId } }) : null;
      if (author) {
        await db.notification.create({ data: { personId: author.id, text: `Reply from ${fullName(person)}: ${body}`, link: "/admin/outbox" } });
        await notify({ org, person: author, kind: "forward", sms: `${org.smsPrefix}: Reply from ${fullName(person)}: ${body}` });
        return "Forwarded";
      }
    }
    return respond("Sorry, we didn't catch that. Reply YES or NO (with the Ref number if you have more than one request).");
  }

  let items = await openItemsFor(person.id);
  let target: OpenItem | undefined;
  if (ref) target = items.find((i) => i.ref === ref);
  else if (items.length === 1) target = items[0];
  // "NO 1234" after a reminder for something they already confirmed.
  if (!target && intent === "NO") {
    const withConfirmed = await openItemsFor(person.id, true);
    if (ref) target = withConfirmed.find((i) => i.ref === ref);
    else if (!items.length && withConfirmed.filter((i) => i.kind === "assignment").length === 1) target = withConfirmed.find((i) => i.kind === "assignment");
    if (!target && !items.length) items = withConfirmed;
  }

  if (!target) {
    if (!items.length) return respond("You don't have any open requests right now.");
    if (ref) return respond(`We couldn't find Ref ${ref}. Your open requests: ${items.map((i) => `${i.label} (Ref ${i.ref})`).join("; ")}.`);
    return respond(`You have ${items.length} open requests. Reply ${intent} with the Ref: ${items.map((i) => `${i.label} → ${intent} ${i.ref}`).join("; ")}`);
  }

  try {
    if (target.kind === "assignment") {
      if (intent === "YES") return respond((await acceptAssignment(target.id, person.id)).message);
      return respond((await declineAssignment(target.id, person.id, { viaSms: true })).message);
    }
    if (target.kind === "swap") return respond((await respondSwap(target.id, person.id, intent === "YES")).message);
    await decidePositionRequest(target.id, intent === "YES", person.id);
    return respond(intent === "YES" ? `Approved: ${target.label}.` : `Declined: ${target.label}.`);
  } catch (e) {
    return respond((e as Error).message);
  }
}
