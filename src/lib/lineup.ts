// Day lineup broadcasts: the team only ever gets the FINAL roster.
// - 7 PM evening before: full roster, lines changed since the last send marked with *
// - 7 AM day of: changes-only UPDATE (or a one-line reminder if nothing changed)
// - Swaps never trigger a team-wide text. After the morning send, a change texts only
//   the people involved (done by the engine) and the team lead (done here).

import { db } from "./db";
import { notify } from "./messaging";
import { appUrl, fullName, hmac } from "./util";
import { addDays, atLocalHour, fmtClock, fmtService, localDate } from "./tz";
import type { Organization, Person } from "@prisma/client";

export type RosterPerson = { id: string; name: string; first: string; status: "ACCEPTED" | "PENDING" | "DECLINING"; bot?: boolean };
export type RosterPosition = { id: string; name: string; label: string; teamId: string; team: string; need: number; people: RosterPerson[] };
export type Roster = { positions: RosterPosition[] };

export async function buildRoster(serviceId: string): Promise<Roster> {
  const s = await db.service.findUniqueOrThrow({
    where: { id: serviceId },
    include: {
      needs: { include: { position: { include: { team: true } } } },
      assignments: { where: { status: { not: "DECLINED" } }, include: { person: true, position: { include: { team: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  const map = new Map<string, RosterPosition>();
  const add = (pos: { id: string; name: string; teamId: string; sortOrder: number; team: { name: string; sortOrder: number } }) => {
    if (!map.has(pos.id)) map.set(pos.id, { id: pos.id, name: pos.name, label: pos.name, teamId: pos.teamId, team: pos.team.name, need: 0, people: [] });
    return map.get(pos.id)!;
  };
  const order = new Map<string, number>();
  for (const n of s.needs) { add(n.position).need = n.count; order.set(n.positionId, n.position.team.sortOrder * 1000 + n.position.sortOrder); }
  for (const a of s.assignments) {
    const rp = add(a.position);
    order.set(a.positionId, a.position.team.sortOrder * 1000 + a.position.sortOrder);
    rp.people.push({
      id: a.personId, name: fullName(a.person), first: a.person.firstName, bot: a.person.isTestBot || undefined,
      status: a.declineRequestedAt ? "DECLINING" : a.status === "ACCEPTED" ? "ACCEPTED" : "PENDING",
    });
  }
  const positions = [...map.values()].sort((a, b) => (order.get(a.id)! - order.get(b.id)!) || a.name.localeCompare(b.name));
  // Disambiguate same-named positions on different teams ("Production Audio").
  const counts = new Map<string, number>();
  for (const p of positions) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
  for (const p of positions) if (counts.get(p.name)! > 1) p.label = `${p.team} ${p.name}`;
  return { positions };
}

export async function takeSnapshot(serviceId: string, kind: string, roster?: Roster) {
  const r = roster ?? (await buildRoster(serviceId));
  return db.lineupSnapshot.create({ data: { serviceId, kind, roster: r as unknown as object } });
}

async function lastSnapshot(serviceId: string, kinds?: string[]) {
  const s = await db.lineupSnapshot.findFirst({ where: { serviceId, ...(kinds ? { kind: { in: kinds } } : {}) }, orderBy: { sentAt: "desc" } });
  return s ? (s.roster as unknown as Roster) : null;
}

export type Change = { label: string; added: string[]; removed: string[]; addedIds: string[]; text: string };

/** Net changes in WHO is assigned, per position. A→B→A collapses to no change. */
export function diffRosters(prev: Roster | null, curr: Roster): Change[] {
  if (!prev) return [];
  const prevMap = new Map(prev.positions.map((p) => [p.id, p]));
  const out: Change[] = [];
  for (const p of curr.positions) {
    const before = prevMap.get(p.id)?.people ?? [];
    const beforeIds = new Set(before.map((x) => x.id));
    const nowIds = new Set(p.people.map((x) => x.id));
    const added = p.people.filter((x) => !beforeIds.has(x.id));
    const removed = before.filter((x) => !nowIds.has(x.id));
    if (!added.length && !removed.length) continue;
    const parts: string[] = [];
    const n = Math.max(added.length, removed.length);
    for (let i = 0; i < n; i++) {
      const a = added[i], r = removed[i];
      if (a && r) parts.push(`${a.first} for ${r.first} (${p.label})`);
      else if (a) parts.push(`${a.first} filled open ${p.label} slot`);
      else if (r) parts.push(`${r.first} off ${p.label} (now open)`);
    }
    out.push({ label: p.label, added: added.map((x) => x.first), removed: removed.map((x) => x.first), addedIds: added.map((x) => x.id), text: parts.join(", ") });
  }
  for (const p of prev.positions) {
    if (!curr.positions.find((c) => c.id === p.id) && p.people.length) {
      out.push({ label: p.label, added: [], removed: p.people.map((x) => x.first), addedIds: [], text: p.people.map((x) => `${x.first} off ${p.label}`).join(", ") });
    }
  }
  return out;
}

export function lineupLink(serviceId: string) {
  return appUrl(`/s/${serviceId}.${hmac("lineup:" + serviceId)}`);
}

export function verifyLineupToken(token: string): string | null {
  const [id, sig] = token.split(".");
  return id && sig && hmac("lineup:" + id) === sig ? id : null;
}

/** Full-roster SMS. Only confirmed people are listed by name; everything else rolls into "Open". */
export function formatFull(org: Organization, when: string, roster: Roster, changes: Change[], link: string) {
  const changedIds = new Set(changes.flatMap((c) => c.addedIds));
  const lines = [`${org.smsPrefix} – ${when} lineup`];
  const open: string[] = [];
  for (const p of roster.positions) {
    const confirmed = p.people.filter((x) => x.status === "ACCEPTED");
    // Confirmed people first, then anyone still deciding, so a "* changed" note always has a name to point at.
    const names = [
      ...confirmed.map((x) => x.first + (changedIds.has(x.id) ? "*" : "")),
      ...p.people.filter((x) => x.status === "PENDING").map((x) => `${x.first}${changedIds.has(x.id) ? "*" : ""} (unconfirmed)`),
      ...p.people.filter((x) => x.status === "DECLINING").map((x) => `${x.first} (finding cover)`),
    ];
    lines.push(`${p.label}: ${names.length ? names.join(", ") : "open"}`);
    const missing = Math.max(p.need, p.people.length) - confirmed.length;
    if (missing > 0) {
      const unconfirmed = p.people.length - confirmed.length;
      const empty = missing - unconfirmed;
      const bits = [empty > 0 ? `${empty} empty` : "", unconfirmed > 0 ? `${unconfirmed} unconfirmed` : ""].filter(Boolean);
      open.push(`${p.label} (${bits.join(", ")})`);
    }
  }
  lines.push(`Open: ${open.length ? open.join(", ") : "none"}`);
  if (changes.length) lines.push(`* changed: ${changes.map((c) => c.text).join("; ")}`);
  lines.push(`Full plan: ${link}`);
  return { text: lines.join("\n"), open };
}

async function recipients(orgId: string, roster: Roster, practice = false) {
  const serving = new Set(roster.positions.flatMap((p) => p.people.map((x) => x.id)));
  const teamIds = [...new Set(roster.positions.map((p) => p.teamId))];
  const people = await db.person.findMany({
    where: {
      organizationId: orgId, active: true, isTestBot: false,
      OR: [
        { id: { in: [...serving] } },
        ...(practice ? [] : [{ role: "LEADERSHIP" as const }]),
        { memberships: { some: { teamId: { in: teamIds }, isLead: true } } },
      ],
    },
  });
  return { all: people, servingIds: serving };
}

async function leadsOf(orgId: string, roster: Roster) {
  const teamIds = [...new Set(roster.positions.map((p) => p.teamId))];
  const leads = await db.person.findMany({ where: { organizationId: orgId, active: true, memberships: { some: { teamId: { in: teamIds }, isLead: true } } } });
  return leads.length ? leads : db.person.findMany({ where: { organizationId: orgId, active: true, role: "ORG_ADMIN" } });
}

export async function sendEvening(serviceId: string, kind: "EVENING" | "MORNING" = "EVENING") {
  const s = await db.service.findUniqueOrThrow({ where: { id: serviceId }, include: { organization: true } });
  const org = s.organization;
  const roster = await buildRoster(serviceId);
  const changes = diffRosters(await lastSnapshot(serviceId), roster);
  const { text, open } = formatFull(org, fmtService(s.startsAt, org.timezone), roster, changes, lineupLink(serviceId));
  const { all } = await recipients(org.id, roster, s.isPractice);
  for (const p of all) await notify({ org, person: p, kind: "lineup", sms: text, emailSubject: `${s.name} lineup – ${fmtService(s.startsAt, org.timezone)}` });
  if (open.length) {
    for (const l of await leadsOf(org.id, roster)) {
      await db.notification.create({ data: { personId: l.id, text: `Open slots for ${s.name} ${fmtService(s.startsAt, org.timezone)}: ${open.join(", ")}`, link: `/admin/services/${s.id}` } });
    }
  }
  await takeSnapshot(serviceId, kind, roster);
  return { recipients: all.length, changes: changes.length, text };
}

export async function sendMorning(serviceId: string) {
  const s = await db.service.findUniqueOrThrow({ where: { id: serviceId }, include: { organization: true } });
  const org = s.organization;
  const roster = await buildRoster(serviceId);
  const hadEvening = !!(await lastSnapshot(serviceId, ["EVENING"]));
  // Team never got an evening lineup (e.g. published late) — send the full roster now.
  if (!hadEvening) {
    const r = await sendEvening(serviceId, "MORNING");
    return { ...r, mode: "full" };
  }
  const changes = diffRosters(await lastSnapshot(serviceId), roster);
  const { all, servingIds } = await recipients(org.id, roster, s.isPractice);
  let text: string;
  if (changes.length) {
    const short = changes.map((c) => c.added.length && c.removed.length
      ? `${c.label} now ${c.added.join(", ")} (was ${c.removed.join(", ")})`
      : c.text).join("; ");
    text = `${org.smsPrefix} – ${fmtService(s.startsAt, org.timezone).split(",")[0]} UPDATE: ${short}. Full lineup: ${lineupLink(serviceId)}`;
    for (const p of all) await notify({ org, person: p, kind: "lineup", sms: text });
  } else {
    text = `${org.smsPrefix}: See you today, ${fmtClock(s.startsAt, org.timezone)}. Lineup unchanged.`;
    if (org.morningReminderIfSame) for (const p of all.filter((x) => servingIds.has(x.id))) await notify({ org, person: p, kind: "lineup", sms: text });
  }
  await takeSnapshot(serviceId, "MORNING", roster);
  return { recipients: all.length, changes: changes.length, text, mode: changes.length ? "update" : "reminder" };
}

/**
 * Called after any roster change. Before the morning send: nothing goes out team-wide
 * (the next lineup carries it). After the morning send: the lead gets a text.
 */
export async function afterRosterChange(serviceId: string, info?: { affected?: Person[]; teamId?: string; summary?: string }) {
  const s = await db.service.findUnique({ where: { id: serviceId }, include: { organization: true } });
  if (!s || !s.publishedAt || s.startsAt < new Date()) return;
  const morning = await db.lineupSnapshot.findFirst({ where: { serviceId, kind: "MORNING" } });
  if (!morning || !info?.summary) return;
  const roster = await buildRoster(serviceId);
  const affectedIds = new Set((info.affected ?? []).map((p) => p.id));
  for (const l of await leadsOf(s.organizationId, roster)) {
    if (affectedIds.has(l.id)) continue;
    await notify({ org: s.organization, person: l, kind: "lineup", urgent: true, sms: `${info.summary} (after this morning's lineup)` });
  }
}

/** Scheduler: send due evening/morning lineups. */
export async function lineupTick(now = new Date()) {
  const services = await db.service.findMany({
    where: { publishedAt: { not: null }, startsAt: { gt: now, lte: new Date(now.getTime() + 2 * 24 * 3600 * 1000) } },
    include: { organization: true, snapshots: true },
  });
  const sent: string[] = [];
  for (const s of services) {
    const org = s.organization;
    const day = localDate(s.startsAt, org.timezone);
    const eveningAt = atLocalHour(addDays(day, -1), org.lineupEveningHour, org.timezone);
    let morningAt = atLocalHour(day, org.lineupMorningHour, org.timezone);
    if (morningAt >= s.startsAt) morningAt = new Date(s.startsAt.getTime() - 3 * 3600 * 1000);
    const has = (k: string) => s.snapshots.some((x) => x.kind === k);
    if (now >= morningAt && !has("MORNING")) {
      await sendMorning(s.id); sent.push(`${s.id}:morning`);
    } else if (now >= eveningAt && now < morningAt && !has("EVENING")) {
      await sendEvening(s.id); sent.push(`${s.id}:evening`);
    }
  }
  return sent;
}
