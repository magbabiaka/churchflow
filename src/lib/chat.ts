// Team chat: private 1:1 conversations. Swap/cover/trade requests are posted into the
// conversation as cards so the discussion and the decision live in one place.
import { db } from "./db";
import { notify } from "./messaging";
import { appUrl } from "./util";

export function pairKey(a: string, b: string) {
  return [a, b].sort().join(":");
}

export async function getOrCreateConversation(orgId: string, a: string, b: string) {
  if (a === b) throw new Error("You can't message yourself.");
  const key = pairKey(a, b);
  const existing = await db.conversation.findUnique({ where: { pairKey: key } });
  if (existing) return existing;
  return db.conversation.create({
    data: { organizationId: orgId, pairKey: key, members: { create: [{ personId: a }, { personId: b }] } },
  });
}

/** Post a message. Text alerts for plain messages are throttled (max one per conversation every 2 hours while unread). */
export async function postMessage(conversationId: string, senderId: string | null, body: string, opts: { swapRequestId?: string; system?: boolean; alert?: boolean } = {}) {
  const text = body.trim().slice(0, 2000);
  if (!text) throw new Error("Write a message first.");
  const now = new Date();
  const msg = await db.chatMessage.create({ data: { conversationId, senderId, body: text, swapRequestId: opts.swapRequestId, system: !!opts.system } });
  await db.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: now } });
  if (senderId) await db.conversationMember.updateMany({ where: { conversationId, personId: senderId }, data: { lastReadAt: now } });

  if (opts.alert === false || !senderId) return msg;
  const others = await db.conversationMember.findMany({ where: { conversationId, personId: { not: senderId } }, include: { person: { include: { organization: true } } } });
  const sender = await db.person.findUnique({ where: { id: senderId } });
  for (const m of others) {
    if (m.person.isTestBot) continue;
    const unreadSinceAlert = !m.lastAlertAt || m.lastAlertAt < m.lastReadAt;
    const cooled = !m.lastAlertAt || now.getTime() - m.lastAlertAt.getTime() > 2 * 3600 * 1000;
    if (!(unreadSinceAlert || cooled)) continue;
    const org = m.person.organization;
    const preview = text.length > 70 ? text.slice(0, 67) + "…" : text;
    await notify({
      org, person: m.person, kind: "chat",
      sms: `${org.smsPrefix}: New message from ${sender?.firstName ?? "a teammate"}: "${preview}" Reply in the app: ${appUrl(`/messages/${conversationId}`)}`,
      emailSubject: `New message from ${sender?.firstName ?? "a teammate"}`,
    });
    await db.conversationMember.update({ where: { id: m.id }, data: { lastAlertAt: now } });
  }
  return msg;
}

/** Drop a swap-request card (or its outcome) into the pair's conversation. Never throws. */
export async function postSwapCard(orgId: string, requesterId: string, targetId: string, swapRequestId: string, body: string) {
  try {
    const c = await getOrCreateConversation(orgId, requesterId, targetId);
    await postMessage(c.id, requesterId, body, { swapRequestId, system: true, alert: false });
  } catch { /* chat is a convenience; never block a swap */ }
}

export async function postSwapOutcome(orgId: string, requesterId: string, targetId: string, body: string) {
  try {
    const c = await getOrCreateConversation(orgId, requesterId, targetId);
    await postMessage(c.id, null, body, { system: true, alert: false });
  } catch { /* ignore */ }
}

export async function unreadConversations(personId: string) {
  const ms = await db.conversationMember.findMany({ where: { personId }, include: { conversation: true } });
  return ms.filter((m) => m.conversation.lastMessageAt > m.lastReadAt).length;
}
