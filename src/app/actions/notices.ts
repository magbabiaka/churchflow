"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin, requireUser } from "@/lib/auth";
import { back, str, strs } from "@/lib/flash";
import { resolveAudience, scopeFor } from "@/lib/broadcast";
import { zonedToUtc, localDate, addDays } from "@/lib/tz";

const MAX = 240;

/** Member hides a dismissible notice. Called from the bar itself. */
export async function dismissNoticeAction(noticeId: string) {
  const u = await requireUser();
  const r = await db.noticeRecipient.findUnique({ where: { noticeId_personId: { noticeId, personId: u.id } }, include: { notice: true } });
  if (!r || !r.notice.dismissible || r.notice.level === "URGENT") return;
  await db.noticeRecipient.update({ where: { id: r.id }, data: { dismissedAt: new Date(), seenAt: r.seenAt ?? new Date() } });
  revalidatePath("/", "layout");
}

export async function createNoticeAction(fd: FormData) {
  const u = await requireAdmin();
  const org = u.organization;
  const tz = org.timezone;
  const body = str(fd, "body");
  if (!body) back("/admin/notices", { err: "Write the notice first." });
  if (body.length > MAX) back("/admin/notices", { err: `Keep it under ${MAX} characters so it fits on a phone (yours is ${body.length}).` });

  const audience = { all: str(fd, "all") === "on", teamIds: strs(fd, "teamIds"), personIds: strs(fd, "personIds") };
  const people = await resolveAudience(u.organizationId, audience, await scopeFor(u.id));
  if (!people.length) back("/admin/notices", { err: "Pick who should see it (everyone, a team, or people)." });

  const today = localDate(new Date(), tz);
  const startDate = str(fd, "startDate"), startTime = str(fd, "startTime");
  const startsAt = startDate ? zonedToUtc(startDate, startTime || "00:00", tz) : new Date();
  const endDate = str(fd, "endDate") || addDays(today, 7), endTime = str(fd, "endTime") || "23:59";
  const endsAt = zonedToUtc(endDate, endTime, tz);
  if (endsAt <= startsAt) back("/admin/notices", { err: "The end time has to be after the start time." });

  let linkUrl = str(fd, "linkUrl") || null;
  if (linkUrl && !/^https?:\/\//i.test(linkUrl)) linkUrl = `https://${linkUrl}`;

  const teams = audience.teamIds.length ? await db.team.findMany({ where: { id: { in: audience.teamIds } } }) : [];
  const audienceLabel = audience.all ? "Everyone"
    : [teams.map((t) => t.name).join(", "), audience.personIds.length ? `${audience.personIds.length} ${audience.personIds.length === 1 ? "person" : "people"}` : ""].filter(Boolean).join(" + ");

  const level = (["INFO", "IMPORTANT", "URGENT"].includes(str(fd, "level")) ? str(fd, "level") : "INFO") as "INFO" | "IMPORTANT" | "URGENT";
  const notice = await db.notice.create({
    data: {
      organizationId: u.organizationId, authorId: u.id, body, level, linkUrl, linkLabel: str(fd, "linkLabel") || null,
      startsAt, endsAt, dismissible: level !== "URGENT" && str(fd, "dismissible") !== "off", audienceLabel,
      recipients: { create: people.map((p) => ({ personId: p.id })) },
    },
  });
  await db.auditLog.create({ data: { organizationId: u.organizationId, actorId: u.id, action: "notice.create", detail: { noticeId: notice.id, recipients: people.length } } });

  if (str(fd, "alsoText") === "on") {
    // Hand off to Messages so the text gets the usual preview-and-confirm step.
    const b = await db.broadcast.create({
      data: {
        organizationId: u.organizationId, authorId: u.id, channel: "SMS", urgent: level === "URGENT",
        body: linkUrl ? `${body} ${linkUrl}` : body, audience,
      },
    });
    await db.notice.update({ where: { id: notice.id }, data: { broadcastId: b.id } });
    redirect(`/admin/messages/${b.id}`);
  }
  back("/admin/notices", { ok: `Posted. ${people.length} ${people.length === 1 ? "person" : "people"} will see it${startsAt > new Date() ? " when it starts" : " now"}.` });
}

export async function endNoticeAction(fd: FormData) {
  const u = await requireAdmin();
  await db.notice.updateMany({ where: { id: str(fd, "id"), organizationId: u.organizationId }, data: { archivedAt: new Date() } });
  back("/admin/notices", { ok: "Taken down." });
}
