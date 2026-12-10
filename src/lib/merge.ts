// Merging two records for the same person (e.g. someone added from Planning Center who later
// signed up again through the tester link). Everything moves onto the record we keep; the
// duplicate is deleted. Runs in one transaction: it all happens or none of it does.
import type { Person, Prisma } from "@prisma/client";
import { db } from "./db";
import { pairKey } from "./chat";

type Tx = Prisma.TransactionClient;
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

export type DuplicatePair = { keep: Person; dup: Person; reason: string; sure: boolean };

/**
 * Likely duplicates in a church. "Sure" = same email or same full name. Otherwise flagged for a look:
 * same last name and one first name inside the other ("Tofunmi" / "Oluwatofunmi").
 * We keep the record that has more history (teams, dates served), else the older one.
 */
export async function findDuplicates(orgId: string): Promise<DuplicatePair[]> {
  const people = await db.person.findMany({
    where: { organizationId: orgId, active: true, isTestBot: false },
    include: { _count: { select: { memberships: true, assignments: true, qualifications: true } } },
    orderBy: { createdAt: "asc" },
  });
  const weight = (p: (typeof people)[number]) => p._count.memberships * 3 + p._count.qualifications + p._count.assignments + (p.isTester ? 0 : 5);
  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
    const a = people[i], b = people[j];
    const fa = norm(a.firstName), fb = norm(b.firstName), la = norm(a.lastName), lb = norm(b.lastName);
    let reason = "", sure = false;
    if (a.email && b.email && a.email.trim().toLowerCase() === b.email.trim().toLowerCase()) { reason = "same email"; sure = true; }
    else if (fa && la && fa === fb && la === lb) { reason = "same name"; sure = true; }
    else if (la && la === lb && fa.length >= 3 && fb.length >= 3 && (fa.includes(fb) || fb.includes(fa))) reason = "similar name";
    else if (fa && fa === fb && la.length >= 3 && lb.length >= 3 && (la.includes(lb) || lb.includes(la))) reason = "similar name";
    if (!reason) continue;
    // Two different people can share a name; if both have a phone and the phones differ, don't call it sure.
    if (sure && reason === "same name" && a.phone && b.phone && a.phone !== b.phone) sure = false;
    const [keep, dup] = weight(a) >= weight(b) ? [a, b] : [b, a];
    const { _count: _k, ...k } = keep; const { _count: _d, ...d } = dup;
    pairs.push({ keep: k as Person, dup: d as Person, reason, sure });
  }
  return pairs;
}

/** Move everything from `dupId` onto `keepId`, fill in missing details, then delete the duplicate. */
export async function mergePeople(keepId: string, dupId: string) {
  if (keepId === dupId) throw new Error("Pick two different people.");
  return db.$transaction(async (tx) => {
    const keep = await tx.person.findUniqueOrThrow({ where: { id: keepId } });
    const dup = await tx.person.findUniqueOrThrow({ where: { id: dupId } });
    if (keep.organizationId !== dup.organizationId) throw new Error("These people are in different churches.");
    const byPerson = { personId: dupId };

    // Rows that can only exist once per person: drop the duplicate's copy if the kept record already has one.
    const dropClashes = async <T extends { id: string }>(rows: T[], exists: (r: T) => Promise<unknown>, del: (ids: string[]) => Promise<unknown>) => {
      const clash: string[] = [];
      for (const r of rows) if (await exists(r)) clash.push(r.id);
      if (clash.length) await del(clash);
    };
    await dropClashes(await tx.teamMembership.findMany({ where: byPerson }),
      (r) => tx.teamMembership.findUnique({ where: { personId_teamId: { personId: keepId, teamId: r.teamId } } }),
      (ids) => tx.teamMembership.deleteMany({ where: { id: { in: ids } } }));
    await dropClashes(await tx.qualification.findMany({ where: byPerson }),
      (r) => tx.qualification.findUnique({ where: { personId_positionId: { personId: keepId, positionId: r.positionId } } }),
      (ids) => tx.qualification.deleteMany({ where: { id: { in: ids } } }));
    await dropClashes(await tx.availabilitySubmission.findMany({ where: byPerson }),
      (r) => tx.availabilitySubmission.findUnique({ where: { personId_month: { personId: keepId, month: r.month } } }),
      (ids) => tx.availabilitySubmission.deleteMany({ where: { id: { in: ids } } }));
    await dropClashes(await tx.testResponse.findMany({ where: byPerson }),
      (r) => tx.testResponse.findUnique({ where: { roundId_personId_taskKey: { roundId: r.roundId, personId: keepId, taskKey: r.taskKey } } }),
      (ids) => tx.testResponse.deleteMany({ where: { id: { in: ids } } }));
    await dropClashes(await tx.testSurvey.findMany({ where: byPerson }),
      (r) => tx.testSurvey.findUnique({ where: { roundId_personId: { roundId: r.roundId, personId: keepId } } }),
      (ids) => tx.testSurvey.deleteMany({ where: { id: { in: ids } } }));
    await dropClashes(await tx.noticeRecipient.findMany({ where: byPerson }),
      (r) => tx.noticeRecipient.findUnique({ where: { noticeId_personId: { noticeId: r.noticeId, personId: keepId } } }),
      (ids) => tx.noticeRecipient.deleteMany({ where: { id: { in: ids } } }));
    // The same date + position twice: keep the kept record's assignment.
    const dupAs = await tx.assignment.findMany({ where: byPerson });
    for (const a of dupAs) {
      const twin = await tx.assignment.findFirst({ where: { personId: keepId, serviceId: a.serviceId, positionId: a.positionId } });
      if (twin) { await tx.swapRequest.deleteMany({ where: { OR: [{ fromAssignmentId: a.id }, { toAssignmentId: a.id }] } }); await tx.assignment.delete({ where: { id: a.id } }); }
    }

    await reassign(tx, dupId, keepId);
    await mergeConversations(tx, dupId, keepId);

    // Fill gaps on the kept record. The phone and email have to come off the duplicate first (they're unique).
    const fill: Prisma.PersonUpdateInput = {};
    if (!keep.phone && dup.phone) fill.phone = dup.phone;
    if (!keep.email && dup.email) fill.email = dup.email;
    if (!keep.passwordHash && dup.passwordHash) { fill.passwordHash = dup.passwordHash; fill.mustChangePassword = dup.mustChangePassword; }
    if (!keep.smsConsentSource && dup.smsConsentSource) fill.smsConsentSource = dup.smsConsentSource;
    if (dup.smsOptOutAt && !keep.smsOptOutAt && fill.phone) fill.smsOptOutAt = dup.smsOptOutAt; // never undo an opt-out
    if (!keep.photoVersion && dup.photoVersion) {
      const photo = await tx.personPhoto.findUnique({ where: { personId: dupId } });
      if (photo) { await tx.personPhoto.create({ data: { personId: keepId, mime: photo.mime, data: photo.data } }); fill.photoVersion = dup.photoVersion; }
    }
    if (!keep.lastLoginAt || (dup.lastLoginAt && dup.lastLoginAt > keep.lastLoginAt)) fill.lastLoginAt = dup.lastLoginAt;
    if (dup.isTester) fill.isTester = true;
    if (!keep.tourSeenAt && dup.tourSeenAt) fill.tourSeenAt = dup.tourSeenAt;
    await tx.person.update({ where: { id: dupId }, data: { phone: null, email: null } });
    await tx.person.delete({ where: { id: dupId } });
    if (Object.keys(fill).length) await tx.person.update({ where: { id: keepId }, data: fill });
    return { keepId, dupId };
  }, { timeout: 30_000 });
}

async function reassign(tx: Tx, from: string, to: string) {
  const w = { personId: from }, d = { personId: to };
  await Promise.all([
    tx.teamMembership.updateMany({ where: w, data: d }),
    tx.qualification.updateMany({ where: w, data: d }),
    tx.assignment.updateMany({ where: w, data: d }),
    tx.blockout.updateMany({ where: w, data: d }),
    tx.invite.updateMany({ where: w, data: d }),
    tx.positionRequest.updateMany({ where: w, data: d }),
    tx.notification.updateMany({ where: w, data: d }),
    tx.testResponse.updateMany({ where: w, data: d }),
    tx.testSurvey.updateMany({ where: w, data: d }),
    tx.bugReport.updateMany({ where: w, data: d }),
    tx.availabilitySubmission.updateMany({ where: w, data: d }),
    tx.noticeRecipient.updateMany({ where: w, data: d }),
    tx.message.updateMany({ where: w, data: d }),
    tx.swapRequest.updateMany({ where: { requesterId: from }, data: { requesterId: to } }),
    tx.swapRequest.updateMany({ where: { targetPersonId: from }, data: { targetPersonId: to } }),
    tx.chatMessage.updateMany({ where: { senderId: from }, data: { senderId: to } }),
    tx.auditLog.updateMany({ where: { actorId: from }, data: { actorId: to } }),
    tx.broadcast.updateMany({ where: { authorId: from }, data: { authorId: to } }),
    tx.notice.updateMany({ where: { authorId: from }, data: { authorId: to } }),
  ]);
}

/** 1:1 chats are keyed by the pair of people, so they need re-keying, and joining if both records talked to the same person. */
async function mergeConversations(tx: Tx, from: string, to: string) {
  const mine = await tx.conversationMember.findMany({ where: { personId: from }, include: { conversation: { include: { members: true } } } });
  for (const m of mine) {
    const other = m.conversation.members.find((x) => x.personId !== from)?.personId;
    if (!other || other === to) {
      // A chat between the two duplicate records themselves: nothing worth keeping.
      await tx.conversation.delete({ where: { id: m.conversationId } });
      continue;
    }
    const key = pairKey(to, other);
    const existing = await tx.conversation.findUnique({ where: { pairKey: key } });
    if (existing) {
      await tx.chatMessage.updateMany({ where: { conversationId: m.conversationId }, data: { conversationId: existing.id } });
      if (m.conversation.lastMessageAt && (!existing.lastMessageAt || m.conversation.lastMessageAt > existing.lastMessageAt)) {
        await tx.conversation.update({ where: { id: existing.id }, data: { lastMessageAt: m.conversation.lastMessageAt } });
      }
      await tx.conversation.delete({ where: { id: m.conversationId } });
    } else {
      await tx.conversationMember.update({ where: { id: m.id }, data: { personId: to } });
      await tx.conversation.update({ where: { id: m.conversationId }, data: { pairKey: key } });
    }
  }
}
