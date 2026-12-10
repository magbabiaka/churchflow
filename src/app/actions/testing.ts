"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { createSession, hashPassword, requireOrgAdmin, requireUser } from "@/lib/auth";
import { back, str } from "@/lib/flash";
import { normalizePhone } from "@/lib/util";
import { activeRound, createRound, deviceLabel, roundOpen, setUpTester, SURVEY, TASKS } from "@/lib/testing";
import { handleInbound } from "@/lib/inbound";
import { smsLive } from "@/lib/messaging";
import { sendInvite } from "@/lib/invites";
import { sendEvening } from "@/lib/lineup";

async function ua() {
  return deviceLabel((await headers()).get("user-agent"));
}

// ------------------------------------------------------------ join (public link)

export async function joinAction(code: string, fd: FormData) {
  const round = await db.testRound.findUnique({ where: { joinCode: code } });
  if (!round || !roundOpen(round)) back(`/join/${code}`, { err: "This test round isn't open right now." });
  const firstName = str(fd, "firstName"), lastName = str(fd, "lastName");
  const phone = normalizePhone(str(fd, "phone"));
  const email = str(fd, "email").toLowerCase() || null;
  const password = str(fd, "password");
  if (!firstName || !lastName) back(`/join/${code}`, { err: "Please enter your first and last name." });
  if (!phone) back(`/join/${code}`, { err: "Please enter a valid US mobile number." });
  if (password.length < 8) back(`/join/${code}`, { err: "Password needs at least 8 characters." });
  if (str(fd, "consent") !== "on") back(`/join/${code}`, { err: "Please tick the box to agree to test texts." });

  const existing = await db.person.findFirst({ where: { organizationId: round.organizationId, phone } });
  if (existing) {
    if (!existing.isTester) {
      await db.person.update({ where: { id: existing.id }, data: { isTester: true } });
      await setUpTester(round.id, existing.id);
    }
    await sendInvite(existing.id, "signin");
    back(`/join/${code}`, { info: "You already have an account. We sent you a sign-in link — or sign in with your password." });
  }
  const p = await db.person.create({
    data: {
      organizationId: round.organizationId, firstName, lastName, phone, email, isTester: true, role: "VOLUNTEER",
      passwordHash: await hashPassword(password), smsConsentSource: `Beta tester sign-up ${new Date().toISOString().slice(0, 10)}`,
    },
  });
  await db.auditLog.create({ data: { organizationId: round.organizationId, actorId: p.id, action: "tester.join", detail: { roundId: round.id, device: await ua() } } });
  await setUpTester(round.id, p.id);
  // Time-on-task for sign-up starts when the join page was opened.
  const opened = Number(str(fd, "openedAt"));
  const startedAt = opened && Date.now() - opened < 2 * 3600 * 1000 && opened <= Date.now() ? new Date(opened) : new Date();
  await db.testResponse.create({ data: { roundId: round.id, personId: p.id, taskKey: "signup", status: "IN_PROGRESS", startedAt, device: await ua() } });
  await createSession(p.id, p.organizationId);
  redirect("/test?welcome=1");
}

// ------------------------------------------------------------ checklist

async function testerRound() {
  const u = await requireUser("/test");
  const round = await activeRound(u.organizationId);
  if (!round) back("/", { err: "There's no active test round." });
  return { u, round };
}

export async function startTaskAction(fd: FormData) {
  const { u, round } = await testerRound();
  const key = str(fd, "task");
  if (!TASKS.find((t) => t.key === key)) back("/test", { err: "Unknown task." });
  await db.testResponse.upsert({
    where: { roundId_personId_taskKey: { roundId: round.id, personId: u.id, taskKey: key } },
    update: { status: "IN_PROGRESS", startedAt: new Date(), submittedAt: null, durationSec: null },
    create: { roundId: round.id, personId: u.id, taskKey: key, status: "IN_PROGRESS", device: await ua() },
  });
  redirect(`/test/${key}`);
}

export async function finishTaskAction(fd: FormData) {
  const { u, round } = await testerRound();
  const key = str(fd, "task");
  const status = str(fd, "status");
  if (!["PASS", "PROBLEM", "STUCK", "SKIPPED"].includes(status)) back(`/test/${key}`, { err: "Pick how it went." });
  const ease = Number(str(fd, "ease")) || null;
  if (status !== "SKIPPED" && !ease) back(`/test/${key}`, { err: "Rate how easy it was (1–5)." });
  if ((status === "PROBLEM" || status === "STUCK") && !str(fd, "comment")) back(`/test/${key}`, { err: "Tell us briefly what went wrong — it's the most useful part." });
  const now = new Date();
  const existing = await db.testResponse.findUnique({ where: { roundId_personId_taskKey: { roundId: round.id, personId: u.id, taskKey: key } } });
  const started = existing?.startedAt ?? now;
  await db.testResponse.upsert({
    where: { roundId_personId_taskKey: { roundId: round.id, personId: u.id, taskKey: key } },
    update: { status, ease, comment: str(fd, "comment") || null, submittedAt: now, durationSec: Math.round((now.getTime() - started.getTime()) / 1000), device: await ua() },
    create: { roundId: round.id, personId: u.id, taskKey: key, status, ease, comment: str(fd, "comment") || null, startedAt: now, submittedAt: now, durationSec: 0, device: await ua() },
  });
  const idx = TASKS.findIndex((t) => t.key === key);
  const done = await db.testResponse.findMany({ where: { roundId: round.id, personId: u.id, submittedAt: { not: null } }, select: { taskKey: true } });
  const next = TASKS.slice(idx + 1).find((t) => !done.some((d) => d.taskKey === t.key)) ?? TASKS.find((t) => !done.some((d) => d.taskKey === t.key));
  back(next ? `/test?next=${next.key}` : "/test/survey", { ok: next ? "Saved — thank you!" : "All tasks done. Last step: a quick survey." });
}

export async function surveyAction(fd: FormData) {
  const { u, round } = await testerRound();
  const answers: Record<string, string | number | null> = {};
  for (const s of SURVEY.scale) answers[s.key] = Number(str(fd, s.key)) || null;
  answers.nps = str(fd, "nps") === "" ? null : Number(str(fd, "nps"));
  answers[SURVEY.choice.key] = str(fd, SURVEY.choice.key) || null;
  for (const t of SURVEY.text) answers[t.key] = str(fd, t.key) || null;
  if (SURVEY.scale.some((s) => !answers[s.key]) || answers.nps === null) back("/test/survey", { err: "Please answer the rating questions (the written ones are optional)." });
  await db.testSurvey.upsert({
    where: { roundId_personId: { roundId: round.id, personId: u.id } },
    update: { answers, submittedAt: new Date(), device: await ua() },
    create: { roundId: round.id, personId: u.id, answers, device: await ua() },
  });
  back("/test", { ok: "Survey saved. Thank you for testing — Bayo will use this to get ChurchFlow ready for real." });
}

export async function bugAction(fd: FormData) {
  const u = await requireUser("/test/bug");
  const round = await activeRound(u.organizationId);
  const description = str(fd, "description");
  if (!description) back(`/test/bug?from=${encodeURIComponent(str(fd, "path"))}`, { err: "Describe what happened." });
  await db.bugReport.create({ data: { roundId: round?.id, personId: u.id, path: str(fd, "path") || null, severity: str(fd, "severity") || "ANNOYING", description, device: await ua() } });
  back("/test", { ok: "Problem reported — thank you." });
}

export async function testerReplyAction(fd: FormData) {
  const u = await requireUser("/test/texts");
  if (smsLive()) back("/test/texts", { err: "Real texting is on — reply from your phone's Messages app instead." });
  if (!u.phone) back("/test/texts", { err: "Add a mobile number in Profile first." });
  const body = str(fd, "body");
  if (!body) back("/test/texts", {});
  const reply = await handleInbound(u.phone, body);
  back("/test/texts", { ok: `ChurchFlow replied: ${reply}` });
}

export async function sampleLineupAction() {
  const u = await requireUser("/test/texts");
  const { sendSampleLineup } = await import("@/lib/testing");
  try { await sendSampleLineup(u.id); } catch (e) { back("/test/texts", { err: (e as Error).message }); }
  back("/test/texts", { ok: smsLive() ? "Sample lineup sent to your phone. It's also shown below." : "Sample lineup added below." });
}

// ------------------------------------------------------------ admin

export async function createRoundAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const startDate = str(fd, "startDate"), endDate = str(fd, "endDate");
  if (!startDate || !endDate || endDate < startDate) back("/admin/testing", { err: "Pick a start and end date." });
  await db.testRound.updateMany({ where: { organizationId: u.organizationId, active: true }, data: { active: false } });
  const r = await createRound(u.organization, { name: str(fd, "name") || "Beta round", startDate, endDate, leadId: u.id });
  await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action: "testround.create", detail: { roundId: r.id } } });
  back("/admin/testing", { ok: "Test round created with a practice team, 3 practice services and the Practice Bot. Share the link below." });
}

export async function updateRoundAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const r = await db.testRound.findFirstOrThrow({ where: { id: str(fd, "id"), organizationId: u.organizationId } });
  const tz = u.organization.timezone;
  const { zonedToUtc } = await import("@/lib/tz");
  await db.testRound.update({
    where: { id: r.id },
    data: {
      name: str(fd, "name") || r.name,
      startsAt: str(fd, "startDate") ? zonedToUtc(str(fd, "startDate"), "00:00", tz) : r.startsAt,
      endsAt: str(fd, "endDate") ? zonedToUtc(str(fd, "endDate"), "23:59", tz) : r.endsAt,
      active: str(fd, "active") === "on",
    },
  });
  back("/admin/testing", { ok: "Round updated." });
}

export async function sendPracticeLineupAction(fd: FormData) {
  await requireOrgAdmin();
  const r = await sendEvening(str(fd, "serviceId"));
  back("/admin/testing", { ok: `Practice lineup sent to ${r.recipients} people.` });
}

export async function bugStatusAction(fd: FormData) {
  const u = await requireOrgAdmin();
  await db.bugReport.updateMany({ where: { id: str(fd, "id"), person: { organizationId: u.organizationId } }, data: { status: str(fd, "status") } });
  back("/admin/testing#bugs", {});
}

// ------------------------------------------------------------ finishing the beta

export async function mergePeopleAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const { mergePeople } = await import("@/lib/merge");
  const keep = await db.person.findFirst({ where: { id: str(fd, "keepId"), organizationId: u.organizationId } });
  const dup = await db.person.findFirst({ where: { id: str(fd, "dupId"), organizationId: u.organizationId } });
  if (!keep || !dup) back("/admin/testing/finish", { err: "One of those people no longer exists. Refresh and try again." });
  try { await mergePeople(keep.id, dup.id); } catch (e) { back("/admin/testing/finish", { err: (e as Error).message }); }
  await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action: "person.merge", detail: { kept: keep.id, removed: dup.id, removedName: `${dup.firstName} ${dup.lastName}` } } });
  back("/admin/testing/finish", { ok: `Merged. ${keep.firstName} ${keep.lastName} now has everything from both records.` });
}

export async function mergeAllSureAction() {
  const u = await requireOrgAdmin();
  const { findDuplicates, mergePeople } = await import("@/lib/merge");
  let n = 0;
  // Re-check after each merge: merging one pair can change the next.
  for (let guard = 0; guard < 50; guard++) {
    const next = (await findDuplicates(u.organizationId)).find((p) => p.sure);
    if (!next) break;
    await mergePeople(next.keep.id, next.dup.id);
    await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action: "person.merge", detail: { kept: next.keep.id, removed: next.dup.id, reason: next.reason } } });
    n++;
  }
  back("/admin/testing/finish", { ok: n ? `Merged ${n} ${n === 1 ? "pair" : "pairs"}.` : "Nothing to merge." });
}

export async function finishBetaAction(fd: FormData) {
  const u = await requireOrgAdmin();
  const { finishBeta } = await import("@/lib/beta-cleanup");
  const r = await finishBeta(u.organizationId, { removeBlockoutIds: fd.getAll("removeBlockout").map(String) });
  await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action: "beta.finish", detail: r } });
  back("/admin/testing", { ok: `Beta closed. Removed ${r.services} practice dates, the practice team and the test bot; ${r.testers} testers are regular members again${r.timeOff ? `; removed ${r.timeOff} practice time-off entries` : ""}. Test results are kept below.` });
}
