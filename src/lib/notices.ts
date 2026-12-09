import type { NoticeLevel, Organization, Person } from "@prisma/client";
import { db } from "./db";
import { fmtService, fmtShort } from "./tz";
import { monthKey, nextMonthKey, monthName, dueLabel } from "./availability";
import { unreadConversations } from "./chat";

/** One bar at the top of the page. `personal` bars come from the app itself; the rest are admin notices. */
export type Bar = {
  key: string;
  level: "info" | "important" | "urgent";
  text: string;
  href?: string;
  cta?: string;
  personal: boolean;
  noticeId?: string;
  dismissible: boolean;
  /** Pages where this bar would only repeat what's already on screen. */
  hideOn?: string[];
};

const LEVEL_RANK = { urgent: 0, important: 1, info: 2 } as const;
export const levelOf = (l: NoticeLevel) => l.toLowerCase() as Bar["level"];

/** Things this person needs to deal with, worked out from their data. Each disappears once handled. */
export async function personalReminders(person: Person & { organization: Organization }, now = new Date()): Promise<Bar[]> {
  const org = person.organization;
  const tz = org.timezone;
  const bars: Bar[] = [];

  const [pending, declining, swaps, chats] = await Promise.all([
    db.assignment.findMany({
      where: { personId: person.id, status: "PENDING", declineRequestedAt: null, service: { startsAt: { gt: now }, publishedAt: { not: null } } },
      include: { position: true, service: true }, orderBy: { service: { startsAt: "asc" } },
    }),
    db.assignment.findMany({
      where: { personId: person.id, declineRequestedAt: { not: null }, status: { not: "DECLINED" }, service: { startsAt: { gt: now } } },
      include: { position: true, service: true, swapsFrom: { where: { status: "PENDING" } } },
    }),
    db.swapRequest.findMany({
      where: { targetPersonId: person.id, status: "PENDING", expiresAt: { gt: now } },
      include: { requester: true, fromAssignment: { include: { position: true, service: true } } },
      orderBy: { createdAt: "asc" },
    }),
    unreadConversations(person.id),
  ]);

  // Declined but no backup asked yet: the most time-sensitive thing they can have.
  for (const a of declining.filter((d) => d.swapsFrom.length === 0)) {
    bars.push({
      key: `decline-${a.id}`, level: "urgent", personal: true, dismissible: false,
      text: `You said you can't make ${a.position.name}, ${fmtService(a.service.startsAt, tz)}. Pick a backup${a.declineDeadline ? ` by ${fmtShort(a.declineDeadline, tz)}` : ""}.`,
      href: `/r/${a.refCode}`, cta: "Pick a backup",
    });
  }
  if (swaps.length) {
    const s = swaps[0];
    const kind = s.type === "COVER" ? "cover" : "trade";
    bars.push({
      key: `swap-${s.id}`, level: "important", personal: true, dismissible: false,
      text: `${s.requester.firstName} asked you to ${kind} ${s.fromAssignment.position.name}, ${fmtService(s.fromAssignment.service.startsAt, tz)}.${swaps.length > 1 ? ` (+${swaps.length - 1} more)` : ""}`,
      href: `/r/${s.refCode}`, cta: "Answer",
    });
  }
  if (pending.length) {
    const a = pending[0];
    bars.push({
      key: `pending-${a.id}`, level: "important", personal: true, dismissible: false, hideOn: ["/"],
      text: pending.length === 1
        ? `Please answer: ${a.position.name}, ${fmtService(a.service.startsAt, tz)}. Can you serve?`
        : `${pending.length} dates are waiting for your answer. First: ${a.position.name}, ${fmtService(a.service.startsAt, tz)}.`,
      href: "/", cta: "Answer",
    });
  }

  // Monthly availability: requested, not yet given, still before the due day.
  const month = nextMonthKey(monthKey(now, tz));
  const campaign = await db.availabilityCampaign.findUnique({ where: { organizationId_month: { organizationId: org.id, month } } });
  if (campaign?.requestSentAt) {
    const sub = await db.availabilitySubmission.findUnique({ where: { personId_month: { personId: person.id, month } } });
    const serves = await db.teamMembership.count({ where: { personId: person.id, team: { archivedAt: null } } });
    if (!sub && serves) {
      bars.push({
        key: `avail-${month}`, level: "info", personal: true, dismissible: false, hideOn: ["/time-off"],
        text: `Tell us your ${monthName(month)} availability by ${dueLabel(org, month)}.`,
        href: "/time-off", cta: "Give availability",
      });
    }
  }

  if (chats > 0) {
    bars.push({
      key: "chats", level: "info", personal: true, dismissible: false, hideOn: ["/messages"],
      text: `You have ${chats} unread ${chats === 1 ? "conversation" : "conversations"}.`,
      href: "/messages", cta: "Open",
    });
  }
  return bars;
}

/** Admin notices for this person that are live right now and not dismissed. Marks them seen. */
export async function noticeBars(personId: string, now = new Date()): Promise<Bar[]> {
  const rows = await db.noticeRecipient.findMany({
    where: { personId, dismissedAt: null, notice: { archivedAt: null, startsAt: { lte: now }, endsAt: { gt: now } } },
    include: { notice: true },
  });
  const unseen = rows.filter((r) => !r.seenAt).map((r) => r.id);
  if (unseen.length) await db.noticeRecipient.updateMany({ where: { id: { in: unseen } }, data: { seenAt: now } });
  return rows
    .sort((a, b) => LEVEL_RANK[levelOf(a.notice.level)] - LEVEL_RANK[levelOf(b.notice.level)] || +b.notice.createdAt - +a.notice.createdAt)
    .map((r) => ({
      key: `notice-${r.notice.id}`, level: levelOf(r.notice.level), personal: false, noticeId: r.notice.id,
      // Urgent notices stay until they expire.
      dismissible: r.notice.dismissible && r.notice.level !== "URGENT",
      text: r.notice.body, href: r.notice.linkUrl ?? undefined, cta: r.notice.linkUrl ? (r.notice.linkLabel || "Open") : undefined,
    }));
}

/** Everything for the top of the page, most important first. Urgent admin notices go ahead of personal reminders. */
export async function barsFor(person: Person & { organization: Organization }) {
  const [mine, notices] = await Promise.all([personalReminders(person), noticeBars(person.id)]);
  const urgentNotices = notices.filter((n) => n.level === "urgent");
  const rest = notices.filter((n) => n.level !== "urgent");
  const personalSorted = [...mine].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level]);
  return [...urgentNotices, ...personalSorted, ...rest];
}
