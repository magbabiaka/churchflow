// Beta testing: test rounds, the tester checklist (criteria), practice sandbox and the practice bot.
// Testers join from one shareable link, land in a "Beta Practice" team with practice services,
// and can run every flow without touching real TKCA rosters.

import { db } from "./db";
import { addDays, localDate, zonedToUtc, weekdayOf } from "./tz";
import { createAssignment, publishService, requestCover } from "./engine";
import { randomToken } from "./util";
import type { Organization } from "@prisma/client";

export type TestTask = { key: string; title: string; goal: string; steps: string[]; expect: string; optional?: boolean };

/** The testing criteria. Order = suggested order. */
export const TASKS: TestTask[] = [
  { key: "signup", title: "Join and set up your account", goal: "First-time setup should take under 2 minutes with no help.",
    steps: ["Open the tester link you were sent", "Enter your name and mobile number", "Create a password", "Check your info and skip or add time off"],
    expect: "You land on “My Schedule” and see a practice assignment." },
  { key: "accept_app", title: "Confirm an assignment in the app", goal: "Confirming should be one tap.",
    steps: ["Go to Schedule", "Find a practice assignment that says “Awaiting reply”", "Tap Accept"],
    expect: "It changes to “Confirmed” and a green message appears." },
  { key: "reply_text", title: "Confirm or decline by text", goal: "Replying YES/NO to a text should just work.",
    steps: ["Open Testing → My texts", "Read the latest text the app sent you", "If texting is live, reply YES (or NO) from your phone's Messages app. If not, type it in the reply box at the top of My texts"],
    expect: "You get an answer back (a text, or a green message at the top of My texts) and your Schedule updates to match." },
  { key: "decline_backup", title: "Say you can't make it and pick a backup", goal: "Declining should make it obvious you must find a backup, and finding one should be easy.",
    steps: ["On Schedule, tap “I can't make it” (or “Request a swap”) on a practice date", "Read the deadline", "Ask “Sam (Practice Bot)” or a teammate to cover"],
    expect: "You stay on the schedule until someone accepts. When they do, you're off that date and you get a confirmation." },
  { key: "answer_cover", title: "Answer a cover request", goal: "Saying yes or no to someone else's request should be clear.",
    steps: ["On Schedule, look at “Asked of you” (the Practice Bot sends you one when you join)", "Tap Yes or No"],
    expect: "Yes puts you on that date; No lets the other person know." },
  { key: "trade", title: "Propose a trade with a teammate", goal: "Trading dates should only offer trades that actually work.",
    steps: ["Go to Team", "Tap a teammate in Beta Practice", "Under “Propose a trade”, pick one (if none show, note why you think that is)"],
    expect: "They get a request; if they say yes, both schedules swap automatically.", optional: true },
  { key: "time_off", title: "Add time off", goal: "Blocking dates should be quick, and the app should warn you if you're scheduled.",
    steps: ["Go to Time Off", "Add a single date, then try a repeating one (e.g. every 1st Saturday)", "Try a date you're scheduled on"],
    expect: "Dates save; on a scheduled date you're warned and a cover request starts." },
  { key: "service_day", title: "See who's serving and who's available", goal: "You should be able to tell at a glance who's on, who's pending, and who could fill a gap.",
    steps: ["Go to Services", "Open a Practice Service", "Look at each position"],
    expect: "Confirmed, pending, open slots and available people are clear." },
  { key: "lineup", title: "Read the lineup text", goal: "The lineup text should be easy to read and changes should stand out.",
    steps: ["Open Testing → My texts", "Tap “Send me a sample lineup”", "Read it, then open the link at the end"],
    expect: "Only the final roster is listed; anything that changed is marked with *." },
  { key: "profile", title: "Update your profile", goal: "Fixing your own info should be self-service.",
    steps: ["Go to Profile", "Add or change your email", "Optionally request a new position"],
    expect: "Changes save; a position request goes to the team lead." },
  { key: "home_screen", title: "Add it to your phone's home screen", goal: "It should feel like an app.",
    steps: ["iPhone: Share → Add to Home Screen. Android: ⋮ menu → Add to Home screen / Install app", "Open it from the icon"],
    expect: "It opens full-screen with the TKCA icon.", optional: true },
];

export const SURVEY = {
  scale: [
    { key: "ease", q: "Overall, how easy was the app to use?", low: "Very hard", high: "Very easy" },
    { key: "clarity", q: "How clear was it what you needed to do next?", low: "Very unclear", high: "Very clear" },
    { key: "texts", q: "How useful were the text messages?", low: "Not useful", high: "Very useful" },
    { key: "noise", q: "Were there too many texts?", low: "Way too many", high: "Just right" },
    { key: "speed", q: "How fast did pages load on your phone?", low: "Very slow", high: "Very fast" },
  ],
  nps: "How likely are you to recommend this to another church team? (0–10)",
  choice: { key: "vs_pco", q: "Compared to Planning Center, would you rather use…", options: ["ChurchFlow", "Planning Center", "No preference", "I haven't used Planning Center"] },
  text: [
    { key: "confusing", q: "What confused you or slowed you down?" },
    { key: "missing", q: "What's missing that you'd need before using this for real?" },
    { key: "favorite", q: "What did you like most?" },
    { key: "other", q: "Anything else?" },
  ],
};

export function deviceLabel(ua: string | null) {
  if (!ua) return null;
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : "Other";
  const br = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox/.test(ua) ? "Firefox" : "Browser";
  const mobile = /Mobile|Android|iPhone/.test(ua) ? "phone" : "desktop";
  return `${os} · ${br} · ${mobile}`;
}

export async function activeRound(orgId: string) {
  return db.testRound.findFirst({ where: { organizationId: orgId, active: true }, orderBy: { createdAt: "desc" } });
}

export function roundOpen(r: { active: boolean; startsAt: Date; endsAt: Date }, now = new Date()) {
  return r.active && now >= r.startsAt && now <= r.endsAt;
}

const PRACTICE_POSITIONS: [string, number][] = [["Audio", 1], ["Camera", 2], ["ProPresenter", 1]];

/** Create a round with its practice team, practice bot and 3 Saturday practice services. */
export async function createRound(org: Organization, input: { name: string; startDate: string; endDate: string; leadId: string }) {
  const tz = org.timezone;
  let team = await db.team.findFirst({ where: { organizationId: org.id, name: "Beta Practice" } });
  if (!team) {
    const max = await db.team.aggregate({ where: { organizationId: org.id }, _max: { sortOrder: true } });
    team = await db.team.create({ data: { organizationId: org.id, name: "Beta Practice", sortOrder: (max._max.sortOrder ?? 0) + 1 } });
  } else if (team.archivedAt) {
    await db.team.update({ where: { id: team.id }, data: { archivedAt: null } });
  }
  const positions = [];
  for (const [i, [name]] of PRACTICE_POSITIONS.entries()) {
    const p = (await db.position.findFirst({ where: { teamId: team.id, name } }))
      ?? (await db.position.create({ data: { organizationId: org.id, teamId: team.id, name, sortOrder: i } }));
    positions.push(p);
  }
  await db.teamMembership.upsert({ where: { personId_teamId: { personId: input.leadId, teamId: team.id } }, update: { isLead: true }, create: { personId: input.leadId, teamId: team.id, isLead: true } });

  let bot = await db.person.findFirst({ where: { organizationId: org.id, isTestBot: true } });
  if (!bot) bot = await db.person.create({ data: { organizationId: org.id, firstName: "Sam", lastName: "(Practice Bot)", isTestBot: true, smsConsentSource: null } });
  await db.teamMembership.upsert({ where: { personId_teamId: { personId: bot.id, teamId: team.id } }, update: {}, create: { personId: bot.id, teamId: team.id } });
  for (const p of positions) await db.qualification.upsert({ where: { personId_positionId: { personId: bot.id, positionId: p.id } }, update: {}, create: { personId: bot.id, positionId: p.id } });

  // Practice services: Saturdays 10 AM inside the round window (at least 3).
  let d = input.startDate;
  while (weekdayOf(d) !== 6) d = addDays(d, 1);
  for (let i = 0; i < 3; i++, d = addDays(d, 7)) {
    const startsAt = zonedToUtc(d, "10:00", tz);
    if (await db.service.findFirst({ where: { organizationId: org.id, isPractice: true, startsAt } })) continue;
    const s = await db.service.create({ data: { organizationId: org.id, name: "Practice Service", startsAt, isPractice: true, notes: "Beta testing only — not a real service." } });
    for (const [j, [, count]] of PRACTICE_POSITIONS.entries()) await db.serviceNeed.create({ data: { serviceId: s.id, positionId: positions[j].id, count } });
    await publishService(s.id, input.leadId);
  }

  return db.testRound.create({
    data: {
      organizationId: org.id, name: input.name, joinCode: randomToken(6).replace(/[-_]/g, "x").slice(0, 8),
      startsAt: zonedToUtc(input.startDate, "00:00", tz), endsAt: zonedToUtc(input.endDate, "23:59", tz), practiceTeamId: team.id,
    },
  });
}

/** After a tester joins: put them on the practice team, give them an assignment, and have the bot ask them to cover. */
export async function setUpTester(roundId: string, personId: string) {
  const round = await db.testRound.findUniqueOrThrow({ where: { id: roundId } });
  if (!round.practiceTeamId) return;
  const teamId = round.practiceTeamId;
  const positions = await db.position.findMany({ where: { teamId, archivedAt: null }, orderBy: { sortOrder: "asc" } });
  await db.teamMembership.upsert({ where: { personId_teamId: { personId, teamId } }, update: {}, create: { personId, teamId } });
  const qualify = (positionId: string) => db.qualification.upsert({ where: { personId_positionId: { personId, positionId } }, update: {}, create: { personId, positionId } });
  // Keep the practice slot count honest: never show more people than the slot allows (testers read that as "backup").
  const fitNeed = async (serviceId: string, positionId: string) => {
    const assigned = await db.assignment.count({ where: { serviceId, positionId, status: { not: "DECLINED" } } });
    const need = await db.serviceNeed.findUnique({ where: { serviceId_positionId: { serviceId, positionId } } });
    if (!need) await db.serviceNeed.create({ data: { serviceId, positionId, count: assigned } });
    else if (need.count < assigned) await db.serviceNeed.update({ where: { id: need.id }, data: { count: assigned } });
  };

  const services = await db.service.findMany({ where: { organizationId: round.organizationId, isPractice: true, startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" }, include: { needs: true, assignments: { where: { status: { not: "DECLINED" } } } } });
  if (services.length === 0) return;
  const testerCount = await db.person.count({ where: { organizationId: round.organizationId, isTester: true } });

  // 1) Two practice assignments for the tester (one to accept, one to decline/trade).
  let given = 0;
  for (const s of services) {
    if (given >= 2) break;
    const pos = positions[(testerCount + given) % positions.length];
    try {
      await qualify(pos.id);
      await createAssignment({ orgId: round.organizationId, serviceId: s.id, positionId: pos.id, personId, force: true });
      await fitNeed(s.id, pos.id);
      given++;
    } catch { /* skip */ }
  }

  // 2) The bot takes a slot on a practice date the tester is free and asks them to cover it.
  const bot = await db.person.findFirst({ where: { organizationId: round.organizationId, isTestBot: true } });
  if (!bot) return;
  const mine = await db.assignment.findMany({ where: { personId, status: { not: "DECLINED" } }, select: { serviceId: true } });
  const free = services.find((s) => !mine.some((m) => m.serviceId === s.id)) ?? services[services.length - 1];
  const pos = positions[testerCount % positions.length];
  await qualify(pos.id); // needed to be eligible to cover. Other practice positions stay open to request from Profile.
  const botA = await createAssignment({ orgId: round.organizationId, serviceId: free.id, positionId: pos.id, personId: bot.id, force: true });
  await fitNeed(free.id, pos.id);
  await db.assignment.update({ where: { id: botA.id }, data: { status: "ACCEPTED" } });
  try { await requestCover({ assignmentId: botA.id, requesterId: bot.id, targetPersonId: personId }); } catch { /* tester not eligible — fine */ }
}

/** Send one tester a sample lineup for the next practice service (no snapshot, nobody else gets it). */
export async function sendSampleLineup(personId: string) {
  const { buildRoster, diffRosters, formatFull, lineupLink } = await import("./lineup");
  const { sendSms } = await import("./messaging");
  const { fmtService } = await import("./tz");
  const person = await db.person.findUniqueOrThrow({ where: { id: personId }, include: { organization: true } });
  if (!person.phone) throw new Error("Add a mobile number in Profile first.");
  const recent = await db.message.findFirst({ where: { personId, kind: "lineup-sample", createdAt: { gt: new Date(Date.now() - 10 * 60_000) } } });
  if (recent) throw new Error("A sample lineup was sent in the last 10 minutes. Check below.");
  const org = person.organization;
  const svc = await db.service.findFirst({
    where: { organizationId: org.id, isPractice: true, startsAt: { gt: new Date() }, assignments: { some: { personId, status: { not: "DECLINED" } } } },
    orderBy: { startsAt: "asc" },
  }) ?? await db.service.findFirst({ where: { organizationId: org.id, isPractice: true, startsAt: { gt: new Date() } }, orderBy: { startsAt: "asc" } });
  if (!svc) throw new Error("No upcoming practice service to build a lineup from.");
  const roster = await buildRoster(svc.id);
  const last = await db.lineupSnapshot.findFirst({ where: { serviceId: svc.id }, orderBy: { sentAt: "desc" } });
  const changes = last ? diffRosters(last.roster as unknown as Parameters<typeof diffRosters>[1], roster) : [];
  const { text } = formatFull(org, fmtService(svc.startsAt, org.timezone), roster, changes, lineupLink(svc.id));
  await sendSms({ org, person, to: person.phone, body: text, kind: "lineup-sample", urgent: true });
}
