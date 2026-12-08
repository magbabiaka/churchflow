// Growth & rotation insights (admins only).
// Studies serving history, finds people who keep landing in the same role, and suggests
// positions they should try next — preferring roles they're already trained for, then natural
// next steps on the same team, then adjacent skills where the team's bench is thin.

import { db } from "./db";

const DAY = 24 * 3600 * 1000;

/** Skills that build on each other across teams (by position name). Editable in code; names that don't exist are ignored. */
const ADJACENT: Record<string, string[]> = {
  "Audio": ["Sound", "Producer"],
  "Sound": ["Audio"],
  "Camera 1 - FOH": ["Camera Director", "Camera 5 - ROVING CAM"],
  "Camera 3 - KEYS CAM": ["Camera 1 - FOH", "Camera 4 - CROWD CAM"],
  "Camera 4 - CROWD CAM": ["Camera 5 - ROVING CAM", "Camera 1 - FOH"],
  "Camera 5 - ROVING CAM": ["Camera 1 - FOH", "Camera Director"],
  "Camera 6 - GAL RIGHT": ["Camera 7 - GAL LEFT", "Camera 1 - FOH"],
  "Camera 7 - GAL LEFT": ["Camera 6 - GAL RIGHT", "Camera 1 - FOH"],
  "Camera Director": ["Producer", "YouTube"],
  "Producer": ["Camera Director", "Sanctuary Director", "YouTube"],
  "YouTube": ["Producer", "Camera Director"],
  "Center Screen": ["Choir Screen", "Center & Choir Schedule", "Light Engineer"],
  "Choir Screen": ["Center Screen", "Pastors Message"],
  "Center & Choir Schedule": ["Pastors Message", "Center Screen"],
  "Pastors Message": ["Center & Choir Schedule", "Choir Screen"],
  "Light Engineer": ["Center Screen", "Sanctuary Director"],
  "Sanctuary Director": ["Producer", "Light Engineer"],
  "Stand-In": [],
};

export type Suggestion = { positionId: string; name: string; team: string; reason: string; kind: "trained" | "team" | "adjacent"; qualified: boolean; bench: number };
export type Insight = {
  person: { id: string; firstName: string; lastName: string };
  topPosition: string; topCount: number; total: number; streak: number;
  suggestions: Suggestion[];
};

export async function rotationInsights(orgId: string, opts: { days?: number; teamIds?: string[] | null } = {}) {
  const now = new Date();
  const since = new Date(now.getTime() - (opts.days ?? 120) * DAY);
  const positions = await db.position.findMany({
    where: { organizationId: orgId, archivedAt: null, team: { archivedAt: null, NOT: { name: "Beta Practice" } }, ...(opts.teamIds ? { teamId: { in: opts.teamIds } } : {}) },
    include: { team: true, _count: { select: { qualifications: true } } },
  });
  const posById = new Map(positions.map((p) => [p.id, p]));
  const posByName = new Map(positions.map((p) => [p.name, p]));
  // History: everything served or published-and-kept in the window (covered/escalated removals don't count).
  const history = await db.assignment.findMany({
    where: {
      organizationId: orgId, positionId: { in: positions.map((p) => p.id) },
      OR: [{ status: { not: "DECLINED" } }, { endedReason: "traded" }],
      service: { isPractice: false, startsAt: { gte: since }, OR: [{ startsAt: { lte: now } }, { publishedAt: { not: null } }] },
    },
    include: { person: { include: { qualifications: true } }, service: true },
    orderBy: { service: { startsAt: "asc" } },
  });
  const dismissed = await db.insightDismissal.findMany({ where: { until: { gt: now } } });
  const isDismissed = (personId: string, positionId: string) => dismissed.some((d) => d.personId === personId && d.positionId === positionId);

  const byPerson = new Map<string, typeof history>();
  for (const a of history) {
    if (a.person.isTestBot || !a.person.active) continue;
    byPerson.set(a.personId, [...(byPerson.get(a.personId) ?? []), a]);
  }

  const insights: Insight[] = [];
  for (const [, list] of byPerson) {
    if (list.length < 3) continue; // not enough history to call it a pattern
    const counts = new Map<string, number>();
    for (const a of list) counts.set(a.positionId, (counts.get(a.positionId) ?? 0) + 1);
    const [topId, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    let streak = 0;
    for (let i = list.length - 1; i >= 0 && list[i].positionId === topId; i--) streak++;
    const share = topCount / list.length;
    if (share < 0.7 && streak < 4) continue; // they already move around
    const top = posById.get(topId);
    if (!top) continue;
    const person = list[0].person;
    const qualified = new Set(person.qualifications.map((q) => q.positionId));
    const served = new Set(counts.keys());
    const seen = new Set<string>([topId]);
    const out: Suggestion[] = [];
    const add = (p: (typeof positions)[number] | undefined, kind: Suggestion["kind"], reason: string) => {
      if (!p || seen.has(p.id) || isDismissed(person.id, p.id) || p.name === "Stand-In") return;
      seen.add(p.id);
      out.push({ positionId: p.id, name: p.name, team: p.team.name, reason, kind, qualified: qualified.has(p.id), bench: p._count.qualifications });
    };
    // 1) Already trained but rarely/never scheduled there.
    for (const pid of qualified) {
      const p = posById.get(pid);
      if (p && !served.has(pid)) add(p, "trained", `Already trained — hasn't served ${p.name} in the last ${opts.days ?? 120} days`);
    }
    // 2) Adjacent skills (prefer thin benches).
    const adj = (ADJACENT[top.name] ?? []).map((n) => posByName.get(n)).filter((p): p is NonNullable<typeof p> => !!p).sort((a, b) => a._count.qualifications - b._count.qualifications);
    for (const p of adj) add(p, "adjacent", `Builds on ${top.name}${p._count.qualifications <= 2 ? ` · only ${p._count.qualifications} trained` : ""}`);
    // 3) Same team, thinnest bench first.
    for (const p of positions.filter((x) => x.teamId === top.teamId).sort((a, b) => a._count.qualifications - b._count.qualifications)) {
      add(p, "team", `Same team${p._count.qualifications <= 2 ? ` · only ${p._count.qualifications} trained` : ""}`);
    }
    // Mix: up to 2 roles they're already trained for, plus at least 1 new skill to grow into.
    const trained = out.filter((x) => x.kind === "trained").slice(0, 2);
    const growth = out.filter((x) => x.kind !== "trained").slice(0, 3 - trained.length || 1);
    insights.push({ person: { id: person.id, firstName: person.firstName, lastName: person.lastName }, topPosition: top.name, topCount, total: list.length, streak, suggestions: [...growth.slice(0, 1), ...trained, ...growth.slice(1)].slice(0, 3) });
  }
  insights.sort((a, b) => b.topCount / b.total - a.topCount / a.total || b.streak - a.streak);

  // Thin coverage: positions with 2 or fewer trained people.
  const thin = positions.filter((p) => p.name !== "Stand-In" && p._count.qualifications <= 2).sort((a, b) => a._count.qualifications - b._count.qualifications)
    .map((p) => ({ id: p.id, name: p.name, team: p.team.name, trained: p._count.qualifications }));

  return { insights, thin, window: opts.days ?? 120, servicesStudied: new Set(history.map((h) => h.serviceId)).size };
}

/** How many times this person served this position in their last `n` assignments (used by auto-fill to rotate). */
export async function recentSamePosition(personId: string, positionId: string, n = 4) {
  const recent = await db.assignment.findMany({
    where: { personId, status: { not: "DECLINED" }, service: { isPractice: false } },
    orderBy: { service: { startsAt: "desc" } }, take: n, select: { positionId: true },
  });
  return recent.filter((r) => r.positionId === positionId).length;
}
