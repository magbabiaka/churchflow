// Set up TKCA's recurring services. Safe to run more than once (matches by name, only adds).
//   npx tsx scripts/series-v1.ts   (with DATABASE_URL set)
import { db } from "../src/lib/db";
import { generateSeries, ruleText } from "../src/lib/series";

const ORG = process.env.ORG_SLUG || "tkca";

async function main() {
  const org = await db.organization.findUniqueOrThrow({ where: { slug: ORG } });
  const positions = await db.position.findMany({ where: { organizationId: org.id, archivedAt: null, team: { archivedAt: null, NOT: { name: "Beta Practice" } } } });
  const byName = (n: string) => positions.find((p) => p.name === n);
  const fullCrew = positions.map((p) => ({ positionId: p.id, count: p.slotsPerService }));
  const choir = ["Audio", "Sound"].map(byName).filter((p): p is NonNullable<typeof p> => !!p).map((p) => ({ positionId: p.id, count: 1 }));

  const plan = [
    { name: "Sunday Service", weekday: 0, nthWeek: null, startTime: "11:00", endTime: null, needs: fullCrew },
    { name: "Mid-Week Service", weekday: 3, nthWeek: null, startTime: "19:00", endTime: null, needs: fullCrew },
    { name: "Choir Practice", weekday: 6, nthWeek: 1, startTime: "09:00", endTime: "11:00", needs: choir },
  ];

  for (const p of plan) {
    let s = await db.serviceSeries.findFirst({ where: { organizationId: org.id, name: p.name } });
    if (!s) {
      s = await db.serviceSeries.create({ data: { organizationId: org.id, name: p.name, weekday: p.weekday, nthWeek: p.nthWeek, startTime: p.startTime, endTime: p.endTime, weeksAhead: 8 } });
      for (const n of p.needs) await db.seriesNeed.create({ data: { seriesId: s.id, ...n } });
      console.log(`Created ${p.name}: ${ruleText(s)} (${p.needs.length} positions)`);
    } else console.log(`${p.name} already exists — left as is`);
  }
  const n = await generateSeries(org);
  console.log(`Generated ${n} new draft date(s) for the next 8 weeks. Existing Sunday services were linked, not duplicated.`);
}
main().finally(() => db.$disconnect());
