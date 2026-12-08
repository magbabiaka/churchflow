// Recurring services ("Sunday Service every Sunday 11 AM", "Choir Practice first Saturday 9–11 AM").
// The generator keeps `weeksAhead` weeks of DRAFT services in place — nothing is texted until
// an admin publishes. Deleting a generated date records a skip so it isn't recreated.

import { db } from "./db";
import { addDays, fmtClock, localDate, weekdayOf, zonedToUtc } from "./tz";
import type { Organization, ServiceSeries } from "@prisma/client";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NTH = ["", "first", "second", "third", "fourth", "fifth"];

export function ruleText(s: Pick<ServiceSeries, "weekday" | "nthWeek" | "startTime" | "endTime">) {
  const t = (hm: string) => { const [h, m] = hm.split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`; };
  const when = s.nthWeek ? `${NTH[s.nthWeek][0].toUpperCase() + NTH[s.nthWeek].slice(1)} ${DAYS[s.weekday]} of every month` : `Every ${DAYS[s.weekday]}`;
  return `${when} · ${t(s.startTime)}${s.endTime ? `–${t(s.endTime)}` : ""}`;
}

export function fmtRange(start: Date, end: Date | null | undefined, tz: string) {
  return end ? `${fmtClock(start, tz)}–${fmtClock(end, tz)}` : fmtClock(start, tz);
}

function matches(s: Pick<ServiceSeries, "weekday" | "nthWeek">, dateStr: string) {
  if (weekdayOf(dateStr) !== s.weekday) return false;
  if (!s.nthWeek) return true;
  return Math.ceil(Number(dateStr.slice(8, 10)) / 7) === s.nthWeek;
}

/** Create any missing draft services for every active series. Returns how many were created. */
export async function generateSeries(org: Organization, now = new Date(), onlySeriesId?: string) {
  const series = await db.serviceSeries.findMany({
    where: { organizationId: org.id, active: true, ...(onlySeriesId ? { id: onlySeriesId } : {}) },
    include: { needs: true, skips: true },
  });
  let created = 0;
  const today = localDate(now, org.timezone);
  for (const s of series) {
    for (let i = 0; i <= s.weeksAhead * 7; i++) {
      const d = addDays(today, i);
      if (!matches(s, d) || s.skips.some((k) => k.date === d)) continue;
      const startsAt = zonedToUtc(d, s.startTime, org.timezone);
      if (startsAt <= now) continue;
      const exists = await db.service.findFirst({
        where: { organizationId: org.id, OR: [{ seriesId: s.id, startsAt }, { seriesId: null, name: s.name, startsAt }] },
      });
      if (exists) {
        if (!exists.seriesId) await db.service.update({ where: { id: exists.id }, data: { seriesId: s.id, endsAt: s.endTime ? zonedToUtc(d, s.endTime, org.timezone) : null } });
        continue;
      }
      const svc = await db.service.create({
        data: {
          organizationId: org.id, name: s.name, seriesId: s.id, kind: "SERVICE", startsAt,
          endsAt: s.endTime ? zonedToUtc(d, s.endTime, org.timezone) : null, notes: s.description, location: s.location,
        },
      });
      for (const n of s.needs) await db.serviceNeed.create({ data: { serviceId: svc.id, positionId: n.positionId, count: n.count } });
      created++;
    }
  }
  return created;
}

export async function seriesTick(now = new Date()) {
  let n = 0;
  for (const org of await db.organization.findMany()) n += await generateSeries(org, now);
  return n;
}

/** Push a series' current needs/times/description to its future DRAFT services (published ones are left alone). */
export async function applySeriesToDrafts(org: Organization, seriesId: string) {
  const s = await db.serviceSeries.findUniqueOrThrow({ where: { id: seriesId }, include: { needs: true } });
  const drafts = await db.service.findMany({ where: { seriesId, publishedAt: null, startsAt: { gt: new Date() } } });
  for (const svc of drafts) {
    const d = localDate(svc.startsAt, org.timezone);
    if (!matches(s, d) || !s.active) {
      const hasPeople = await db.assignment.count({ where: { serviceId: svc.id, status: { not: "DECLINED" } } });
      if (!hasPeople) await db.service.delete({ where: { id: svc.id } });
      continue;
    }
    await db.service.update({
      where: { id: svc.id },
      data: { name: s.name, startsAt: zonedToUtc(d, s.startTime, org.timezone), endsAt: s.endTime ? zonedToUtc(d, s.endTime, org.timezone) : null, notes: s.description, location: s.location },
    });
    await db.serviceNeed.deleteMany({ where: { serviceId: svc.id, positionId: { notIn: s.needs.map((n) => n.positionId) } } });
    for (const n of s.needs) await db.serviceNeed.upsert({ where: { serviceId_positionId: { serviceId: svc.id, positionId: n.positionId } }, update: { count: n.count }, create: { serviceId: svc.id, positionId: n.positionId, count: n.count } });
  }
  return drafts.length;
}
