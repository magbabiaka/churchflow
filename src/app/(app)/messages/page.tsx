import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { fmtShort } from "@/lib/tz";
import { Avatar, Empty, Flash } from "@/components/ui";
import { startConversationAction } from "@/app/actions/chat";

export default async function Inbox({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const u = await requireUser("/messages");
  const tz = u.organization.timezone;
  const mine = await db.conversationMember.findMany({
    where: { personId: u.id },
    include: {
      conversation: {
        include: {
          members: { include: { person: true } },
          messages: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      },
    },
    orderBy: { conversation: { lastMessageAt: "desc" } },
  });
  const teammates = await db.person.findMany({
    // Everyone in the church can be messaged, including people who haven't been put on a team yet.
    where: { organizationId: u.organizationId, active: true, isTestBot: false, id: { not: u.id } },
    orderBy: { firstName: "asc" },
  });
  const convs = mine.filter((m) => m.conversation.messages.length);

  return (
    <main className="narrow">
      <div className="page-head"><div><h1>Messages</h1><p className="muted" style={{ margin: 0 }}>Private conversations with teammates. Swap requests show up here too.</p></div></div>
      <Flash sp={sp} />
      <form action={startConversationAction} className="card tint row" style={{ flexWrap: "nowrap" }}>
        <select name="personId" required defaultValue="">
          <option value="" disabled>Message a teammate…</option>
          {teammates.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}
        </select>
        <button className="btn">Open chat</button>
      </form>
      <section className="card">
        {convs.length === 0 ? <Empty>No conversations yet. Pick a teammate above, or ask someone to cover from the Team tab.</Empty> : (
          <ul className="list">
            {convs.map((m) => {
              const other = m.conversation.members.find((x) => x.personId !== u.id)?.person;
              const last = m.conversation.messages[0];
              const unread = m.conversation.lastMessageAt > m.lastReadAt;
              if (!other) return null;
              return (
                <li key={m.id}>
                  <Avatar p={other} />
                  <Link href={`/messages/${m.conversationId}`} className="grow" style={{ color: "var(--ink)", fontWeight: 400 }}>
                    <div className="spread"><strong>{other.firstName} {other.lastName}</strong><span className="hint">{fmtShort(last.createdAt, tz)}</span></div>
                    <div className="muted" style={{ fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontWeight: unread ? 650 : 400, color: unread ? "var(--ink)" : undefined }}>
                      {last.swapRequestId ? "🔁 " : ""}{last.senderId === u.id ? "You: " : ""}{last.body}
                    </div>
                  </Link>
                  {unread && <span className="badge red plain">New</span>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
