// Schedule board: plan several services at once. Availability is computed in memory from one
// batch of queries (fast even on a remote database), and "Fill open slots" picks people fairly.

import { db } from "./db";
import { blockoutCovers, createAssignment } from "./engine";
import { localDate } from "./tz";
import { recentSamePosition } from "./insights";
import type { Organization, Person } from "@prisma/client";

const HOUR = 3600 * 1000;

export async function loadBoard(org: Organization, opts: { serviceIds?: string[]; weeks?: number; includePractice?: boolean; teamIds?: string[] | null }) {
  const now = new Date();
  const services = await db.service.findMany({
    where: {
      organizationId: org.id,
      ...(opts.serviceIds?.length ? { id: { in: opts.serviceIds } } : { startsAt: { gt: now, lte: new Date(now.getTime() + (opts.weeks ?? 6) * 7 * 24 * HOUR) } }),
      ...(opts.includePractice ? {} : { isPractice: false }),
    },
    include: {
      needs: true,
      assignments: { where: { status: { not: "DECLINED" } }, include: { person: true } },
    },
    orderBy: { startsAt: "asc" },
  });
  const teams = await db.team.findMany({
    where: { organizationId: org.id, archivedAt: null, ...(opts.teamIds ? { id: { in: opts.teamIds } } : {}) },
    include: { positions: { where: { archivedAt: null }, orderBy: { sortOrder: "asc" }, include: { qualifications: { include: { person: { include: { blockouts: true } } } } } } },
    orderBy: { sortOrder: "asc" },
  });
  // Every non-declined assignment in the window (for "already serving" + fairness counts).
  const windowStart = services.length ? new Date(services[0].startsAt.getTime() - 28 * 24 * HOUR) : now;
  const windowEnd = services.length ? new Date(services[services.length - 1].startsAt.getTime() + 3 * HOUR) : now;
  const all = await db.assignment.findMany({
    where: { organizationId: org.id, status: { not: "DECLINED" }, service: { startsAt: { gte: windowStart, lte: windowEnd } } },
    select: { personId: true, serviceId: true, service: { select: { startsAt: true } } },
  });

  const servingAround = (personId: string, at: Date) =>
    all.some((a) => a.personId === personId && Math.abs(a.service.startsAt.getTime() - at.getTime()) <= 3 * HOUR);
  const loadCount = (personId: string) => all.filter((a) => a.personId === personId).length;

  const positions = teams.flatMap((t) => t.positions.map((p) => ({ ...p, team: t })));
  // Only show rows that some service in view actually needs or has someone on.
  const rows = positions.filter((p) => services.some((s) => s.needs.some((n) => n.positionId === p.id && n.count > 0) || s.assignments.some((a) => a.positionId === p.id)));

  const cells = new Map<string, { need: number; people: { id: string; name: string; status: string; assignmentId: string }[]; available: Person[] }>();
  for (const s of services) {
    const dateStr = localDate(s.startsAt, org.timezone);
    for (const p of rows) {
      const on = s.assignments.filter((a) => a.positionId === p.id);
      const available = p.qualifications
        .map((q) => q.person)
        .filter((person) => person.active && (s.isPractice || !person.isTestBot))
        .filter((person) => !person.blockouts.some((b) => blockoutCovers(b, dateStr)))
        .filter((person) => !servingAround(person.id, s.startsAt))
        .sort((a, b) => loadCount(a.id) - loadCount(b.id) || a.firstName.localeCompare(b.firstName));
      cells.set(`${s.id}:${p.id}`, {
        need: s.needs.find((n) => n.positionId === p.id)?.count ?? 0,
        people: on.map((a) => ({ id: a.personId, name: `${a.person.firstName} ${a.person.lastName[0] ?? ""}.`, status: a.declineRequestedAt ? "DECLINING" : a.status, assignmentId: a.id })),
        available,
      });
    }
  }
  return { services, rows, cells, loadCount };
}

/**
 * Fill every open slot in the given services with available, qualified people —
 * least-scheduled first, avoiding back-to-back services and people stuck in the same role when possible.
 * Only touches DRAFT (unpublished) services so nothing is texted until the admin publishes.
 */
export async function autoFill(org: Organization, serviceIds: string[], actorId: string, teamIds: string[] | null) {
  let filled = 0;
  const lastServed = new Map<string, number>();
  for (const id of serviceIds) {
    const s = await db.service.findUnique({ where: { id } });
    if (!s || s.publishedAt || s.organizationId !== org.id) continue;
    const board = await loadBoard(org, { serviceIds: [id], includePractice: s.isPractice, teamIds });
    for (const p of board.rows) {
      const cell = board.cells.get(`${id}:${p.id}`)!;
      let open = cell.need - cell.people.length;
      const taken = new Set<string>();
      // Rotation: avoid back-to-back weeks, then people who keep doing this same role, then the least scheduled.
      const same = new Map<string, number>();
      for (const c of cell.available) same.set(c.id, await recentSamePosition(c.id, p.id));
      const candidates = [...cell.available].sort((a, b) => {
        const weekGap = (x: Person) => (lastServed.has(x.id) && s.startsAt.getTime() - lastServed.get(x.id)! < 8 * 24 * HOUR ? 1 : 0);
        return weekGap(a) - weekGap(b) || (same.get(a.id)! >= 3 ? 1 : 0) - (same.get(b.id)! >= 3 ? 1 : 0) || board.loadCount(a.id) - board.loadCount(b.id);
      });
      for (const person of candidates) {
        if (open <= 0) break;
        if (taken.has(person.id)) continue;
        try {
          await createAssignment({ orgId: org.id, serviceId: id, positionId: p.id, personId: person.id, actorId });
          taken.add(person.id);
          lastServed.set(person.id, s.startsAt.getTime());
          open--; filled++;
        } catch { /* became ineligible (e.g. just placed elsewhere) — try next */ }
      }
    }
  }
  return filled;
}
