// Restructure teams & positions to match TKCA's scheduling form. Safe to run more than once.
//   npx tsx scripts/positions-v2.ts   (with DATABASE_URL set)
// - Creates/renames teams and positions (never overwrites names or slot counts you've since edited)
// - Carries old Planning Center positions over: qualifications and UPCOMING assignments move to the
//   new positions (e.g. "Camera" → Camera 1–7, "Lyrics" → Center/Choir Screen). Past history stays.
// - Archives the replaced positions (kept for records), fills draft services' needs from the new template.
import fs from "node:fs";
import { db } from "../src/lib/db";

type Plan = {
  org: string;
  renameTeams: Record<string, string>;
  teams: { name: string; positions: [string, number][] }[];
  replaces: Record<string, string[]>;
};

async function main() {
  const plan: Plan = JSON.parse(fs.readFileSync(process.env.PLAN_FILE || "prisma/seed-data/tkca-positions-v2.json", "utf8"));
  const org = await db.organization.findUniqueOrThrow({ where: { slug: plan.org } });
  const now = new Date();
  const log: string[] = [];

  // 1) Renames
  for (const [from, to] of Object.entries(plan.renameTeams)) {
    const t = await db.team.findFirst({ where: { organizationId: org.id, name: from } });
    const clash = await db.team.findFirst({ where: { organizationId: org.id, name: to } });
    if (t && !clash) { await db.team.update({ where: { id: t.id }, data: { name: to } }); log.push(`Renamed team ${from} → ${to}`); }
  }

  // 2) Teams + positions
  const pos = new Map<string, string>(); // "Team/Position" -> id
  const wanted = new Set<string>();
  const managedTeamIds: string[] = [];
  for (const [ti, t] of plan.teams.entries()) {
    let team = await db.team.findFirst({ where: { organizationId: org.id, name: t.name }, orderBy: { archivedAt: { sort: "asc", nulls: "first" } } });
    if (!team) { team = await db.team.create({ data: { organizationId: org.id, name: t.name, sortOrder: ti } }); log.push(`Created team ${t.name}`); }
    else await db.team.update({ where: { id: team.id }, data: { sortOrder: ti, archivedAt: null } });
    managedTeamIds.push(team.id);
    for (const [pi, [name, slots]] of t.positions.entries()) {
      let p = await db.position.findFirst({ where: { teamId: team.id, name } });
      if (!p) { p = await db.position.create({ data: { organizationId: org.id, teamId: team.id, name, slotsPerService: slots, sortOrder: pi } }); log.push(`  + ${t.name} › ${name} (${slots})`); }
      else await db.position.update({ where: { id: p.id }, data: { sortOrder: pi, archivedAt: null } });
      pos.set(`${t.name}/${name}`, p.id);
      wanted.add(p.id);
    }
  }
  const practice = await db.team.findFirst({ where: { organizationId: org.id, name: "Beta Practice" } });
  // Keep the practice sandbox after the real teams.
  if (practice) await db.team.update({ where: { id: practice.id }, data: { sortOrder: plan.teams.length + 1 } });

  // 3) Retire old positions, carrying qualifications + upcoming assignments + needs over
  const old = await db.position.findMany({
    where: { organizationId: org.id, archivedAt: null, id: { notIn: [...wanted] }, ...(practice ? { teamId: { not: practice.id } } : {}) },
    include: { team: true },
  });
  for (const o of old) {
    const targets = (plan.replaces[o.name] ?? []).map((k) => pos.get(k)).filter((x): x is string => !!x);
    if (!targets.length) { log.push(`  ! ${o.team.name} › ${o.name} has no mapping — left as is`); continue; }
    const quals = await db.qualification.findMany({ where: { positionId: o.id } });
    for (const q of quals) for (const t of targets) await db.qualification.upsert({ where: { personId_positionId: { personId: q.personId, positionId: t } }, update: {}, create: { personId: q.personId, positionId: t } });

    const upcoming = await db.assignment.findMany({ where: { positionId: o.id, status: { not: "DECLINED" }, service: { startsAt: { gt: now } } }, orderBy: { createdAt: "asc" } });
    for (const a of upcoming) {
      const taken = await db.assignment.findMany({ where: { serviceId: a.serviceId, positionId: { in: targets }, status: { not: "DECLINED" } }, select: { positionId: true } });
      const target = targets.find((t) => !taken.some((x) => x.positionId === t)) ?? targets[0];
      await db.assignment.update({ where: { id: a.id }, data: { positionId: target } });
      await db.qualification.upsert({ where: { personId_positionId: { personId: a.personId, positionId: target } }, update: {}, create: { personId: a.personId, positionId: target } });
    }

    const needs = await db.serviceNeed.findMany({ where: { positionId: o.id, service: { startsAt: { gt: now } } } });
    for (const n of needs) {
      const add = new Map<string, number>();
      for (let k = 0; k < n.count; k++) add.set(targets[k % targets.length], (add.get(targets[k % targets.length]) ?? 0) + 1);
      for (const [t, c] of add) {
        const ex = await db.serviceNeed.findUnique({ where: { serviceId_positionId: { serviceId: n.serviceId, positionId: t } } });
        if (ex) await db.serviceNeed.update({ where: { id: ex.id }, data: { count: Math.max(ex.count, c) } });
        else await db.serviceNeed.create({ data: { serviceId: n.serviceId, positionId: t, count: c } });
      }
      await db.serviceNeed.delete({ where: { id: n.id } });
    }
    await db.position.update({ where: { id: o.id }, data: { archivedAt: now } });
    log.push(`  ~ ${o.team.name} › ${o.name} → ${targets.length} new position(s): ${quals.length} qualification(s), ${upcoming.length} upcoming assignment(s) moved; archived`);
  }

  // 4) Draft (unpublished) real services: add any new position missing from their needs, at its default slots.
  const drafts = await db.service.findMany({ where: { organizationId: org.id, publishedAt: null, isPractice: false, startsAt: { gt: now } }, include: { needs: true } });
  const all = await db.position.findMany({ where: { id: { in: [...wanted] } } });
  let added = 0;
  for (const s of drafts) for (const p of all) {
    if (!s.needs.some((n) => n.positionId === p.id)) { await db.serviceNeed.create({ data: { serviceId: s.id, positionId: p.id, count: p.slotsPerService } }); added++; }
  }
  if (added) log.push(`Draft services: added ${added} position need(s) from the new template`);

  // 5) Memberships follow qualifications; leads of the old teams lead the new ones.
  const quals = await db.qualification.findMany({ where: { positionId: { in: [...wanted] } }, include: { position: true } });
  for (const q of quals) await db.teamMembership.upsert({ where: { personId_teamId: { personId: q.personId, teamId: q.position.teamId } }, update: {}, create: { personId: q.personId, teamId: q.position.teamId } });
  const leads = await db.teamMembership.findMany({ where: { isLead: true, team: { organizationId: org.id, id: { notIn: practice ? [practice.id] : [] } } }, select: { personId: true }, distinct: ["personId"] });
  for (const l of leads) for (const teamId of managedTeamIds) await db.teamMembership.upsert({ where: { personId_teamId: { personId: l.personId, teamId } }, update: { isLead: true }, create: { personId: l.personId, teamId, isLead: true } });
  // People left on a team without any of its positions (e.g. imported without positions) come off that team.
  let removed = 0;
  for (const teamId of managedTeamIds) {
    const members = await db.teamMembership.findMany({ where: { teamId, isLead: false }, include: { person: { include: { qualifications: { include: { position: true } } } } } });
    for (const m of members) if (!m.person.qualifications.some((q) => q.position.teamId === teamId && !q.position.archivedAt)) { await db.teamMembership.delete({ where: { id: m.id } }); removed++; }
  }
  if (removed) log.push(`Removed ${removed} team membership(s) with no positions on that team (set positions in Admin → Who serves where)`);

  console.log(log.join("\n") || "Nothing to change — already up to date.");
  const summary = await db.team.findMany({ where: { organizationId: org.id, archivedAt: null }, include: { positions: { where: { archivedAt: null } }, _count: { select: { memberships: true } } }, orderBy: { sortOrder: "asc" } });
  console.log("\nActive teams:");
  for (const t of summary) console.log(`  ${t.name} (${t._count.memberships} members): ${t.positions.map((p) => p.name).join(", ")}`);
}
main().finally(() => db.$disconnect());
