// End-to-end test of the scheduling engine against a throwaway "test" organization.
//   npm run test:flow
// Covers: publish → YES/NO by SMS → backup on decline → swap → lineup with change markers →
// morning changes-only update → late decline → escalation → trade → time off → ambiguous replies →
// broadcast audience → quiet hours → Twilio signature.
import crypto from "node:crypto";
import { db } from "../src/lib/db";
import {
  createAssignment, publishService, requestCover, proposeTrade, respondSwap, processDeadlines,
  availableFor, checkEligible, declineDeadline, acceptAssignment,
} from "../src/lib/engine";
import { handleInbound, parseReply } from "../src/lib/inbound";
import { buildRoster, diffRosters, sendEvening, sendMorning, lineupTick } from "../src/lib/lineup";
import { resolveAudience } from "../src/lib/broadcast";
import { availabilityTick, submitAvailability, nextMonthKey, monthKey } from "../src/lib/availability";
import { generateSeries } from "../src/lib/series";
import { rotationInsights } from "../src/lib/insights";
import { createRound, setUpTester, sendSampleLineup } from "../src/lib/testing";
import { personalReminders, noticeBars, barsFor } from "../src/lib/notices";
import { savePhoto, removePhoto } from "../src/lib/photos";
import { helpTopics } from "../src/lib/help";
import { sendInvite, consumeInvite } from "../src/lib/invites";
import { findDuplicates, mergePeople } from "../src/lib/merge";
import { finishBeta, betaSummary } from "../src/lib/beta-cleanup";
import { getOrCreateConversation, postMessage, pairKey } from "../src/lib/chat";
import { hashPassword } from "../src/lib/auth";
import { inQuietHours, validTwilioSignature } from "../src/lib/messaging";
import { addDays, localDate, zonedToUtc } from "../src/lib/tz";

let pass = 0, fail = 0;
function ok(cond: unknown, label: string) {
  if (cond) { pass++; console.log("  ✓", label); } else { fail++; console.log("  ✗", label); }
}
const H = 3600 * 1000;

async function reset() {
  const org = await db.organization.findUnique({ where: { slug: "test" } });
  if (!org) return;
  const where = { organizationId: org.id };
  await db.auditLog.deleteMany({ where });
  await db.testRound.deleteMany({ where });
  await db.notice.deleteMany({ where });
  await db.invite.deleteMany({ where: { person: { organizationId: { in: (await db.organization.findMany({ where: { slug: "test" } })).map((o) => o.id) } } } });
  await db.conversation.deleteMany({ where });
  await db.availabilityCampaign.deleteMany({ where });
  await db.message.deleteMany({ where });
  await db.broadcast.deleteMany({ where });
  await db.swapRequest.deleteMany({ where });
  await db.assignment.deleteMany({ where });
  await db.service.deleteMany({ where });
  await db.serviceSeries.deleteMany({ where });
  await db.insightDismissal.deleteMany({ where: { personId: { in: (await db.person.findMany({ where, select: { id: true } })).map((p) => p.id) } } });
  await db.position.deleteMany({ where });
  await db.team.deleteMany({ where });
  await db.person.deleteMany({ where });
  await db.organization.delete({ where: { id: org.id } });
}

async function lastTo(personId: string, kind?: string) {
  return db.message.findFirst({ where: { personId, direction: "OUT", ...(kind ? { kind } : {}) }, orderBy: { createdAt: "desc" } });
}

async function main() {
  await reset();
  const tz = "America/New_York";
  const org = await db.organization.create({ data: { name: "Test Church", slug: "test", timezone: tz, smsPrefix: "TEST Tech", quietStartHour: 3, quietEndHour: 4 } });
  const team = await db.team.create({ data: { organizationId: org.id, name: "Tech" } });
  const audio = await db.position.create({ data: { organizationId: org.id, teamId: team.id, name: "Audio", sortOrder: 0 } });
  const camera = await db.position.create({ data: { organizationId: org.id, teamId: team.id, name: "Camera", sortOrder: 1, slotsPerService: 2 } });
  const mk = (firstName: string, phone: string, role: "ORG_ADMIN" | "VOLUNTEER" = "VOLUNTEER") =>
    db.person.create({ data: { organizationId: org.id, firstName, lastName: "Test", phone, role } });
  const lead = await mk("Lena", "+15550000001", "ORG_ADMIN");
  const ada = await mk("Ada", "+15550000002");
  const femi = await mk("Femi", "+15550000003");
  const tunde = await mk("Tunde", "+15550000004");
  const joy = await mk("Joy", "+15550000005");
  const kemi = await mk("Kemi", "+15550000006");
  await db.teamMembership.create({ data: { personId: lead.id, teamId: team.id, isLead: true } });
  for (const p of [ada, femi, tunde, joy, kemi]) {
    await db.teamMembership.create({ data: { personId: p.id, teamId: team.id } });
    await db.qualification.create({ data: { personId: p.id, positionId: camera.id } });
  }
  for (const p of [ada, femi, kemi]) await db.qualification.create({ data: { personId: p.id, positionId: audio.id } });

  const day = (n: number) => addDays(localDate(new Date(), tz), n);
  const svc = async (n: number, time = "11:00") => {
    const s = await db.service.create({ data: { organizationId: org.id, name: "Sunday Service", startsAt: zonedToUtc(day(n), time, tz) } });
    await db.serviceNeed.create({ data: { serviceId: s.id, positionId: audio.id, count: 1 } });
    await db.serviceNeed.create({ data: { serviceId: s.id, positionId: camera.id, count: 2 } });
    return s;
  };

  console.log("\n1. Publish + YES/NO by text");
  const s1 = await svc(4);
  await createAssignment({ orgId: org.id, serviceId: s1.id, positionId: audio.id, personId: ada.id });
  await createAssignment({ orgId: org.id, serviceId: s1.id, positionId: camera.id, personId: femi.id });
  await createAssignment({ orgId: org.id, serviceId: s1.id, positionId: camera.id, personId: tunde.id });
  ok((await db.message.count({ where: { organizationId: org.id } })) === 0, "nothing sent before publishing");
  await publishService(s1.id);
  const req = await lastTo(ada.id, "assignment");
  ok(req?.body.includes("Reply YES to confirm") && req.body.startsWith("TEST Tech:"), "assignment request texted with prefix + YES/NO");
  await handleInbound("+15550000002", "Yes");
  await handleInbound("(555) 000-0003", "y");
  const a1 = await db.assignment.findFirstOrThrow({ where: { serviceId: s1.id, personId: ada.id } });
  ok(a1.status === "ACCEPTED", "Ada's YES confirmed her");
  ok((await db.assignment.findFirstOrThrow({ where: { serviceId: s1.id, personId: femi.id } })).status === "ACCEPTED", "Femi's 'y' (different phone format) confirmed him");
  await handleInbound("+15550000004", "No sorry");
  const t1 = await db.assignment.findFirstOrThrow({ where: { serviceId: s1.id, personId: tunde.id } });
  ok(!!t1.declineRequestedAt && t1.status !== "DECLINED", "Tunde's NO: still on roster, decline pending");
  ok(Math.abs(t1.declineDeadline!.getTime() - (t1.declineRequestedAt!.getTime() + 24 * H)) < 5000, "backup deadline = 24h");
  ok((await lastTo(tunde.id, "reply"))?.body.includes("Pick a backup"), "Tunde got the pick-a-backup link");

  console.log("\n2. Backup on decline (cover) — no team-wide noise");
  const avail = await availableFor(camera.id, s1, org, [femi.id, tunde.id]);
  ok(avail.map((p) => p.firstName).sort().join(",") === "Ada,Joy,Kemi".replace("Ada,", ""), "available excludes people already serving (Ada on Audio)");
  const cover = await requestCover({ assignmentId: t1.id, requesterId: tunde.id, targetPersonId: joy.id });
  ok((await lastTo(joy.id, "swap"))?.body.includes(`Ref ${cover.refCode}`), "Joy got the cover request with a ref");
  await handleInbound("+15550000005", "YES");
  ok((await db.assignment.findUniqueOrThrow({ where: { id: t1.id } })).status === "DECLINED", "Tunde released after Joy accepted");
  ok(!!(await db.assignment.findFirst({ where: { serviceId: s1.id, personId: joy.id, status: "ACCEPTED" } })), "Joy confirmed on Camera");
  ok((await db.message.count({ where: { organizationId: org.id, kind: "lineup" } })) === 0, "swap sent NO team-wide lineup text");
  ok((await db.message.count({ where: { personId: lead.id, kind: "swap" } })) === 0, "lead got NO swap SMS (in-app only by default)");
  ok((await db.notification.count({ where: { personId: lead.id } })) >= 1, "lead got an in-app heads-up");

  console.log("\n3. Evening lineup = final roster, changes marked");
  const ev = await sendEvening(s1.id);
  console.log(ev.text.split("\n").map((l) => "      " + l).join("\n"));
  ok(ev.text.includes("Camera: Femi, Joy*") || ev.text.includes("Camera: Joy*, Femi"), "Joy marked * as changed");
  ok(ev.text.includes("* changed: Joy for Tunde (Camera)"), "change line explains Joy for Tunde");
  ok(!ev.text.includes("Tunde,") && !ev.text.match(/Camera: .*Tunde/), "Tunde not listed");
  ok(ev.recipients === 4, "sent to 3 serving + 1 lead (4)");

  console.log("\n4. Morning: changes only");
  const fa = await db.assignment.findFirstOrThrow({ where: { serviceId: s1.id, personId: femi.id, status: "ACCEPTED" } });
  await requestCover({ assignmentId: fa.id, requesterId: femi.id, targetPersonId: kemi.id });
  await respondSwap((await db.swapRequest.findFirstOrThrow({ where: { targetPersonId: kemi.id, status: "PENDING" } })).id, kemi.id, true);
  const mo = await sendMorning(s1.id);
  console.log("      " + mo.text);
  ok(mo.mode === "update" && mo.text.includes("UPDATE: Camera now Kemi (was Femi)"), "morning UPDATE lists only Kemi for Femi");
  const mo2 = await db.service.findUniqueOrThrow({ where: { id: s1.id }, include: { snapshots: true } });
  ok(mo2.snapshots.some((x) => x.kind === "MORNING"), "morning snapshot stored");

  console.log("\n5. Net changes collapse (A→B→A = no change)");
  const r = await buildRoster(s1.id);
  const swapped = JSON.parse(JSON.stringify(r));
  swapped.positions[0].people[0] = { id: "x", name: "X", first: "X", status: "ACCEPTED" };
  ok(diffRosters(r, swapped).length === 1, "A→B detected");
  ok(diffRosters(r, r).length === 0, "A→B→A shows no change");

  console.log("\n6. Late decline → lead texted immediately; escalation at deadline");
  const late = await db.service.create({ data: { organizationId: org.id, name: "Wednesday Service", startsAt: new Date(Date.now() + 20 * H) } });
  await db.serviceNeed.create({ data: { serviceId: late.id, positionId: audio.id, count: 1 } });
  const la = await createAssignment({ orgId: org.id, serviceId: late.id, positionId: audio.id, personId: femi.id });
  await publishService(late.id);
  await handleInbound("+15550000003", `NO ${la.refCode}`);
  const la2 = await db.assignment.findUniqueOrThrow({ where: { id: la.id } });
  const d = declineDeadline(late.startsAt, la2.declineRequestedAt!);
  ok(d.late && Math.abs(la2.declineDeadline!.getTime() - (late.startsAt.getTime() - 2 * H)) < 5000, "late: deadline = service − 2h");
  ok((await lastTo(lead.id, "escalation"))?.body.includes("LATE DECLINE"), "lead texted LATE DECLINE");
  await processDeadlines(new Date(la2.declineDeadline!.getTime() + 60000));
  ok((await db.assignment.findUniqueOrThrow({ where: { id: la.id } })).endedReason === "escalated", "escalated after deadline");
  ok((await lastTo(lead.id, "escalation"))?.body.includes("UNCOVERED"), "lead texted UNCOVERED");

  console.log("\n7. Trade (auto-approved when both qualified + free)");
  const s3 = await svc(9), s4 = await svc(16);
  const ta = await createAssignment({ orgId: org.id, serviceId: s3.id, positionId: audio.id, personId: ada.id });
  const tb = await createAssignment({ orgId: org.id, serviceId: s4.id, positionId: audio.id, personId: kemi.id });
  const tr = await proposeTrade({ myAssignmentId: ta.id, requesterId: ada.id, theirAssignmentId: tb.id });
  await respondSwap(tr.id, kemi.id, true);
  ok((await db.assignment.findUniqueOrThrow({ where: { id: ta.id } })).personId === kemi.id && (await db.assignment.findUniqueOrThrow({ where: { id: tb.id } })).personId === ada.id, "dates traded");
  let threw = "";
  try { await proposeTrade({ myAssignmentId: tb.id, requesterId: ada.id, theirAssignmentId: (await createAssignment({ orgId: org.id, serviceId: s3.id, positionId: camera.id, personId: tunde.id })).id }); } catch (e) { threw = (e as Error).message; }
  ok(threw.includes("isn't qualified"), `unqualified trade blocked ("${threw}")`);

  console.log("\n8. Time off");
  await db.blockout.create({ data: { personId: joy.id, startDate: day(9), endDate: day(9) } });
  ok(!(await checkEligible(joy, camera.id, s3, org)).ok, "Joy not eligible on her day off");
  await db.blockout.create({ data: { personId: kemi.id, weekday: new Date(s4.startsAt.toLocaleString("en-US", { timeZone: tz })).getDay(), nthWeek: null, startDate: day(0) } });
  ok(!(await checkEligible(kemi, camera.id, s4, org)).ok, "recurring weekly time off respected");

  console.log("\n9. Ambiguous replies + parsing");
  const amb1 = await createAssignment({ orgId: org.id, serviceId: s3.id, positionId: camera.id, personId: femi.id, force: true });
  await createAssignment({ orgId: org.id, serviceId: s4.id, positionId: camera.id, personId: femi.id, force: true });
  await publishService(s3.id); await publishService(s4.id);
  const reply = await handleInbound("+15550000003", "yes");
  ok(reply.includes("You have 2 open requests"), "two open requests → asks for the Ref");
  await handleInbound("+15550000003", `YES ${amb1.refCode}`);
  ok((await db.assignment.findUniqueOrThrow({ where: { id: amb1.id } })).status === "ACCEPTED", "YES with ref confirmed the right one");
  ok(parseReply("Can't make it").intent === "NO" && parseReply("OK 1234").ref === "1234" && parseReply("STOP").intent === "STOP", "parser handles can't / ref / STOP");
  await handleInbound("+15550000006", "STOP");
  ok(!!(await db.person.findUniqueOrThrow({ where: { id: kemi.id } })).smsOptOutAt, "STOP opts out");

  console.log("\n10. Broadcast audience, quiet hours, signature, scheduler");
  ok((await resolveAudience(org.id, { all: true }, null)).length === 6, "‘everyone’ = 6 team members");
  ok((await resolveAudience(org.id, { positionIds: [audio.id] }, null)).length === 3, "by position Audio = 3");
  const quietOrg = { ...org, quietStartHour: 21, quietEndHour: 7 };
  ok(inQuietHours(quietOrg, zonedToUtc(day(1), "22:30", tz)) && !inQuietHours(quietOrg, zonedToUtc(day(1), "12:00", tz)), "quiet hours 9 PM–7 AM");
  process.env.TWILIO_AUTH_TOKEN = "test_token";
  const params = { From: "+15550000002", Body: "YES" };
  const sig = crypto.createHmac("sha1", "test_token").update("https://x.test/api/sms/inbound" + "BodyYES" + "From+15550000002").digest("base64");
  ok(validTwilioSignature("https://x.test/api/sms/inbound", params, sig) && !validTwilioSignature("https://x.test/api/sms/inbound", params, "bad"), "Twilio signature check");
  delete process.env.TWILIO_AUTH_TOKEN;
  const s5 = await svc(1, "11:00");
  await createAssignment({ orgId: org.id, serviceId: s5.id, positionId: audio.id, personId: ada.id });
  await publishService(s5.id);
  const eveningAt = zonedToUtc(day(0), "19:05", tz);
  const sent = await lineupTick(eveningAt);
  ok(sent.includes(`${s5.id}:evening`), "scheduler sends the evening lineup at 7 PM the night before");
  ok((await lineupTick(eveningAt)).length === 0, "…and only once");

  console.log("\n11. 2-day reminder to everyone serving; NO after confirming");
  const r1 = await db.service.create({ data: { organizationId: org.id, name: "Reminder Service", startsAt: new Date(Date.now() + 40 * H) } });
  await db.serviceNeed.create({ data: { serviceId: r1.id, positionId: audio.id, count: 1 } });
  const ra = await createAssignment({ orgId: org.id, serviceId: r1.id, positionId: audio.id, personId: ada.id, force: true });
  await publishService(r1.id);
  await db.assignment.update({ where: { id: ra.id }, data: { status: "ACCEPTED", notifiedAt: new Date(Date.now() - 20 * H) } });
  await processDeadlines(new Date());
  const rem = await lastTo(ada.id, "reminder");
  ok(rem?.body.includes("you're serving Audio") && rem.body.includes(`NO ${ra.refCode}`), "confirmed person got the 2-day reminder");
  await processDeadlines(new Date());
  ok((await db.message.count({ where: { personId: ada.id, kind: "reminder" } })) === 1, "reminder sent only once");
  const notYet = await db.service.create({ data: { organizationId: org.id, name: "Far Service", startsAt: new Date(Date.now() + 60 * H) } });
  const fa2 = await createAssignment({ orgId: org.id, serviceId: notYet.id, positionId: audio.id, personId: kemi.id, force: true });
  await publishService(notYet.id);
  await processDeadlines(new Date());
  ok(!(await db.assignment.findUniqueOrThrow({ where: { id: fa2.id } })).remindedAt, "no reminder 60h out");
  await handleInbound("+15550000002", `NO ${ra.refCode}`);
  ok(!!(await db.assignment.findUniqueOrThrow({ where: { id: ra.id } })).declineRequestedAt, "NO after confirming starts the backup flow");

  console.log("\n12. Chat: swap requests appear in the conversation");
  const conv = await db.conversation.findFirst({ where: { organizationId: org.id, messages: { some: { swapRequestId: cover.id } } }, include: { messages: true } });
  ok(!!conv, "cover request posted as a card in Tunde ↔ Joy chat");
  ok(!!conv?.messages.some((m) => m.system && m.body.startsWith("✓ Swap confirmed")), "outcome posted after Joy accepted");

  console.log("\n13. Monthly availability");
  const thisM = monthKey(new Date(), tz);
  const nextM = nextMonthKey(thisM);
  const openDay = zonedToUtc(`${thisM}-12`, "12:00", tz);
  const out = await availabilityTick(openDay);
  ok(out.some((x) => x.startsWith(`test:${nextM}:request`)), "request sent on the open day");
  ok((await lastTo(ada.id, "availability"))?.body.includes("share your availability"), "member got the availability request");
  ok((await availabilityTick(openDay)).filter((x) => x.startsWith("test:")).length === 0, "request not repeated");
  const remindAt = zonedToUtc(`${thisM}-19`, "12:00", tz);
  await submitAvailability(ada.id, nextM, null);
  await availabilityTick(remindAt);
  ok(!(await db.message.findFirst({ where: { personId: ada.id, kind: "availability", body: { contains: "Friendly reminder" } } })), "no reminder for someone who submitted");
  ok(!!(await db.message.findFirst({ where: { personId: femi.id, kind: "availability", body: { contains: "Friendly reminder" } } })), "reminder for someone who hasn't");
  const ms = await db.service.create({ data: { organizationId: org.id, name: "Next Month", startsAt: zonedToUtc(`${nextM}-15`, "11:00", tz) } });
  await createAssignment({ orgId: org.id, serviceId: ms.id, positionId: audio.id, personId: ada.id, force: true });
  await createAssignment({ orgId: org.id, serviceId: ms.id, positionId: camera.id, personId: femi.id, force: true });
  await publishService(ms.id);
  const notice = await db.message.findFirst({ where: { personId: femi.id, kind: "availability", body: { contains: "Grace and peace" } } });
  ok(!!notice && notice.body.includes("arrange for a teammate to cover"), "non-submitter on the published schedule got the cover notice");
  ok(!(await db.message.findFirst({ where: { personId: ada.id, body: { contains: "Grace and peace" } } })), "submitter did not get it");
  const ms2 = await db.service.create({ data: { organizationId: org.id, name: "Next Month 2", startsAt: zonedToUtc(`${nextM}-22`, "11:00", tz) } });
  await createAssignment({ orgId: org.id, serviceId: ms2.id, positionId: camera.id, personId: femi.id, force: true });
  await publishService(ms2.id);
  ok((await db.message.count({ where: { personId: femi.id, body: { contains: "Grace and peace" } } })) === 1, "notice sent once per month");
  console.log("      " + notice?.body);

  console.log("\n14. Recurring services + programs");
  const wk = await db.serviceSeries.create({ data: { organizationId: org.id, name: "Mid-Week Service", weekday: 3, startTime: "19:00", weeksAhead: 4 } });
  await db.seriesNeed.create({ data: { seriesId: wk.id, positionId: audio.id, count: 1 } });
  const cp = await db.serviceSeries.create({ data: { organizationId: org.id, name: "Choir Practice", weekday: 6, nthWeek: 1, startTime: "09:00", endTime: "11:00", weeksAhead: 10 } });
  const made = await generateSeries(org);
  const wkSvcs = await db.service.findMany({ where: { seriesId: wk.id }, include: { needs: true } });
  ok(wkSvcs.length >= 4 && wkSvcs.every((x) => new Date(x.startsAt.toLocaleString("en-US", { timeZone: tz })).getDay() === 3), "weekly Wednesday dates generated");
  ok(wkSvcs.every((x) => x.needs.length === 1 && !x.publishedAt), "generated as drafts with the series' positions");
  const cpSvcs = await db.service.findMany({ where: { seriesId: cp.id } });
  ok(cpSvcs.length >= 2 && cpSvcs.every((x) => Number(localDate(x.startsAt, tz).slice(8, 10)) <= 7 && !!x.endsAt), "first-Saturday practice with an end time");
  ok((await generateSeries(org)) === 0, "generator doesn't duplicate (made " + made + ")");
  await db.seriesSkip.create({ data: { seriesId: wk.id, date: localDate(wkSvcs[0].startsAt, tz) } });
  await db.service.delete({ where: { id: wkSvcs[0].id } });
  ok((await generateSeries(org)) === 0, "a deleted date stays deleted");

  console.log("\n15. Growth & rotation insights");
  for (let w = 1; w <= 5; w++) {
    const past = await db.service.create({ data: { organizationId: org.id, name: "Past Sunday", startsAt: new Date(Date.now() - w * 7 * 24 * H), publishedAt: new Date() } });
    await db.assignment.create({ data: { organizationId: org.id, serviceId: past.id, positionId: audio.id, personId: ada.id, status: "ACCEPTED", refCode: "9" + w + "00" } });
  }
  const ins = await rotationInsights(org.id);
  const adaIns = ins.insights.find((x) => x.person.id === ada.id);
  ok(!!adaIns && adaIns.topPosition === "Audio" && adaIns.streak >= 4, `Ada flagged: Audio ${adaIns?.topCount}/${adaIns?.total}, ${adaIns?.streak} in a row`);
  ok(!!adaIns?.suggestions.some((x) => x.name === "Camera" && x.kind === "trained"), "suggests Camera (already trained, not used)");
  ok(!ins.insights.some((x) => x.person.id === joy.id), "people with little history aren't flagged");
  await db.insightDismissal.create({ data: { personId: ada.id, positionId: camera.id, until: new Date(Date.now() + 60 * 24 * H) } });
  ok(!(await rotationInsights(org.id)).insights.find((x) => x.person.id === ada.id)?.suggestions.some((x) => x.name === "Camera"), "'Not now' hides the suggestion");

  console.log("\n16. Beta round 1 fixes");
  const today = localDate(new Date(), tz);
  const round = await createRound(org, { name: "Fix check", startDate: today, endDate: addDays(today, 30), leadId: ada.id });
  const bt1 = await db.person.create({ data: { organizationId: org.id, firstName: "Tess", lastName: "Ter", phone: "+14045550961", isTester: true } });
  const bt2 = await db.person.create({ data: { organizationId: org.id, firstName: "Tom", lastName: "Ter", phone: "+14045550962", isTester: true } });
  await setUpTester(round.id, bt1.id);
  await setUpTester(round.id, bt2.id);
  const prSvcs = await db.service.findMany({ where: { organizationId: org.id, isPractice: true }, include: { needs: true, assignments: { where: { status: { not: "DECLINED" } } } } });
  const overfilled = prSvcs.flatMap((sv) => sv.needs.filter((n) => sv.assignments.filter((a) => a.positionId === n.positionId).length > n.count));
  const orphan = prSvcs.flatMap((sv) => sv.assignments.filter((a) => !sv.needs.some((n) => n.positionId === a.positionId)));
  ok(overfilled.length === 0 && orphan.length === 0, "practice services never show more people than spots (no fake 'backup')");
  const prPositions = await db.position.count({ where: { teamId: round.practiceTeamId! } });
  const t1Quals = await db.qualification.count({ where: { personId: bt1.id, position: { teamId: round.practiceTeamId! } } });
  ok(t1Quals < prPositions, `tester has a practice position left to request (${t1Quals}/${prPositions} approved)`);
  const roster = await buildRoster(prSvcs.find((sv) => sv.assignments.some((a) => a.personId !== bt1.id && a.personId !== bt2.id))?.id ?? prSvcs[0].id);
  ok(roster.positions.some((p) => p.people.some((x) => x.bot)), "the practice bot is flagged on the roster");
  await sendSampleLineup(bt1.id);
  const sample = await lastTo(bt1.id, "lineup-sample");
  ok(!!sample && sample.body.includes("http"), "tester can get a sample lineup on demand");
  ok(await sendSampleLineup(bt1.id).then(() => false, () => true), "sample lineup is rate-limited (10 min)");
  const betaReply = await handleInbound(bt1.phone!, "YES", { reply: false });
  ok(typeof betaReply === "string" && betaReply.length > 0, `text reply returns an answer to show the tester ("${betaReply.slice(0, 40)}…")`);

  console.log("\n17. Notice bar, photos, help");
  const full = (id: string) => db.person.findUniqueOrThrow({ where: { id }, include: { organization: true } });
  const nsvc = await svc(23);
  const na = await createAssignment({ orgId: org.id, serviceId: nsvc.id, positionId: camera.id, personId: femi.id });
  await publishService(nsvc.id);
  // Answer anything else Femi had open, so this date is the only one waiting.
  for (const o of await db.assignment.findMany({ where: { personId: femi.id, status: "PENDING", id: { not: na.id } } })) await db.assignment.update({ where: { id: o.id }, data: { status: "ACCEPTED" } });
  let kb = await personalReminders(await full(femi.id));
  ok(kb.some((b) => b.key === `pending-${na.id}` && b.href === "/"), `unanswered date shows as a personal reminder (${kb.map((b) => b.key).join(",") || "none"})`);
  await acceptAssignment(na.id, femi.id);
  kb = await personalReminders(await full(femi.id));
  ok(!kb.some((b) => b.key.startsWith("pending-")), "…and disappears once answered");
  const nowD = new Date();
  const mkNotice = (level: "INFO" | "URGENT", ids: string[], extra: object = {}) => db.notice.create({ data: {
    organizationId: org.id, authorId: lead.id, body: `${level} test notice`, level, audienceLabel: "test",
    endsAt: new Date(nowD.getTime() + 86400e3), dismissible: level !== "URGENT", ...extra,
    recipients: { create: ids.map((personId) => ({ personId })) } } });
  const info = await mkNotice("INFO", [kemi.id, joy.id]);
  const urgent = await mkNotice("URGENT", [kemi.id]);
  await mkNotice("INFO", [kemi.id], { startsAt: new Date(nowD.getTime() + 3600e3) });
  await mkNotice("INFO", [kemi.id], { endsAt: new Date(nowD.getTime() - 60e3), startsAt: new Date(nowD.getTime() - 7200e3) });
  const kn = await noticeBars(kemi.id);
  ok(kn.length === 2 && kn[0].level === "urgent", "only live notices show, urgent first (future and ended ones hidden)");
  ok(!kn[0].dismissible && kn[1].dismissible, "urgent notices can't be hidden; info can");
  ok((await db.noticeRecipient.count({ where: { noticeId: info.id, seenAt: { not: null } } })) === 1, "seen is tracked per person (Kemi yes, Joy not yet)");
  ok(!(await noticeBars(ada.id)).length, "people outside the audience don't see it");
  await db.noticeRecipient.update({ where: { noticeId_personId: { noticeId: info.id, personId: kemi.id } }, data: { dismissedAt: new Date() } });
  ok((await noticeBars(kemi.id)).every((b) => b.noticeId !== info.id), "a hidden notice stays hidden");
  const allBars = await barsFor(await full(kemi.id));
  ok(allBars[0].noticeId === urgent.id, "urgent admin notice goes ahead of personal reminders");

  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
  await savePhoto(joy.id, new File([jpeg], "a.jpg", { type: "image/jpeg" }));
  const pv = (await db.person.findUniqueOrThrow({ where: { id: joy.id } })).photoVersion;
  ok(pv > 0 && !!(await db.personPhoto.findUnique({ where: { personId: joy.id } })), "photo saved and avatar version set");
  ok(await savePhoto(joy.id, new File([new TextEncoder().encode("<script>alert(1)</script>")], "x.jpg", { type: "image/jpeg" })).then(() => false, () => true), "a file that isn't really an image is refused");
  ok(await savePhoto(joy.id, new File([new Uint8Array(500 * 1024)], "big.jpg", { type: "image/jpeg" })).then(() => false, () => true), "an oversized upload is refused");
  await removePhoto(joy.id);
  ok((await db.person.findUniqueOrThrow({ where: { id: joy.id } })).photoVersion === 0, "photo removed → back to initials");

  const topics = helpTopics(org);
  ok(topics.length === 7 && topics.every((t) => t.steps.length <= 4), "help guide: 7 tasks, 4 steps or fewer each");
  ok(topics.every((t) => t.steps.every((st) => st.text.split(/\s+/).length <= 14)), "help guide: every step is short");

  console.log("\n18. Forgot password → reset link");
  await db.person.update({ where: { id: tunde.id }, data: { passwordHash: await hashPassword("OldPass123") } });
  const tokenOf = (body: string) => body.match(/\/i\/([A-Za-z0-9_-]+)/)![1];
  await sendInvite(tunde.id, "login");
  const first = await lastTo(tunde.id, "invite");
  const rs1 = await db.invite.findFirstOrThrow({ where: { personId: tunde.id }, orderBy: { createdAt: "desc" } });
  ok(rs1.purpose === "reset" && Math.round((+rs1.expiresAt - Date.now()) / 60000) <= 60, "forgot password → reset link that expires in 1 hour");
  ok(!!first && /Reset your ChurchFlow password/.test(first.body) && /1 hour/.test(first.body), "the text says it's a password reset and when it expires");
  await sendInvite(tunde.id, "login");
  const second = await lastTo(tunde.id, "invite");
  ok(!(await consumeInvite(tokenOf(first!.body))).ok, "asking again cancels the older reset link");
  const used = await consumeInvite(tokenOf(second!.body));
  ok(used.ok && used.purpose === "reset", "the newest link works, and is marked as a reset");
  ok(!(await consumeInvite(tokenOf(second!.body))).ok, "a reset link works only once");
  const fresh = await db.person.create({ data: { organizationId: org.id, firstName: "Nia", lastName: "New", phone: "+15550000099" } });
  await sendInvite(fresh.id, "login");
  const nInv = await db.invite.findFirstOrThrow({ where: { personId: fresh.id } });
  ok(nInv.purpose === "invite" && +nInv.expiresAt - Date.now() > 23 * 3600e3, "someone with no password yet gets the 24-hour setup link instead");
  await sendInvite(tunde.id, "signin");
  ok((await db.invite.findFirstOrThrow({ where: { personId: tunde.id }, orderBy: { createdAt: "desc" } })).purpose === "invite", "tester re-join link signs in without forcing a reset");

  console.log("\n19. Merge duplicate accounts, finish the beta");
  const rosterV = await db.person.create({ data: { organizationId: org.id, firstName: "Valerie", lastName: "Edokpa" } });
  await db.teamMembership.create({ data: { personId: rosterV.id, teamId: team.id } });
  await db.qualification.create({ data: { personId: rosterV.id, positionId: camera.id } });
  const testerV = await db.person.create({ data: { organizationId: org.id, firstName: "valerie ", lastName: "EDOKPA", phone: "+15550000077", email: "val@example.com", isTester: true, passwordHash: await hashPassword("ValPass123") } });
  await db.teamMembership.create({ data: { personId: testerV.id, teamId: team.id } }); // clashes with the roster record's membership
  await db.blockout.create({ data: { personId: testerV.id, startDate: day(40), endDate: day(42), note: "trip" } });
  const vChat = await getOrCreateConversation(org.id, testerV.id, ada.id);
  await postMessage(vChat.id, testerV.id, "Hi Ada, can we trade?", { alert: false });
  await db.testResponse.create({ data: { roundId: round.id, personId: testerV.id, taskKey: "signup", status: "PASS", ease: 5 } });
  await db.person.create({ data: { organizationId: org.id, firstName: "Demi", lastName: "Sodimu" } });
  await db.person.create({ data: { organizationId: org.id, firstName: "Oluwademilade", lastName: "Sodimu", isTester: true } });

  const dups = await findDuplicates(org.id);
  const vPair = dups.find((d) => [d.keep.id, d.dup.id].includes(rosterV.id));
  ok(!!vPair && vPair.sure && vPair.keep.id === rosterV.id, "same name (any spacing/case) → exact match; keeps the roster record");
  ok(dups.some((d) => !d.sure && d.reason === "similar name" && /Sodimu/.test(d.keep.lastName)), "'Demi' vs 'Oluwademilade' Sodimu is flagged to check, not merged automatically");
  await mergePeople(rosterV.id, testerV.id);
  const merged = await db.person.findUniqueOrThrow({ where: { id: rosterV.id }, include: { memberships: true, qualifications: true, blockouts: true, testResponses: true } });
  ok(!(await db.person.findUnique({ where: { id: testerV.id } })), "the duplicate record is gone");
  ok(merged.phone === "+15550000077" && merged.email === "val@example.com" && !!merged.passwordHash, "kept record picked up the phone, email and password");
  ok(merged.memberships.length === 1 && merged.qualifications.length === 1, "no doubled team or position");
  ok(merged.blockouts.length === 1 && merged.testResponses.length === 1, "time off and test answers moved over");
  const movedChat = await db.conversation.findUnique({ where: { pairKey: pairKey(rosterV.id, ada.id) }, include: { messages: true } });
  ok(!!movedChat && movedChat.messages.length === 1, "chat history moved and still opens from either side");
  ok(!(await findDuplicates(org.id)).some((d) => d.sure), "no exact matches left after merging");

  const before = await betaSummary(org.id);
  ok(before.services > 0 && before.bots.length === 1 && before.practiceTeamIds.length === 1, `beta summary sees ${before.services} practice dates, the bot and the practice team`);
  const respBefore = await db.testResponse.count({ where: { roundId: round.id } });
  const fin = await finishBeta(org.id);
  ok((await db.service.count({ where: { organizationId: org.id, isPractice: true } })) === 0, `practice dates removed (${fin.services})`);
  ok(!(await db.team.findFirst({ where: { organizationId: org.id, name: "Beta Practice" } })), "practice team removed");
  ok((await db.person.count({ where: { organizationId: org.id, isTestBot: true } })) === 0, "test bot removed");
  ok((await db.person.count({ where: { organizationId: org.id, isTester: true } })) === 0, "testers are regular members again");
  ok(!(await db.testRound.findFirst({ where: { organizationId: org.id, active: true } })), "round closed (tester bar and sign-up link off)");
  ok((await db.testResponse.count({ where: { roundId: round.id } })) === respBefore, "test answers kept");
  ok((await db.service.count({ where: { organizationId: org.id, isPractice: false } })) > 0 && (await db.person.findUnique({ where: { id: ada.id } })) !== null, "real services and people untouched");

  console.log(`\n${pass} passed, ${fail} failed`);
  await reset();
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
