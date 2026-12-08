"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { back, errMsg, str } from "@/lib/flash";
import { getOrCreateConversation, postMessage } from "@/lib/chat";

export async function startConversationAction(fd: FormData) {
  const u = await requireUser();
  const other = await db.person.findFirst({ where: { id: str(fd, "personId"), organizationId: u.organizationId, active: true } });
  if (!other) back("/messages", { err: "Pick a teammate." });
  const c = await getOrCreateConversation(u.organizationId, u.id, other.id);
  redirect(`/messages/${c.id}`);
}

export async function sendChatAction(fd: FormData) {
  const u = await requireUser();
  const id = str(fd, "conversationId");
  const member = await db.conversationMember.findFirst({ where: { conversationId: id, personId: u.id } });
  if (!member) back("/messages", { err: "Conversation not found." });
  try {
    await postMessage(id, u.id, str(fd, "body"));
  } catch (e) { back(`/messages/${id}`, { err: errMsg(e) }); }
  redirect(`/messages/${id}#end`);
}
