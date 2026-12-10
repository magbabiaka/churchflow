// Closing out beta testing: remove the practice sandbox (team, services, bot), end the round,
// and turn testers back into ordinary members. Test results (checklist, survey, bug reports) are kept.
import { db } from "./db";

export async function betaSummary(orgId: string) {
  const rounds = await db.testRound.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "desc" } });
  const teamIds = rounds.map((r) => r.practiceTeamId).filter((x): x is string => !!x);
  const legacy = await db.team.findMany({ where: { organizationId: orgId, name: "Beta Practice" }, select: { id: true } });
  const practiceTeamIds = [...new Set([...teamIds, ...legacy.map((t) => t.id)])];
  const [services, bots, testers, positions, earliest] = await Promise.all([
    db.service.count({ where: { organizationId: orgId, isPractice: true } }),
    db.person.findMany({ where: { organizationId: orgId, isTestBot: true } }),
    db.person.findMany({ where: { organizationId: orgId, isTester: true, isTestBot: false }, orderBy: { firstName: "asc" } }),
    db.position.count({ where: { teamId: { in: practiceTeamIds } } }),
    Promise.resolve(rounds.length ? rounds.reduce((m, r) => (r.startsAt < m ? r.startsAt : m), rounds[0].startsAt) : null),
  ]);
  // Time off testers added while the beta was running. Some is real, some was "add time off" practice, so it's listed, not removed.
  const timeOff = earliest
    ? await db.blockout.findMany({
        where: { personId: { in: testers.map((t) => t.id) }, createdAt: { gte: earliest } },
        include: { person: true }, orderBy: { createdAt: "asc" },
      })
    : [];
  return { rounds, activeRound: rounds.find((r) => r.active) ?? null, practiceTeamIds, services, bots, testers, positions, timeOff };
}

export async function finishBeta(orgId: string, opts: { removeBlockoutIds?: string[] } = {}) {
  const s = await betaSummary(orgId);
  return db.$transaction(async (tx) => {
    const practiceServices = await tx.service.findMany({ where: { organizationId: orgId, isPractice: true }, select: { id: true } });
    const serviceIds = practiceServices.map((x) => x.id);
    const botIds = s.bots.map((b) => b.id);

    // Swaps tied to practice dates or the bot, then the practice dates themselves (their assignments, needs and lineups go with them).
    await tx.swapRequest.deleteMany({
      where: { OR: [{ fromAssignment: { serviceId: { in: serviceIds } } }, { requesterId: { in: botIds } }, { targetPersonId: { in: botIds } }] },
    });
    await tx.chatMessage.deleteMany({ where: { conversation: { members: { some: { personId: { in: botIds } } } } } });
    await tx.conversation.deleteMany({ where: { members: { some: { personId: { in: botIds } } } } });
    await tx.service.deleteMany({ where: { id: { in: serviceIds } } });
    // Anything else still pointing at practice positions (e.g. a real date someone added a practice position to).
    await tx.assignment.deleteMany({ where: { position: { teamId: { in: s.practiceTeamIds } } } });
    await tx.team.deleteMany({ where: { id: { in: s.practiceTeamIds } } });
    await tx.assignment.deleteMany({ where: { personId: { in: botIds } } });
    await tx.message.deleteMany({ where: { personId: { in: botIds } } });
    await tx.person.deleteMany({ where: { id: { in: botIds } } });

    if (opts.removeBlockoutIds?.length) {
      await tx.blockout.deleteMany({ where: { id: { in: opts.removeBlockoutIds }, person: { organizationId: orgId } } });
    }
    await tx.person.updateMany({ where: { organizationId: orgId, isTester: true }, data: { isTester: false } });
    await tx.testRound.updateMany({ where: { organizationId: orgId }, data: { active: false, practiceTeamId: null } });
    await tx.testRound.updateMany({ where: { organizationId: orgId, endsAt: { gt: new Date() } }, data: { endsAt: new Date() } });
    return { services: serviceIds.length, bots: botIds.length, teams: s.practiceTeamIds.length, testers: s.testers.length, timeOff: opts.removeBlockoutIds?.length ?? 0 };
  }, { timeout: 60_000 });
}
