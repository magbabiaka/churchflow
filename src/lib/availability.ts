// Monthly availability: on the "open" day we ask everyone for NEXT month's availability,
// remind non-responders 2 days before the due day, and when a service in that month is
// published, anyone on it who never responded gets a courteous "please arrange cover" notice.

import { db } from "./db";
import { notify } from "./messaging";
import { appUrl } from "./util";
import { localDate } from "./tz";
import type { Organization, Person } from "@prisma/client";

export function monthKey(date: Date, tz: string) {
  return localDate(date, tz).slice(0, 7);
}
export function nextMonthKey(key: string) {
  const [y, m] = key.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}
export function monthName(key: string) {
  const [y, m] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 15)));
}
/** Due date (local day `dueDay` of the month BEFORE `key`), for display. */
export function dueLabel(org: Organization, key: string) {
  const [y, m] = key.split("-").map(Number);
  const prevY = m === 1 ? y - 1 : y, prevM = m === 1 ? 12 : m - 1;
  const d = new Date(Date.UTC(prevY, prevM - 1, Math.min(org.availabilityDueDay, 28)));
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(d);
}

/** People who serve on a real (non-practice) team. */
export async function servingPeople(orgId: string) {
  return db.person.findMany({
    where: { organizationId: orgId, active: true, isTestBot: false, memberships: { some: { team: { archivedAt: null, NOT: { name: "Beta Practice" } } } } },
    orderBy: { firstName: "asc" },
  });
}

async function submittedIds(personIds: string[], month: string) {
  const rows = await db.availabilitySubmission.findMany({ where: { personId: { in: personIds }, month, submitted: true } });
  return new Set(rows.map((r) => r.personId));
}

function link(month: string) {
  return appUrl(`/time-off?month=${month}`);
}

export async function sendAvailabilityRequest(org: Organization, month: string) {
  const people = await servingPeople(org.id);
  const done = await submittedIds(people.map((p) => p.id), month);
  const name = monthName(month);
  let n = 0;
  for (const p of people) {
    if (done.has(p.id)) continue;
    const sms = `${org.smsPrefix}: Hi ${p.firstName}, it's time to share your availability for ${name}. Please add any dates you can't serve, or confirm you're available, by ${dueLabel(org, month)}: ${link(month)} Thank you for serving!`;
    await notify({ org, person: p, kind: "availability", sms, emailSubject: `Your ${name} serving availability` });
    n++;
  }
  await db.availabilityCampaign.upsert({
    where: { organizationId_month: { organizationId: org.id, month } },
    update: { requestSentAt: new Date() },
    create: { organizationId: org.id, month, requestSentAt: new Date() },
  });
  return n;
}

export async function sendAvailabilityReminder(org: Organization, month: string) {
  const people = await servingPeople(org.id);
  const done = await submittedIds(people.map((p) => p.id), month);
  const name = monthName(month);
  let n = 0;
  for (const p of people) {
    if (done.has(p.id)) continue;
    const sms = `${org.smsPrefix}: Friendly reminder, ${p.firstName}: please share your ${name} availability by ${dueLabel(org, month)}. It helps us build a schedule that works for everyone: ${link(month)}`;
    await notify({ org, person: p, kind: "availability", sms, emailSubject: `Reminder: ${name} availability` });
    n++;
  }
  await db.availabilityCampaign.update({ where: { organizationId_month: { organizationId: org.id, month } }, data: { reminderSentAt: new Date() } });
  return n;
}

export async function submitAvailability(personId: string, month: string, note: string | null) {
  return db.availabilitySubmission.upsert({
    where: { personId_month: { personId, month } },
    update: { submitted: true, submittedAt: new Date(), note },
    create: { personId, month, note },
  });
}

/** The professional notice for people scheduled in a month they never gave availability for. */
export function missedNoticeText(org: Organization, p: Pick<Person, "firstName">, month: string) {
  const name = monthName(month);
  return {
    sms: `${org.smsPrefix}: Grace and peace, ${p.firstName}. The ${name} serving schedule has been published, and we did not receive your availability for this month. Please review your dates in ChurchFlow. If you are unable to serve on any of them, kindly arrange for a teammate to cover your position as soon as possible so our ministry remains fully staffed: ${appUrl("/")} Thank you for your faithful service.`,
    subject: `${name} serving schedule — please review your dates`,
    email: `Grace and peace, ${p.firstName}.\n\nThe ${name} serving schedule for ${org.name} has been published, and we did not receive your availability for this month.\n\nPlease take a moment to review the dates you've been scheduled for in ChurchFlow. If you are unable to serve on any of them, kindly arrange for a teammate to cover your position as soon as possible — you can ask someone to cover or propose a trade right from the app — so our ministry remains fully staffed and ready to serve the congregation.\n\nReview your schedule: ${appUrl("/")}\n\nThank you for your faithful service. We're grateful to serve alongside you.`,
  };
}

/** After a service is published: notify people on it who never submitted availability for that month (once per month). */
export async function noticeMissingAvailability(serviceId: string) {
  const s = await db.service.findUnique({ where: { id: serviceId }, include: { organization: true, assignments: { where: { status: { not: "DECLINED" } }, include: { person: true } } } });
  if (!s || s.isPractice) return 0;
  const org = s.organization;
  const month = monthKey(s.startsAt, org.timezone);
  const campaign = await db.availabilityCampaign.findUnique({ where: { organizationId_month: { organizationId: org.id, month } } });
  if (!campaign?.requestSentAt) return 0; // we never asked, so nobody "missed" it
  let n = 0;
  for (const a of s.assignments) {
    const p = a.person;
    if (p.isTestBot) continue;
    const row = await db.availabilitySubmission.findUnique({ where: { personId_month: { personId: p.id, month } } });
    if (row) continue; // submitted, or already noticed this month
    await db.availabilitySubmission.create({ data: { personId: p.id, month, submitted: false, missedNoticeAt: new Date() } });
    const t = missedNoticeText(org, p, month);
    await notify({ org, person: p, kind: "availability", sms: t.sms, emailSubject: t.subject, emailBody: t.email });
    n++;
  }
  return n;
}

/** Scheduler: send the monthly request on the open day and the reminder 2 days before the due day. */
export async function availabilityTick(now = new Date()) {
  const orgs = await db.organization.findMany();
  const out: string[] = [];
  for (const org of orgs) {
    const day = Number(localDate(now, org.timezone).slice(8, 10));
    const month = nextMonthKey(monthKey(now, org.timezone));
    const c = await db.availabilityCampaign.findUnique({ where: { organizationId_month: { organizationId: org.id, month } } });
    if (day >= org.availabilityOpenDay && !c?.requestSentAt) {
      const n = await sendAvailabilityRequest(org, month); out.push(`${org.slug}:${month}:request:${n}`);
    } else if (c?.requestSentAt && !c.reminderSentAt && day >= org.availabilityDueDay - 2 && day <= org.availabilityDueDay) {
      const n = await sendAvailabilityReminder(org, month); out.push(`${org.slug}:${month}:reminder:${n}`);
    }
  }
  return out;
}

