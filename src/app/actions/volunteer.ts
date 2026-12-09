"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { back, errMsg, str } from "@/lib/flash";
import {
  acceptAssignment, blockoutConflicts, declineAssignment, proposeTrade, requestCover,
  requestPosition, respondSwap, getOrg,
} from "@/lib/engine";
import { sendSms } from "@/lib/messaging";
import { normalizePhone } from "@/lib/util";
import { localDate } from "@/lib/tz";
import crypto from "node:crypto";

export async function acceptAction(fd: FormData) {
  const u = await requireUser();
  const ret = str(fd, "return") || "/";
  try {
    const r = await acceptAssignment(str(fd, "assignmentId"), u.id);
    back(ret, { ok: r.message });
  } catch (e) { back(ret, { err: errMsg(e) }); }
}

export async function declineAction(fd: FormData) {
  const u = await requireUser();
  const a = await db.assignment.findFirst({ where: { id: str(fd, "assignmentId"), personId: u.id } });
  if (!a) back("/", { err: "Assignment not found." });
  try {
    await declineAssignment(a.id, u.id);
  } catch (e) { back("/", { err: errMsg(e) }); }
  redirect(`/r/${a.refCode}?info=${encodeURIComponent("Pick someone to cover for you. You stay on the schedule until they accept.")}`);
}

export async function requestCoverAction(fd: FormData) {
  const u = await requireUser();
  const ret = str(fd, "return") || "/";
  try {
    const s = await requestCover({ assignmentId: str(fd, "assignmentId"), requesterId: u.id, targetPersonId: str(fd, "targetPersonId") });
    const t = await db.person.findUnique({ where: { id: s.targetPersonId } });
    back(ret, { ok: `Asked ${t?.firstName}. We'll text you when they answer.` });
  } catch (e) { back(ret, { err: errMsg(e) }); }
}

export async function proposeTradeAction(fd: FormData) {
  const u = await requireUser();
  const ret = str(fd, "return") || "/team";
  try {
    await proposeTrade({ myAssignmentId: str(fd, "myAssignmentId"), requesterId: u.id, theirAssignmentId: str(fd, "theirAssignmentId") });
    back(ret, { ok: "Trade request sent. If they say yes, it's done automatically." });
  } catch (e) { back(ret, { err: errMsg(e) }); }
}

export async function respondSwapAction(fd: FormData) {
  const u = await requireUser();
  const ret = str(fd, "return") || "/";
  try {
    const r = await respondSwap(str(fd, "swapId"), u.id, str(fd, "answer") === "yes");
    back(ret.startsWith("/r/") ? "/" : ret, { ok: r.message });
  } catch (e) { back(ret, { err: errMsg(e) }); }
}

export async function cancelSwapAction(fd: FormData) {
  const u = await requireUser();
  await db.swapRequest.updateMany({ where: { id: str(fd, "swapId"), requesterId: u.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  back(str(fd, "return") || "/", { ok: "Request cancelled." });
}

// ------------------------------------------------------------ time off

export async function addBlockoutAction(fd: FormData) {
  const u = await requireUser();
  const mode = str(fd, "mode");
  const note = str(fd, "note") || null;
  let data: { startDate: string | null; endDate: string | null; weekday: number | null; nthWeek: number | null };
  if (mode === "recurring") {
    const weekday = Number(str(fd, "weekday"));
    const nth = str(fd, "nthWeek");
    data = { weekday, nthWeek: nth ? Number(nth) : null, startDate: str(fd, "from") || localDate(new Date(), u.organization.timezone), endDate: str(fd, "until") || null };
  } else {
    const start = str(fd, "startDate");
    const end = str(fd, "endDate") || start;
    if (!start) back("/time-off", { err: "Pick a date." });
    if (end < start) back("/time-off", { err: "The end date is before the start date." });
    data = { startDate: start, endDate: end, weekday: null, nthWeek: null };
  }
  const conflicts = await blockoutConflicts(u.id, data, u.organization.timezone);
  if (conflicts.length && str(fd, "confirm") !== "1") {
    const qs = new URLSearchParams({ ...Object.fromEntries([...fd.entries()].filter(([k]) => !k.startsWith("$")).map(([k, v]) => [k, String(v)])), conflict: "1" });
    redirect(`/time-off?${qs.toString()}`);
  }
  await db.blockout.create({ data: { personId: u.id, note, ...data } });
  for (const a of conflicts) {
    if (!a.declineRequestedAt) await declineAssignment(a.id, u.id, { reason: "time off" });
  }
  back("/time-off", {
    ok: conflicts.length
      ? `Time off saved. You were scheduled ${conflicts.length === 1 ? "that day" : `on ${conflicts.length} of those dates`} — pick a backup on your Schedule page.`
      : "Time off saved. You won't be scheduled on those dates.",
  });
}

export async function deleteBlockoutAction(fd: FormData) {
  const u = await requireUser();
  await db.blockout.deleteMany({ where: { id: str(fd, "id"), personId: u.id } });
  back("/time-off", { ok: "Time off removed." });
}

// ------------------------------------------------------------ profile

export async function updateProfileAction(fd: FormData) {
  const u = await requireUser();
  const firstName = str(fd, "firstName");
  const lastName = str(fd, "lastName");
  const email = str(fd, "email").toLowerCase() || null;
  if (!firstName || !lastName) back(str(fd, "return") || "/profile", { err: "First and last name are required." });
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) back(str(fd, "return") || "/profile", { err: "That email doesn't look right." });
  await db.person.update({ where: { id: u.id }, data: { firstName, lastName, email } });
  await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action: "profile.update", detail: { firstName, lastName, email } } });

  const phone = normalizePhone(str(fd, "phone"));
  if (str(fd, "phone") && !phone) back(str(fd, "return") || "/profile", { err: "That phone number doesn't look right." });
  if (phone && phone !== u.phone) {
    const taken = await db.person.findFirst({ where: { organizationId: u.organizationId, phone, id: { not: u.id } } });
    if (taken) back("/profile", { err: "That number belongs to another account." });
    const code = String(crypto.randomInt(100000, 1000000));
    await db.person.update({ where: { id: u.id }, data: { pendingPhone: phone, phoneCode: code, phoneCodeExpires: new Date(Date.now() + 15 * 60000) } });
    const org = await getOrg(u.organizationId);
    await sendSms({ org, person: { ...u, phone }, to: phone, body: `${org.smsPrefix}: Your verification code is ${code}. It expires in 15 minutes.`, kind: "verify", urgent: true });
    back("/profile", { info: "We texted a code to your new number. Enter it below to finish the change." });
  }
  const ret = str(fd, "return");
  if (ret) redirect(ret);
  back("/profile", { ok: "Profile saved." });
}

export async function verifyPhoneAction(fd: FormData) {
  const u = await requireUser();
  if (!u.pendingPhone || !u.phoneCode || !u.phoneCodeExpires || u.phoneCodeExpires < new Date()) back("/profile", { err: "That code expired. Save your number again to get a new one." });
  if (str(fd, "code") !== u.phoneCode) back("/profile", { err: "That code isn't right." });
  await db.person.update({ where: { id: u.id }, data: { phone: u.pendingPhone, pendingPhone: null, phoneCode: null, phoneCodeExpires: null } });
  back("/profile", { ok: "Phone number updated." });
}

export async function smsPrefsAction(fd: FormData) {
  const u = await requireUser();
  const on = str(fd, "sms") === "on";
  await db.person.update({ where: { id: u.id }, data: { smsOptOutAt: on ? null : new Date(), smsConsentSource: on ? "Opted in via profile" : u.smsConsentSource } });
  back("/profile", { ok: on ? "Text messages are on." : "Text messages are off. You'll get email instead (if we have it)." });
}

export async function requestPositionAction(fd: FormData) {
  const u = await requireUser();
  try {
    await requestPosition(u.id, str(fd, "positionId"));
    back("/profile", { ok: "Request sent to your team lead." });
  } catch (e) { back("/profile", { err: errMsg(e) }); }
}

export async function markNotificationsReadAction() {
  const u = await requireUser();
  await db.notification.updateMany({ where: { personId: u.id, readAt: null }, data: { readAt: new Date() } });
  back("/notifications", {});
}

export async function welcomeAvailabilityDoneAction() {
  redirect(`/?ok=${encodeURIComponent("You're all set. Welcome to the team!")}`);
}


export async function submitAvailabilityAction(fd: FormData) {
  const u = await requireUser();
  const month = str(fd, "month");
  if (!/^\d{4}-\d{2}$/.test(month)) back("/time-off", { err: "Unknown month." });
  const { submitAvailability, monthName } = await import("@/lib/availability");
  await submitAvailability(u.id, month, str(fd, "note") || null);
  back(`/time-off?month=${month}`, { ok: `Thanks, ${u.firstName} — your ${monthName(month)} availability is in.` });
}

// ------------------------------------------------------------ profile photo

export async function uploadMyPhotoAction(fd: FormData) {
  const u = await requireUser();
  const { savePhoto } = await import("@/lib/photos");
  try { await savePhoto(u.id, fd.get("photo") as File); return { ok: true, message: "Photo saved." }; }
  catch (e) { return { ok: false, message: (e as Error).message }; }
}

export async function removeMyPhotoAction() {
  const u = await requireUser();
  const { removePhoto } = await import("@/lib/photos");
  await removePhoto(u.id);
  return { ok: true, message: "Photo removed." };
}

// ------------------------------------------------------------ first sign-in tour

export async function markTourSeenAction() {
  const u = await requireUser();
  await db.person.update({ where: { id: u.id }, data: { tourSeenAt: new Date() } });
}

export async function replayTourAction() {
  const u = await requireUser();
  await db.person.update({ where: { id: u.id }, data: { tourSeenAt: null } });
  redirect("/");
}
