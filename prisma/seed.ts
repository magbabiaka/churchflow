// Seed an organization from a Planning Center snapshot JSON.
// Safe to re-run: matches on pcoId / phone and only ADDS (never overwrites ChurchFlow edits).
//   SEED_FILE=prisma/seed-data/tkca.private.json npm run db:seed
import fs from "node:fs";
import { PrismaClient, Role } from "@prisma/client";
import { addDays, localDate, weekdayOf, zonedToUtc } from "../src/lib/tz";

const db = new PrismaClient();

type Seed = {
  organization: { name: string; slug: string; timezone: string };
  teams: { pcoId: string | null; name: string; active: boolean; positions: [string | null, string][]; members: string[] }[];
  people: { pcoId: string; firstName: string; lastName: string; phone?: string; email?: string; role?: Role; leadOf?: string[] }[];
  services?: { name: string; weekday: number; time: string; weeksAhead: number; needs: Record<string, Record<string, number>> };
};

async function main() {
  const file = process.env.SEED_FILE || "prisma/seed-data/tkca.private.json";
  const data: Seed = JSON.parse(fs.readFileSync(file, "utf8"));

  const org = await db.organization.upsert({
    where: { slug: data.organization.slug },
    update: {},
    create: { name: data.organization.name, slug: data.organization.slug, timezone: data.organization.timezone },
  });

  const teamIds = new Map<string, string>(); // pcoId|name -> id
  const posIds = new Map<string, string>(); // team name + position -> id
  let tOrder = 0;
  for (const t of data.teams) {
    const key = t.pcoId ?? t.name;
    let team = await db.team.findFirst({ where: { organizationId: org.id, OR: [{ pcoId: t.pcoId ?? "__none" }, { name: t.name }] } });
    if (!team) team = await db.team.create({ data: { organizationId: org.id, name: t.name, pcoId: t.pcoId, sortOrder: tOrder, archivedAt: t.active ? null : new Date() } });
    tOrder++;
    teamIds.set(key, team.id);
    let pOrder = 0;
    for (const [pcoId, name] of t.positions) {
      let pos = await db.position.findFirst({ where: { teamId: team.id, OR: [{ pcoId: pcoId ?? "__none" }, { name }] } });
      if (!pos) pos = await db.position.create({ data: { organizationId: org.id, teamId: team.id, name, pcoId, sortOrder: pOrder, archivedAt: t.active ? null : new Date() } });
      pOrder++;
      posIds.set(`${t.name}::${name}`, pos.id);
    }
  }

  const personIds = new Map<string, string>();
  for (const p of data.people) {
    let person = await db.person.findFirst({ where: { organizationId: org.id, OR: [{ pcoId: p.pcoId }, ...(p.phone ? [{ phone: p.phone }] : [])] } });
    if (!person) {
      person = await db.person.create({
        data: { organizationId: org.id, pcoId: p.pcoId, firstName: p.firstName, lastName: p.lastName, phone: p.phone ?? null, email: p.email ?? null, role: p.role ?? "VOLUNTEER" },
      });
    }
    personIds.set(p.pcoId, person.id);
  }

  // Team membership → qualifications for every position on that team.
  for (const t of data.teams) {
    const teamId = teamIds.get(t.pcoId ?? t.name)!;
    for (const m of t.members) {
      const personId = personIds.get(m);
      if (!personId) continue;
      await db.teamMembership.upsert({ where: { personId_teamId: { personId, teamId } }, update: {}, create: { personId, teamId } });
      for (const [, name] of t.positions) {
        const positionId = posIds.get(`${t.name}::${name}`)!;
        await db.qualification.upsert({ where: { personId_positionId: { personId, positionId } }, update: {}, create: { personId, positionId } });
      }
    }
  }
  for (const p of data.people) {
    for (const lead of p.leadOf ?? []) {
      const teamId = teamIds.get(lead);
      const personId = personIds.get(p.pcoId);
      if (!teamId || !personId) continue;
      await db.teamMembership.upsert({ where: { personId_teamId: { personId, teamId } }, update: { isLead: true }, create: { personId, teamId, isLead: true } });
    }
  }

  // Upcoming services (unpublished, no one assigned — nobody gets texted by seeding).
  if (data.services) {
    const s = data.services;
    let d = localDate(new Date(), org.timezone);
    while (weekdayOf(d) !== s.weekday) d = addDays(d, 1);
    for (let i = 0; i < s.weeksAhead; i++, d = addDays(d, 7)) {
      const startsAt = zonedToUtc(d, s.time, org.timezone);
      if (startsAt < new Date()) continue;
      const exists = await db.service.findFirst({ where: { organizationId: org.id, startsAt } });
      if (exists) continue;
      const svc = await db.service.create({ data: { organizationId: org.id, name: s.name, startsAt } });
      for (const [team, needs] of Object.entries(s.needs)) {
        for (const [pos, count] of Object.entries(needs)) {
          const positionId = posIds.get(`${team}::${pos}`);
          if (positionId) await db.serviceNeed.create({ data: { serviceId: svc.id, positionId, count } });
        }
      }
    }
  }

  const counts = {
    people: await db.person.count({ where: { organizationId: org.id } }),
    teams: await db.team.count({ where: { organizationId: org.id, archivedAt: null } }),
    archivedTeams: await db.team.count({ where: { organizationId: org.id, archivedAt: { not: null } } }),
    positions: await db.position.count({ where: { organizationId: org.id, archivedAt: null } }),
    services: await db.service.count({ where: { organizationId: org.id } }),
  };
  console.log(`Seeded ${org.name}:`, counts);
}

main().finally(() => db.$disconnect());
